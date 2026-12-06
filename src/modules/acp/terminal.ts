import {
  type CreateTerminalRequest,
  type CreateTerminalResponse,
  type EnvVariable,
  type KillTerminalRequest,
  type KillTerminalResponse,
  type ReleaseTerminalRequest,
  type ReleaseTerminalResponse,
  RequestError,
  type TerminalExitStatus,
  type TerminalOutputRequest,
  type TerminalOutputResponse,
  type WaitForTerminalExitRequest,
  type WaitForTerminalExitResponse,
} from "@agentclientprotocol/sdk";
import { create } from "zustand";
import type { WorkspaceEnv } from "@/modules/workspace";
import {
  type AcpTerminalControlBridge,
  getAcpTerminalBridge,
} from "./terminalBridge";

export {
  focusAcpTerminal,
  getAcpTerminalBridge,
  registerAcpTerminalBridge,
} from "./terminalBridge";
export type * from "./terminalBridge";

export type ShellStyle = "posix" | "powershell";

const VALID_ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const DEFAULT_RUN_TIMEOUT_MS = 600_000;
const DEFAULT_POLL_INTERVAL_MS = 350;
const MAX_SNAPSHOTS = 64;
const encoder = new TextEncoder();

export type AcpTerminalSnapshot = {
  terminalId: string;
  leafId: number;
  chatSessionId: string;
  command: string;
  status: "running" | "exited" | "killed";
  exitCode: number | null;
  signal: string | null;
  output: string;
  truncated: boolean;
  updatedAt: number;
};

type TerminalStoreState = {
  terminals: Record<string, AcpTerminalSnapshot>;
  upsert: (snapshot: AcpTerminalSnapshot) => void;
  patch: (
    terminalId: string,
    update: Partial<Omit<AcpTerminalSnapshot, "terminalId">>,
  ) => void;
  clear: () => void;
};

export const useAcpTerminalStore = create<TerminalStoreState>((set) => ({
  terminals: {},
  upsert: (snapshot) =>
    set((s) => {
      const next = { ...s.terminals, [snapshot.terminalId]: snapshot };
      const keys = Object.keys(next);
      if (keys.length > MAX_SNAPSHOTS) {
        keys.sort((a, b) => next[a].updatedAt - next[b].updatedAt);
        for (const old of keys.slice(0, keys.length - MAX_SNAPSHOTS)) {
          delete next[old];
        }
      }
      return { terminals: next };
    }),
  patch: (terminalId, update) =>
    set((s) => {
      const existing = s.terminals[terminalId];
      if (!existing) return s;
      return {
        terminals: {
          ...s.terminals,
          [terminalId]: {
            ...existing,
            ...update,
            updatedAt: Date.now(),
          },
        },
      };
    }),
  clear: () => set({ terminals: {} }),
}));

export function shellStyleForWorkspace(
  workspace: WorkspaceEnv,
  platform?: string,
): ShellStyle {
  if (workspace.kind === "ssh" || workspace.kind === "wsl") {
    return "posix";
  }
  const detected =
    platform ??
    (typeof navigator !== "undefined" ? navigator.platform : undefined) ??
    "";
  return detected.toLowerCase().includes("win") ? "powershell" : "posix";
}

export function posixQuote(word: string): string {
  if (word.length === 0) return "''";
  if (/^[A-Za-z0-9_\-./:=,@~+]+$/.test(word)) return word;
  return `'${word.replace(/'/g, "'\\''")}'`;
}

export function powershellQuote(word: string): string {
  if (word.length === 0) return "''";
  return `'${word.replace(/'/g, "''")}'`;
}

export function validEnvName(name: string): boolean {
  return VALID_ENV_NAME.test(name);
}

