import {
  type ActiveSession,
  type AuthMethod,
  type ClientConnection,
  type ContentBlock,
  client,
  methods,
  ndJsonStream,
  PROTOCOL_VERSION,
  RequestError,
} from "@agentclientprotocol/sdk";
import { invoke } from "@tauri-apps/api/core";
import type { FinishReason, UIMessage, UIMessageChunk } from "ai";
import {
  type AcpAgentConfig,
  acpAgentsStore,
  ensureAcpAgentsHydrated,
} from "./config";
import { registerAcpSessionKiller } from "./lifecycle";
import { resolveTeraxMcpServer } from "./mcp";
import { workspaceLocationLabel } from "./modelId";
import {
  normalizeConfigOptions,
  orderConfigOptions,
  pendingPreferences,
  registerAcpConfigSetter,
  useAcpSessionConfig,
} from "./sessionConfig";
import {
  cancelAcpPermission,
  cancelAcpPermissionsForSession,
  registerAcpPermission,
} from "./permissions";
import {
  type AcpTerminalManager,
  createAcpTerminalManager,
} from "./terminal";
import {
  type AcpExit,
  type AcpProcessTransport,
  spawnAcpProcess,
} from "./transport";
import { AcpTurnMapper, formatAcpError } from "./updates";
import { native, type ReadResult, sshRpc } from "@/modules/ai/lib/native";
import {
  checkReadable,
  checkReadableCanonical,
  checkWritable,
  checkWritableCanonical,
} from "@/modules/ai/lib/security";
import type { Todo } from "@/modules/ai/lib/todos";
import { useHostStore } from "@/modules/hosts";
import {
  currentWorkspaceEnv,
  getWslHome,
  type WorkspaceEnv,
  workspaceScopeKey,
} from "@/modules/workspace";

type TurnSink = {
  mapper: AcpTurnMapper;
  enqueue: (chunk: UIMessageChunk) => void;
  abortSignal?: AbortSignal;
};

type ManagedAcpSession = {
  chatSessionId: string;
  agentId: string;
  agentFingerprint: string;
  workspaceKey: string;
  workspace: WorkspaceEnv;
  locationLabel: string;
  process: AcpProcessTransport;
  connection: ClientConnection;
  activeSession: ActiveSession;
  terminalManager: AcpTerminalManager;
  authMethods: AuthMethod[];
  supportsImagePrompt: boolean;
  activeTurn: TurnSink | null;
};

const sessions = new Map<string, ManagedAcpSession>();

function agentSpecFingerprint(agent: AcpAgentConfig): string {
  return JSON.stringify([
    agent.command,
    agent.args,
    agent.env,
    agent.cwd ?? null,
  ]);
}

async function applyConfigOption(
  managed: ManagedAcpSession,
  configId: string,
  value: string,
): Promise<void> {
  const res = await managed.connection.agent.request(
    methods.agent.session.setConfigOption,
    { sessionId: managed.activeSession.sessionId, configId, value },
  );
  useAcpSessionConfig
    .getState()
    .setOptions(
      managed.chatSessionId,
      orderConfigOptions(normalizeConfigOptions(res.configOptions)),
    );
}

registerAcpConfigSetter(async (chatSessionId, configId, value) => {
  const managed = sessions.get(chatSessionId);
  if (!managed) throw new Error("The coding agent isn't running yet.");
  await applyConfigOption(managed, configId, value);
  useAcpSessionConfig.getState().remember(managed.agentId, configId, value);
});

function destroySession(chatSessionId: string): void {
  cancelAcpPermissionsForSession(chatSessionId);
  useAcpSessionConfig.getState().clear(chatSessionId);
  const existing = sessions.get(chatSessionId);
  if (!existing) return;
  sessions.delete(chatSessionId);
  existing.activeTurn = null;
  try {
    existing.activeSession.dispose();
  } catch {}
  try {
    existing.connection.close();
  } catch {}
  void existing.terminalManager.releaseAll();
  void existing.process.kill();
}

registerAcpSessionKiller(destroySession);

export function killAcpSession(chatSessionId: string): void {
  destroySession(chatSessionId);
}

export function killAllAcpSessions(): void {
  for (const id of Array.from(sessions.keys())) {
    destroySession(id);
  }
}

function sliceLines(
  content: string,
  line?: number | null,
  limit?: number | null,
): string {
  if (line == null && limit == null) return content;
  const lines = content.split("\n");
  const start = line != null ? Math.max(0, Math.floor(line) - 1) : 0;
  const end =
    limit != null ? start + Math.max(0, Math.floor(limit)) : lines.length;
  return lines.slice(start, end).join("\n");
}

function fsCapabilitiesForWorkspace(workspace: WorkspaceEnv): boolean {
  return workspace.kind === "local" || workspace.kind === "ssh";
}

async function readTextFileForWorkspace(
  workspace: WorkspaceEnv,
  path: string,
  line?: number | null,
  limit?: number | null,
): Promise<string> {
  if (workspace.kind === "ssh") {
    const safety = checkReadable(path);
    if (!safety.ok) throw RequestError.invalidParams(undefined, safety.reason);
    const result = await sshRpc<ReadResult>(
      "fs_read_file",
      { path, force: false },
      workspace.hostId,
    );
    if (result.kind !== "text") {
      throw RequestError.invalidParams(
        undefined,
        `Cannot read non-text or oversized file: ${path}`,
      );
    }
    return sliceLines(result.content, line, limit);
  }

  const safety = await checkReadableCanonical(path, (p) =>
    invoke<string>("fs_canonicalize", { path: p, workspace }),
  );
  if (!safety.ok) throw RequestError.invalidParams(undefined, safety.reason);
  const result = await invoke<ReadResult>("fs_read_file", {
    path: safety.canonical,
    workspace,
  });
  if (result.kind !== "text") {
    throw RequestError.invalidParams(
      undefined,
      `Cannot read non-text or oversized file: ${path}`,
    );
  }
  return sliceLines(result.content, line, limit);
}

async function writeTextFileForWorkspace(
  workspace: WorkspaceEnv,
  path: string,
  content: string,
): Promise<void> {
  if (workspace.kind === "ssh") {
    const safety = checkWritable(path);
    if (!safety.ok) throw RequestError.invalidParams(undefined, safety.reason);
    await sshRpc<number>(
      "fs_write_file",
      { path, content },
      workspace.hostId,
    );
    return;
  }

  const safety = await checkWritableCanonical(path, (p) =>
    invoke<string>("fs_canonicalize", { path: p, workspace }),
  );
  if (!safety.ok) throw RequestError.invalidParams(undefined, safety.reason);
  await invoke<number>("fs_write_file", {
    path: safety.canonical,
    content,
    workspace,
  });
}

async function resolveSessionCwd(opts: {
  agent: AcpAgentConfig;
  workspace: WorkspaceEnv;
  getCwd: () => string | null;
  getWorkspaceRoot: () => string | null;
}): Promise<{ spawnCwd: string | null; sessionCwd: string }> {
  const configured = opts.agent.cwd?.trim() || null;
  const raw = configured ?? opts.getCwd() ?? opts.getWorkspaceRoot();

  if (opts.workspace.kind === "local") {
    const resolved = raw || (await native.workspaceCurrentDir());
    return { spawnCwd: resolved, sessionCwd: resolved };
  }

  if (opts.workspace.kind === "wsl") {
    if (raw?.startsWith("/")) {
      return { spawnCwd: raw, sessionCwd: raw };
    }
    try {
      const home = await getWslHome(opts.workspace.distro);
      if (home) return { spawnCwd: home, sessionCwd: home };
    } catch {}
    return { spawnCwd: null, sessionCwd: "/" };
  }

  // SSH workspace: ACP session/new requires an absolute POSIX path.
  const conn = useHostStore.getState().connections[opts.workspace.hostId];
  const remoteHome =
    conn && conn.state === "online" && conn.home ? conn.home : null;
  const cleaned = raw?.trim() || null;
  if (cleaned?.startsWith("/")) {
    return { spawnCwd: cleaned, sessionCwd: cleaned };
  }
  if (cleaned?.startsWith("~/") && remoteHome) {
    const expanded = `${remoteHome.replace(/\/+$/, "")}/${cleaned.slice(2)}`;
    return { spawnCwd: expanded, sessionCwd: expanded };
  }
  if (remoteHome?.startsWith("/")) {
    return { spawnCwd: remoteHome, sessionCwd: remoteHome };
  }
  return { spawnCwd: cleaned, sessionCwd: "/" };
}