export function buildTerminalCommandLine(opts: {
  command: string;
  args?: readonly string[];
  env?: readonly EnvVariable[];
  cwd?: string | null;
  shellStyle: ShellStyle;
}): string {
  const command = opts.command.trim();
  if (!command || command.includes("\0")) {
    throw RequestError.invalidParams(undefined, "Invalid terminal command");
  }
  const args = opts.args ?? [];
  for (const arg of args) {
    if (arg.includes("\0")) {
      throw RequestError.invalidParams(
        undefined,
        "Terminal arguments must not contain NUL bytes",
      );
    }
  }
  const env = opts.env ?? [];
  for (const entry of env) {
    if (!validEnvName(entry.name) || entry.value.includes("\0")) {
      throw RequestError.invalidParams(
        undefined,
        `Invalid environment variable: ${entry.name}`,
      );
    }
  }
  const cwd = opts.cwd?.trim() || null;
  if (cwd?.includes("\0")) {
    throw RequestError.invalidParams(
      undefined,
      "Working directory must not contain NUL bytes",
    );
  }

  if (opts.shellStyle === "powershell") {
    const parts: string[] = [];
    if (cwd) {
      parts.push(`Set-Location -LiteralPath ${powershellQuote(cwd)}`);
    }
    for (const entry of env) {
      parts.push(`$env:${entry.name}=${powershellQuote(entry.value)}`);
    }
    if (args.length > 0) {
      const quoted = [command, ...args].map(powershellQuote).join(" ");
      parts.push(`& ${quoted}`);
    } else {
      parts.push(command);
    }
    return parts.join("; ");
  }

  const prefix = cwd ? `cd ${posixQuote(cwd)} && ` : "";
  if (args.length > 0) {
    const envPrefix =
      env.length > 0
        ? `env ${env.map((e) => posixQuote(`${e.name}=${e.value}`)).join(" ")} `
        : "";
    const quoted = [command, ...args].map(posixQuote).join(" ");
    return `${prefix}${envPrefix}${quoted}`;
  }
  if (env.length > 0) {
    const exports = env
      .map((e) => `export ${e.name}=${posixQuote(e.value)}`)
      .join("; ");
    return `${prefix}(${exports}; ${command})`;
  }
  return `${prefix}${command}`;
}

export function formatTerminalTabTitle(
  command: string,
  args?: readonly string[],
): string {
  const full = [command.trim(), ...(args ?? [])]
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  const base = full || "terminal";
  const clipped = base.length > 32 ? `${base.slice(0, 31)}...` : base;
  return `acp: ${clipped}`;
}

/**
 * Truncates `output` from the beginning so its UTF-8 byte length stays within
 * `byteLimit`, never splitting a multi-byte character or UTF-16 surrogate pair.
 */
export function truncateOutputFromStart(
  output: string,
  byteLimit?: number | null,
): { output: string; truncated: boolean } {
  if (byteLimit == null) {
    return { output, truncated: false };
  }
  const limit = Math.floor(byteLimit);
  if (limit <= 0) {
    return { output: "", truncated: output.length > 0 };
  }
  if (encoder.encode(output).byteLength <= limit) {
    return { output, truncated: false };
  }

  let bytes = 0;
  let start = output.length;
  while (start > 0) {
    let charStart = start - 1;
    let codePoint = output.charCodeAt(charStart);
    if (
      codePoint >= 0xdc00 &&
      codePoint <= 0xdfff &&
      charStart > 0 &&
      output.charCodeAt(charStart - 1) >= 0xd800 &&
      output.charCodeAt(charStart - 1) <= 0xdbff
    ) {
      charStart -= 1;
      codePoint = output.codePointAt(charStart) ?? codePoint;
    }
    const charBytes =
      codePoint <= 0x7f
        ? 1
        : codePoint <= 0x7ff
          ? 2
          : codePoint <= 0xffff
            ? 3
            : 4;
    if (bytes + charBytes > limit) {
      break;
    }
    bytes += charBytes;
    start = charStart;
  }

  return { output: output.slice(start), truncated: true };
}

export function tailLines(text: string, maxLines = 12): string[] {
  if (!text) return [];
  const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = normalized.split("\n");
  while (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }
  if (lines.length <= maxLines) return lines;
  return lines.slice(lines.length - maxLines);
}