function parseDataUrl(url: string): { mimeType: string; data: string } | null {
  const match = url.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) return null;
  return { mimeType: match[1], data: match[2] };
}

export function extractUserPromptBlocks(
  messages: readonly UIMessage[],
  supportsImages: boolean,
): ContentBlock[] {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (msg.role !== "user") continue;
    const blocks: ContentBlock[] = [];
    for (const part of msg.parts) {
      if (part.type === "text" && part.text) {
        blocks.push({ type: "text", text: part.text });
      } else if (part.type === "file") {
        const filePart = part as {
          type: "file";
          mediaType?: string;
          url?: string;
          filename?: string;
        };
        if (
          supportsImages &&
          filePart.mediaType?.startsWith("image/") &&
          filePart.url
        ) {
          const parsed = parseDataUrl(filePart.url);
          if (parsed) {
            blocks.push({
              type: "image",
              mimeType: parsed.mimeType,
              data: parsed.data,
            });
            continue;
          }
        }
        if (filePart.filename) {
          blocks.push({
            type: "text",
            text: `[attached file: ${filePart.filename}]`,
          });
        }
      }
    }
    return blocks;
  }
  return [];
}

function mapStopReason(stopReason: string): FinishReason {
  switch (stopReason) {
    case "end_turn":
    case "cancelled":
      return "stop";
    case "max_tokens":
    case "max_turn_requests":
      return "length";
    case "refusal":
      return "content-filter";
    default:
      return "other";
  }
}

async function waitForExitBriefly(
  proc: AcpProcessTransport,
  timeoutMs = 200,
): Promise<AcpExit | null> {
  if (proc.exitInfo) return proc.exitInfo;
  return Promise.race([
    proc.exited,
    new Promise<AcpExit | null>((resolve) => {
      setTimeout(() => resolve(proc.exitInfo), timeoutMs);
    }),
  ]);
}

function nextUpdateWithAbort<T>(
  promise: Promise<T>,
  signal?: AbortSignal,
): Promise<{ aborted: true } | { aborted: false; value: T }> {
  if (!signal) {
    return promise.then((value) => ({ aborted: false as const, value }));
  }
  if (signal.aborted) {
    return Promise.resolve({ aborted: true as const });
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => resolve({ aborted: true });
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve({ aborted: false, value });
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      },
    );
  });
}

async function ensureSession(opts: {
  chatSessionId: string;
  agent: AcpAgentConfig;
  workspace: WorkspaceEnv;
  locationLabel: string;
  getCwd: () => string | null;
  getWorkspaceRoot: () => string | null;
  onStep?: (step: string | null) => void;
  abortSignal?: AbortSignal;
}): Promise<{ session: ManagedAcpSession; authMethods: AuthMethod[] }> {
  const workspaceKey = workspaceScopeKey(opts.workspace);
  const fingerprint = agentSpecFingerprint(opts.agent);
  const existing = sessions.get(opts.chatSessionId);
  if (
    existing &&
    existing.agentId === opts.agent.id &&
    existing.agentFingerprint === fingerprint &&
    existing.workspaceKey === workspaceKey &&
    !existing.connection.signal.aborted &&
    existing.process.exitInfo === null
  ) {
    return { session: existing, authMethods: existing.authMethods };
  }

  if (existing) destroySession(opts.chatSessionId);

  const agentName = opts.agent.name.trim() || opts.agent.command;
  opts.onStep?.(`Starting ${agentName}...`);

  const { spawnCwd, sessionCwd } = await resolveSessionCwd({
    agent: opts.agent,
    workspace: opts.workspace,
    getCwd: opts.getCwd,
    getWorkspaceRoot: opts.getWorkspaceRoot,
  });

  if (opts.abortSignal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }

  const proc = await spawnAcpProcess({
    command: opts.agent.command,
    args: opts.agent.args,
    env: opts.agent.env,
    cwd: spawnCwd,
    workspace: opts.workspace,
  });

  if (opts.abortSignal?.aborted) {
    await proc.kill();
    throw new DOMException("Aborted", "AbortError");
  }

  const fsEnabled = fsCapabilitiesForWorkspace(opts.workspace);
  const terminalManager = createAcpTerminalManager({
    chatSessionId: opts.chatSessionId,
    workspace: opts.workspace,
    defaultCwd: sessionCwd,
  });
  let managedRef: ManagedAcpSession | null = null;
  let permSeq = 0;

  const app = client({ name: "terax" });

  app.onRequest(
    methods.client.session.requestPermission,
    async ({ params, signal }) => {
      const turn = managedRef?.activeTurn;
      if (!turn || signal.aborted || turn.abortSignal?.aborted) {
        return { outcome: { outcome: "cancelled" as const } };
      }

      permSeq += 1;
      const approvalId = `acp-perm-${opts.chatSessionId}-${permSeq}-${Date.now()}`;
      const { chunks, record } = turn.mapper.requestPermission(
        approvalId,
        params.toolCall,
      );
      for (const chunk of chunks) turn.enqueue(chunk);

      const options = params.options.map((o) => ({
        optionId: o.optionId,
        name: o.name,
        kind: o.kind,
      }));

      return new Promise((resolve) => {
        let settled = false;

        const finishCancelled = () => {
          if (settled) return;
          settled = true;
          signal.removeEventListener("abort", onCancel);
          turn.abortSignal?.removeEventListener("abort", onCancel);
          resolve({ outcome: { outcome: "cancelled" } });
        };

        const onCancel = () => {
          cancelAcpPermission(approvalId);
          finishCancelled();
        };

        signal.addEventListener("abort", onCancel, { once: true });
        turn.abortSignal?.addEventListener("abort", onCancel, { once: true });

        registerAcpPermission({
          approvalId,
          chatSessionId: opts.chatSessionId,
          toolCallId: record.toolCallId,
          title: record.title,
          kind: record.kind,
          locations: record.locations.map((loc) => ({
            path: loc.path,
            ...(loc.line != null ? { line: loc.line } : {}),
          })),
          rawInput: record.rawInput,
          options,
          resolve: (optionId) => {
            if (settled) return;
            settled = true;
            signal.removeEventListener("abort", onCancel);
            turn.abortSignal?.removeEventListener("abort", onCancel);
            const chosen = options.find((o) => o.optionId === optionId);
            const isReject =
              chosen?.kind === "reject_once" ||
              chosen?.kind === "reject_always";
            const followChunks = turn.mapper.resolvePermission(
              record.toolCallId,
              isReject ? "denied" : "approved",
            );
            for (const chunk of followChunks) turn.enqueue(chunk);
            resolve({
              outcome: { outcome: "selected", optionId },
            });
          },
          cancel: finishCancelled,
        });
      });
    },
  );

  if (fsEnabled) {
    app.onRequest(methods.client.fs.readTextFile, async ({ params }) => {
      const content = await readTextFileForWorkspace(
        opts.workspace,
        params.path,
        params.line,
        params.limit,
      );
      return { content };
    });

    app.onRequest(methods.client.fs.writeTextFile, async ({ params }) => {
      await writeTextFileForWorkspace(
        opts.workspace,
        params.path,
        params.content,
      );
      return {};
    });
  }

  app.onRequest(methods.client.terminal.create, async ({ params }) =>
    terminalManager.createTerminal(params),
  );
  app.onRequest(methods.client.terminal.output, async ({ params }) =>
    terminalManager.terminalOutput(params),
  );
  app.onRequest(
    methods.client.terminal.waitForExit,
    async ({ params, signal }) =>
      terminalManager.waitForTerminalExit(params, signal),
  );
  app.onRequest(methods.client.terminal.kill, async ({ params }) =>
    terminalManager.killTerminal(params),
  );
  app.onRequest(methods.client.terminal.release, async ({ params }) =>
    terminalManager.releaseTerminal(params),
  );

  const stream = ndJsonStream(proc.writable, proc.readable);
  const connection = app.connect(stream);

  const onAbortDuringInit = () => {
    connection.close(new DOMException("Aborted", "AbortError"));
    void proc.kill();
  };
  opts.abortSignal?.addEventListener("abort", onAbortDuringInit, {
    once: true,
  });

  let authMethods: AuthMethod[] = [];
  try {
    const initResp = await connection.agent.request(
      methods.agent.initialize,
      {
        protocolVersion: PROTOCOL_VERSION,
        clientCapabilities: {
          fs: {
            readTextFile: fsEnabled,
            writeTextFile: fsEnabled,
          },
          terminal: true,
        },
        clientInfo: {
          name: "terax",
          title: "Terax",
          version: "0.9.0",
        },
      },
      opts.abortSignal
        ? { cancellationSignal: opts.abortSignal, stopWaitingOnCancel: true }
        : undefined,
    );
    authMethods = initResp.authMethods ?? [];

    const teraxMcp = await resolveTeraxMcpServer(opts.workspace, proc.id);
    let sessionBuilder = connection.agent.buildSession(sessionCwd);
    if (teraxMcp) {
      sessionBuilder = sessionBuilder.withMcpServer(teraxMcp);
    }

    const activeSession = await sessionBuilder.start(
      opts.abortSignal
        ? { cancellationSignal: opts.abortSignal, stopWaitingOnCancel: true }
        : undefined,
    );

    const managed: ManagedAcpSession = {
      chatSessionId: opts.chatSessionId,
      agentId: opts.agent.id,
      agentFingerprint: fingerprint,
      workspaceKey,
      workspace: opts.workspace,
      locationLabel: opts.locationLabel,
      process: proc,
      connection,
      activeSession,
      terminalManager,
      authMethods,
      supportsImagePrompt: Boolean(
        initResp.agentCapabilities?.promptCapabilities?.image,
      ),
      activeTurn: null,
    };
    managedRef = managed;
    sessions.set(opts.chatSessionId, managed);

    // Model / effort / mode pickers come straight from the agent; re-apply the
    // user's last choices for this agent so they survive new chats and restarts.
    const configStore = useAcpSessionConfig.getState();
    const initialConfig = orderConfigOptions(
      normalizeConfigOptions(activeSession.newSessionResponse.configOptions),
    );
    configStore.setOptions(opts.chatSessionId, initialConfig);
    for (const pref of pendingPreferences(
      initialConfig,
      configStore.preferred[opts.agent.id],
    )) {
      await applyConfigOption(managed, pref.configId, pref.value).catch(() => {});
    }

    // The agent process ending (ssh drop, crash, `exit`) retires the session
    // even if the JSON-RPC stream didn't notice, so the panel can boot a new one.
    void proc.exited.then(() => {
      if (sessions.get(opts.chatSessionId) === managed) {
        destroySession(opts.chatSessionId);
      }
    });

    void connection.closed.then(() => {
      if (sessions.get(opts.chatSessionId) === managed) {
        destroySession(opts.chatSessionId);
      }
    });

    return { session: managed, authMethods };
  } catch (err) {
    connection.close(err);
    void terminalManager.releaseAll();
    const exit = await waitForExitBriefly(proc);
    void proc.kill();
    const formatted = formatAcpError(err, {
      agent: opts.agent,
      locationLabel: opts.locationLabel,
      isLocal: opts.workspace.kind === "local",
      authMethods,
      exit,
    });
    throw new Error(formatted);
  } finally {
    opts.abortSignal?.removeEventListener("abort", onAbortDuringInit);
  }
}