export function buildMarkerCommand(
  commandLine: string,
  markerToken: string,
  shellStyle: ShellStyle,
): string {
  const tag = `__TERAX_ACP_DONE_${markerToken}__`;
  if (shellStyle === "powershell") {
    return `${commandLine}; $teraxRc = if ($null -ne $LASTEXITCODE) { $LASTEXITCODE } elseif ($?) { 0 } else { 1 }; Write-Host "${tag}:$teraxRc"`;
  }
  return `${commandLine}; __terax_rc=$?; printf '\\n${tag}:%d\\n' "$__terax_rc"`;
}

export function parseMarkerOutput(
  raw: string,
  markerToken: string,
): { output: string; exitCode: number } | null {
  const tag = `__TERAX_ACP_DONE_${markerToken}__:`;
  const idx = raw.lastIndexOf(tag);
  if (idx < 0) return null;
  const after = raw.slice(idx + tag.length);
  const match = after.match(/^(-?\d+)/);
  if (!match) return null;
  const exitCode = Number.parseInt(match[1], 10);
  const output = raw.slice(0, idx).replace(/\r?\n$/, "");
  return { output, exitCode };
}

type ManagedTerminal = {
  terminalId: string;
  leafId: number;
  commandLabel: string;
  outputByteLimit: number | null;
  baselineOffset: number;
  output: string;
  exitStatus: TerminalExitStatus | null;
  killed: boolean;
  released: boolean;
  pollTimer: ReturnType<typeof setInterval> | null;
  completion: Promise<TerminalExitStatus>;
  resolveCompletion: (status: TerminalExitStatus) => void;
};

export type AcpTerminalManagerOptions = {
  chatSessionId: string;
  workspace: WorkspaceEnv;
  defaultCwd: string;
  bridge?: AcpTerminalControlBridge | null;
  platform?: string;
  pollIntervalMs?: number;
  runTimeoutMs?: number;
};

export type AcpTerminalManager = {
  createTerminal: (
    params: CreateTerminalRequest,
  ) => Promise<CreateTerminalResponse>;
  terminalOutput: (
    params: TerminalOutputRequest,
  ) => Promise<TerminalOutputResponse>;
  waitForTerminalExit: (
    params: WaitForTerminalExitRequest,
    signal?: AbortSignal,
  ) => Promise<WaitForTerminalExitResponse>;
  killTerminal: (params: KillTerminalRequest) => Promise<KillTerminalResponse>;
  releaseTerminal: (
    params: ReleaseTerminalRequest,
  ) => Promise<ReleaseTerminalResponse>;
  releaseAll: () => Promise<void>;
};