const prewarming = new Map<string, Promise<void>>();

/**
 * Starts the agent process and its ACP session ahead of the first prompt so
 * sending doesn't pay npx resolution + agent boot (~20 s for Claude Code over
 * ssh). Idempotent; a failure is swallowed and resurfaces on the real send.
 */
export function prewarmAcpSession(opts: {
  chatSessionId: string;
  agentId: string;
  getCwd: () => string | null;
  getWorkspaceRoot: () => string | null;
}): Promise<void> {
  const inflight = prewarming.get(opts.chatSessionId);
  if (inflight) return inflight;
  const run = ensureAcpAgentsHydrated()
    .then(() => {
      const agent = acpAgentsStore
        .getState()
        .agents.find((a) => a.id === opts.agentId);
      if (!agent?.enabled || !agent.command.trim()) return;
      const workspace = currentWorkspaceEnv();
      return ensureSession({
        chatSessionId: opts.chatSessionId,
        agent,
        workspace,
        locationLabel: workspaceLocationLabel(
          workspace,
          useHostStore.getState().hosts,
        ),
        getCwd: opts.getCwd,
        getWorkspaceRoot: opts.getWorkspaceRoot,
      });
    })
    .then(() => undefined)
    .catch((err) => {
      console.warn("[terax] acp prewarm failed:", err);
    })
    .finally(() => prewarming.delete(opts.chatSessionId));
  prewarming.set(opts.chatSessionId, run);
  return run;
}