export function createAcpTerminalManager(
  opts: AcpTerminalManagerOptions,
): AcpTerminalManager {
  const terminals = new Map<string, ManagedTerminal>();
  const shellStyle = shellStyleForWorkspace(opts.workspace, opts.platform);
  const pollIntervalMs = opts.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const runTimeoutMs = opts.runTimeoutMs ?? DEFAULT_RUN_TIMEOUT_MS;
  let seq = 0;

  const requireBridge = (): AcpTerminalControlBridge => {
    const bridge = opts.bridge ?? getAcpTerminalBridge();
    if (!bridge) {
      throw RequestError.internalError(
        undefined,
        "Terax terminal bridge is not ready yet",
      );
    }
    return bridge;
  };

  const getActive = (terminalId: string): ManagedTerminal => {
    const entry = terminals.get(terminalId);
    if (!entry || entry.released) {
      throw RequestError.invalidParams(
        undefined,
        `Unknown or released terminal: ${terminalId}`,
      );
    }
    return entry;
  };

  const stopPoller = (entry: ManagedTerminal): void => {
    if (entry.pollTimer !== null) {
      clearInterval(entry.pollTimer);
      entry.pollTimer = null;
    }
  };

  const settle = (
    entry: ManagedTerminal,
    status: TerminalExitStatus,
    finalOutput?: string,
  ): void => {
    if (entry.exitStatus !== null) return;
    stopPoller(entry);
    if (finalOutput !== undefined) {
      entry.output = finalOutput;
    }
    entry.exitStatus = status;
    const truncated = truncateOutputFromStart(
      entry.output,
      entry.outputByteLimit,
    );
    useAcpTerminalStore.getState().patch(entry.terminalId, {
      status: entry.killed ? "killed" : "exited",
      exitCode: status.exitCode ?? null,
      signal: status.signal ?? null,
      output: truncated.output,
      truncated: truncated.truncated,
    });
    entry.resolveCompletion(status);
  };

  const syncLiveOutput = async (
    bridge: AcpTerminalControlBridge,
    entry: ManagedTerminal,
    markerToken?: string,
  ): Promise<void> => {
    if (entry.exitStatus !== null || entry.released) return;
    try {
      const read = await bridge.terminalRead({
        terminal_id: entry.leafId,
        mode: "scrollback",
        since_offset: entry.baselineOffset,
      });
      if (entry.exitStatus !== null || entry.released) return;

      if (markerToken) {
        const parsed = parseMarkerOutput(read.text, markerToken);
        if (parsed) {
          settle(
            entry,
            { exitCode: parsed.exitCode, signal: null },
            parsed.output,
          );
          return;
        }
      }

      entry.output = read.text;
      const truncated = truncateOutputFromStart(
        entry.output,
        entry.outputByteLimit,
      );
      useAcpTerminalStore.getState().patch(entry.terminalId, {
        output: truncated.output,
        truncated: truncated.truncated,
      });
    } catch {
      // Transient read failures during terminal boot are retried on next tick.
    }
  };

  const createTerminal = async (
    params: CreateTerminalRequest,
  ): Promise<CreateTerminalResponse> => {
    const bridge = requireBridge();
    const effectiveCwd = params.cwd?.trim() || opts.defaultCwd || undefined;
    const commandLine = buildTerminalCommandLine({
      command: params.command,
      args: params.args,
      env: params.env,
      cwd: params.cwd,
      shellStyle,
    });
    const commandLabel = [params.command.trim(), ...(params.args ?? [])]
      .filter(Boolean)
      .join(" ");

    const opened = await bridge.terminalOpen({
      host: opts.workspace.kind === "ssh" ? opts.workspace.hostId : undefined,
      cwd: effectiveCwd,
      title: formatTerminalTabTitle(params.command, params.args),
    });

    let baselineOffset = 0;
    try {
      const initial = await bridge.terminalRead({
        terminal_id: opened.terminal_id,
        mode: "scrollback",
      });
      baselineOffset = initial.offset;
    } catch {
      baselineOffset = 0;
    }

    seq += 1;
    const terminalId = `terax-term-${opts.chatSessionId}-${seq}-${opened.terminal_id}`;

    let resolveCompletion!: (status: TerminalExitStatus) => void;
    const completion = new Promise<TerminalExitStatus>((resolve) => {
      resolveCompletion = resolve;
    });

    const entry: ManagedTerminal = {
      terminalId,
      leafId: opened.terminal_id,
      commandLabel,
      outputByteLimit: params.outputByteLimit ?? null,
      baselineOffset,
      output: "",
      exitStatus: null,
      killed: false,
      released: false,
      pollTimer: null,
      completion,
      resolveCompletion,
    };

    terminals.set(terminalId, entry);
    useAcpTerminalStore.getState().upsert({
      terminalId,
      leafId: opened.terminal_id,
      chatSessionId: opts.chatSessionId,
      command: commandLabel,
      status: "running",
      exitCode: null,
      signal: null,
      output: "",
      truncated: false,
      updatedAt: Date.now(),
    });

    if (bridge.terminalRun) {
      const runPromise = bridge.terminalRun({
        terminal_id: opened.terminal_id,
        command: commandLine,
        timeout_ms: runTimeoutMs,
        cwd: effectiveCwd,
      });

      entry.pollTimer = setInterval(() => {
        void syncLiveOutput(bridge, entry);
      }, pollIntervalMs);

      void runPromise.then(
        (res) => {
          settle(
            entry,
            {
              exitCode: res.exit_code,
              signal: entry.killed
                ? "SIGINT"
                : res.timed_out
                  ? "SIGKILL"
                  : null,
            },
            res.output,
          );
        },
        () => {
          settle(entry, {
            exitCode: null,
            signal: entry.killed ? "SIGINT" : "SIGTERM",
          });
        },
      );
    } else {
      const markerToken = `${Date.now().toString(36)}_${seq}`;
      const wrapped = buildMarkerCommand(commandLine, markerToken, shellStyle);
      await bridge.terminalWrite({
        terminal_id: opened.terminal_id,
        text: wrapped,
        submit: true,
      });
      entry.pollTimer = setInterval(() => {
        void syncLiveOutput(bridge, entry, markerToken);
      }, pollIntervalMs);
    }

    return { terminalId };
  };

  const terminalOutput = async (
    params: TerminalOutputRequest,
  ): Promise<TerminalOutputResponse> => {
    const entry = getActive(params.terminalId);
    if (entry.exitStatus === null) {
      const bridge = requireBridge();
      await syncLiveOutput(bridge, entry);
    }
    const { output, truncated } = truncateOutputFromStart(
      entry.output,
      entry.outputByteLimit,
    );
    return {
      output,
      truncated,
      exitStatus: entry.exitStatus,
    };
  };

  const waitForTerminalExit = async (
    params: WaitForTerminalExitRequest,
    signal?: AbortSignal,
  ): Promise<WaitForTerminalExitResponse> => {
    const entry = getActive(params.terminalId);
    if (entry.exitStatus !== null) {
      return {
        exitCode: entry.exitStatus.exitCode ?? null,
        signal: entry.exitStatus.signal ?? null,
      };
    }

    const status = await new Promise<TerminalExitStatus>((resolve, reject) => {
      if (signal?.aborted) {
        reject(new DOMException("Aborted", "AbortError"));
        return;
      }
      const onAbort = () => {
        reject(new DOMException("Aborted", "AbortError"));
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      void entry.completion.then((done) => {
        signal?.removeEventListener("abort", onAbort);
        resolve(done);
      });
    });

    return {
      exitCode: status.exitCode ?? null,
      signal: status.signal ?? null,
    };
  };

  const killTerminal = async (
    params: KillTerminalRequest,
  ): Promise<KillTerminalResponse> => {
    const entry = getActive(params.terminalId);
    entry.killed = true;
    if (entry.exitStatus === null) {
      const bridge = requireBridge();
      await bridge.terminalKey({
        terminal_id: entry.leafId,
        keys: ["ctrl+c"],
      });
      if (!bridge.terminalRun) {
        settle(entry, { exitCode: null, signal: "SIGINT" });
      }
    }
    return {};
  };

  const releaseEntry = async (entry: ManagedTerminal): Promise<void> => {
    if (entry.released) return;
    entry.released = true;
    stopPoller(entry);
    terminals.delete(entry.terminalId);
    if (entry.exitStatus === null) {
      const bridge = opts.bridge ?? getAcpTerminalBridge();
      if (bridge && !entry.killed) {
        entry.killed = true;
        try {
          await bridge.terminalKey({
            terminal_id: entry.leafId,
            keys: ["ctrl+c"],
          });
        } catch {}
      }
      entry.exitStatus = { exitCode: null, signal: "SIGTERM" };
      entry.resolveCompletion(entry.exitStatus);
    }
  };

  const releaseTerminal = async (
    params: ReleaseTerminalRequest,
  ): Promise<ReleaseTerminalResponse> => {
    const entry = getActive(params.terminalId);
    await releaseEntry(entry);
    return {};
  };

  const releaseAll = async (): Promise<void> => {
    const list = Array.from(terminals.values());
    await Promise.all(list.map((entry) => releaseEntry(entry)));
  };

  return {
    createTerminal,
    terminalOutput,
    waitForTerminalExit,
    killTerminal,
    releaseTerminal,
    releaseAll,
  };
}