export type RunAcpTurnOptions = {
  chatSessionId: string;
  agentId: string;
  messages: readonly UIMessage[];
  abortSignal?: AbortSignal;
  getCwd: () => string | null;
  getWorkspaceRoot: () => string | null;
  onStep?: (step: string | null) => void;
  onPlan?: (todos: Todo[]) => void;
};

export function runAcpTurnStream(
  opts: RunAcpTurnOptions,
): ReadableStream<UIMessageChunk> {
  return new ReadableStream<UIMessageChunk>({
    async start(controller) {
      const agent = acpAgentsStore
        .getState()
        .agents.find((a) => a.id === opts.agentId);
      if (!agent?.enabled || !agent.command.trim()) {
        controller.error(
          new Error(
            "Selected coding agent is disabled or no longer configured. Pick another model or re-enable it in Settings.",
          ),
        );
        return;
      }

      const workspace = currentWorkspaceEnv();
      const hosts = useHostStore.getState().hosts;
      const locationLabel = workspaceLocationLabel(workspace, hosts);
      const isLocal = workspace.kind === "local";

      let managed: ManagedAcpSession | null = null;
      let closed = false;

      const safeEnqueue = (chunk: UIMessageChunk) => {
        if (closed) return;
        try {
          controller.enqueue(chunk);
        } catch {
          closed = true;
        }
      };

      const safeClose = () => {
        if (closed) return;
        closed = true;
        try {
          controller.close();
        } catch {}
      };

      const safeError = (err: Error) => {
        if (closed) return;
        closed = true;
        try {
          controller.error(err);
        } catch {}
      };

      try {
        // Join a warm-up already in flight instead of spawning a second agent.
        await prewarming.get(opts.chatSessionId);
        const ensured = await ensureSession({
          chatSessionId: opts.chatSessionId,
          agent,
          workspace,
          locationLabel,
          getCwd: opts.getCwd,
          getWorkspaceRoot: opts.getWorkspaceRoot,
          onStep: opts.onStep,
          abortSignal: opts.abortSignal,
        });
        managed = ensured.session;

        if (opts.abortSignal?.aborted) {
          opts.onStep?.(null);
          safeClose();
          return;
        }

        const promptBlocks = extractUserPromptBlocks(
          opts.messages,
          managed.supportsImagePrompt,
        );
        if (promptBlocks.length === 0) {
          opts.onStep?.(null);
          safeClose();
          return;
        }

        const mapper = new AcpTurnMapper({
          onPlan: opts.onPlan,
          onStep: opts.onStep,
          onConfigOptions: (raw) =>
            useAcpSessionConfig
              .getState()
              .setOptions(
                opts.chatSessionId,
                orderConfigOptions(normalizeConfigOptions(raw)),
              ),
        });

        managed.activeTurn = {
          mapper,
          enqueue: safeEnqueue,
          abortSignal: opts.abortSignal,
        };

        const activeManaged = managed;
        const onAbort = () => {
          cancelAcpPermissionsForSession(opts.chatSessionId);
          void activeManaged.connection.agent
            .notify(methods.agent.session.cancel, {
              sessionId: activeManaged.activeSession.sessionId,
            })
            .catch(() => {});
        };
        opts.abortSignal?.addEventListener("abort", onAbort, { once: true });

        safeEnqueue({ type: "start" });
        opts.onStep?.("Thinking...");

        try {
          const promptPromise = activeManaged.activeSession.prompt(promptBlocks);
          // Handled through activeSession.nextUpdate(); attach noop catch to
          // avoid unhandled rejection warnings when the turn fails.
          promptPromise.catch(() => {});

          while (true) {
            const next = await nextUpdateWithAbort(
              activeManaged.activeSession.nextUpdate(),
              opts.abortSignal,
            );
            if (next.aborted) {
              // Give the agent a brief window to finish cancelling cleanly so
              // the session can stay alive; otherwise recycle it on next send.
              const settled = await Promise.race([
                promptPromise.then(
                  () => true,
                  () => true,
                ),
                new Promise<boolean>((resolve) =>
                  setTimeout(() => resolve(false), 400),
                ),
              ]);
              for (const chunk of mapper.flush("cancelled")) {
                safeEnqueue(chunk);
              }
              safeEnqueue({ type: "abort", reason: "cancelled" });
              if (!settled) {
                destroySession(opts.chatSessionId);
              }
              safeClose();
              return;
            }

            const msg = next.value;
            if (msg.kind === "stop") {
              const flushMode =
                msg.stopReason === "cancelled" ? "cancelled" : "end_turn";
              for (const chunk of mapper.flush(flushMode)) {
                safeEnqueue(chunk);
              }
              safeEnqueue({
                type: "finish",
                finishReason: mapStopReason(msg.stopReason),
              });
              safeClose();
              return;
            }

            for (const chunk of mapper.applyUpdate(msg.update)) {
              safeEnqueue(chunk);
            }
          }
        } finally {
          opts.abortSignal?.removeEventListener("abort", onAbort);
          if (managed.activeTurn?.mapper === mapper) {
            managed.activeTurn = null;
          }
          cancelAcpPermissionsForSession(opts.chatSessionId);
        }
      } catch (err) {
        opts.onStep?.(null);
        if (opts.abortSignal?.aborted) {
          safeClose();
          return;
        }
        let exit: AcpExit | null = null;
        if (managed) {
          if (managed.connection.signal.aborted || managed.process.exitInfo) {
            exit = await waitForExitBriefly(managed.process);
          }
          destroySession(opts.chatSessionId);
        }
        const formatted = formatAcpError(err, {
          agent,
          locationLabel,
          isLocal,
          authMethods: managed?.authMethods,
          exit,
        });
        safeError(new Error(formatted));
      }
    },
  });
}
