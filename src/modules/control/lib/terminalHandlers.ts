import type { GhosttyTerminalEvent } from "@terax/ghostty-core/protocol";
import {
  type Tab,
  type TerminalTab,
  tabEnv,
} from "@/modules/tabs/lib/useTabs";
import { selectLiveTerminals } from "@/modules/terminal/lib/liveTerminals";
import { findLeafCwd, hasLeaf, leafIds } from "@/modules/terminal/lib/panes";
import type {
  LeafBufferSnapshot,
  LeafCommandStatus,
} from "@/modules/terminal/lib/terminalSessionApi";
import { ControlRequestError } from "./errors";
import { encodeTerminalKeys } from "./terminalKeys";
import {
  MAX_TERMINAL_OUTPUT_BYTES,
  sliceLastLines,
  type TerminalOffsetTracker,
  truncateOutputTail,
  utf8ByteLength,
} from "./terminalRead";
import { runCommandInTerminal, type ShellMarkerFlavor } from "./terminalRun";

export const MAX_TERMINAL_READ_LINES = 2_000;
export const DEFAULT_TERMINAL_READ_LINES = 200;
export const MAX_TERMINAL_WRITE_BYTES = 32 * 1024;
export const MAX_TERMINAL_KEYS = 64;
export const MAX_TERMINAL_COMMAND_BYTES = 16 * 1024;
export const MAX_TERMINAL_PATTERN_BYTES = 512;
export const MAX_TERMINAL_TIMEOUT_MS = 600_000;
export const DEFAULT_TERMINAL_RUN_TIMEOUT_MS = 30_000;
export const DEFAULT_TERMINAL_WAIT_TIMEOUT_MS = 30_000;
const NEW_TERMINAL_READY_TIMEOUT_MS = 3_000;
const RUN_NEW_TERMINAL_READY_TIMEOUT_MS = 8_000;
const RUN_NEW_SHELL_SETTLE_MS = 600;
const BRIDGE_TYPING_TTL_MS = 3_500;
const BRIDGE_DONE_TTL_MS = 2_500;

export type TerminalKind = "local" | "ssh" | "wsl";

export type TerminalInfo = {
  terminal_id: number;
  tab_id: number;
  title: string;
  cwd: string | null;
  host: string | null;
  kind: TerminalKind;
  focused: boolean;
  running: boolean;
  private: boolean;
};

export type TerminalListResult = {
  terminals: TerminalInfo[];
};

export type TerminalReadParams = {
  terminal_id: number;
  mode?: "screen" | "scrollback";
  lines?: number;
  since_offset?: number;
};

export type TerminalReadResult = {
  text: string;
  offset: number;
  cursor?: { row: number; col: number };
  running: boolean;
  exit_code: number | null;
};

export type TerminalWriteParams = {
  terminal_id: number;
  text: string;
  submit: boolean;
};

export type TerminalWriteResult = {
  written: number;
};

export type TerminalKeyParams = {
  terminal_id: number;
  keys: string[];
};

export type TerminalRunParams = {
  terminal_id?: number;
  command: string;
  timeout_ms: number;
  new: boolean;
  cwd?: string;
};

export type TerminalRunResult = {
  terminal_id: number;
  output: string;
  exit_code: number | null;
  timed_out: boolean;
};

export type TerminalWaitParams = {
  terminal_id: number;
  pattern?: string;
  idle_ms?: number;
  timeout_ms: number;
};

export type TerminalWaitResult = {
  matched: boolean;
  text: string;
  timed_out: boolean;
};

export type TerminalOpenParams = {
  host?: string;
  cwd?: string;
  title?: string;
};

export type TerminalOpenResult = {
  terminal_id: number;
};

export type OpenTerminalCallbackResult =
  | { terminalId: number }
  | { error: { code: string; message: string } };

export type TerminalBridgeDeps = {
  getTabs: () => Tab[];
  getActiveTabId: () => number;
  resolveHostAlias: (hostId: string) => string | null;
  leafCwd: (leafId: number) => string | null;
  readLeafBuffer: (
    leafId: number,
    mode: "screen" | "scrollback",
    maxLines: number,
  ) => LeafBufferSnapshot | null;
  readLeafTextRange: (
    leafId: number,
    startLine: number,
    endLine: number,
    startCol?: number,
    endCol?: number,
  ) => string | null;
  leafSemanticMarkerPosition: (
    leafId: number,
    marker: number,
  ) => { line: number; col: number } | null;
  leafBufferCursorLine: (leafId: number) => number | null;
  leafCommandStatus: (leafId: number) => LeafCommandStatus | null;
  leafHasForegroundProcess: (leafId: number) => Promise<boolean>;
  ptyIdForLeaf: (leafId: number) => number | null;
  writeToSession: (leafId: number, data: string) => boolean;
  submitToLeaf: (leafId: number, text: string) => boolean;
  whenSessionReady: (leafId: number, timeoutMs?: number) => Promise<void>;
  subscribeLeafEvents: (
    leafId: number,
    listener: (event: GhosttyTerminalEvent) => void,
  ) => () => void;
  subscribeLeafOutput: (leafId: number, listener: () => void) => () => void;
  markAgentActivity: (
    leafId: number,
    label: string,
    ttlMs: number,
    ptyId?: number | null,
  ) => void;
  openTerminal: (
    params: TerminalOpenParams,
  ) => Promise<OpenTerminalCallbackResult>;
  isWindowsLocal: boolean;
  offsetTracker: TerminalOffsetTracker;
};

function requireObject(params: unknown, method: string): Record<string, unknown> {
  if (typeof params !== "object" || params === null || Array.isArray(params)) {
    throw new ControlRequestError(
      "invalid_params",
      `${method} parameters must be an object`,
    );
  }
  return params as Record<string, unknown>;
}

export function parseTerminalId(value: unknown): number {
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) {
    return value;
  }
  if (typeof value === "string" && /^\d+$/.test(value)) {
    const parsed = Number(value);
    if (Number.isSafeInteger(parsed) && parsed > 0) return parsed;
  }
  throw new ControlRequestError(
    "invalid_params",
    "terminal_id must be a positive integer",
  );
}

export function parseTerminalReadParams(params: unknown): TerminalReadParams {
  const obj = requireObject(params, "terminal_read");
  const terminal_id = parseTerminalId(obj.terminal_id);
  let mode: "screen" | "scrollback" | undefined;
  if (obj.mode !== undefined) {
    if (obj.mode !== "screen" && obj.mode !== "scrollback") {
      throw new ControlRequestError(
        "invalid_params",
        "mode must be 'screen' or 'scrollback'",
      );
    }
    mode = obj.mode;
  }
  let lines: number | undefined;
  if (obj.lines !== undefined) {
    if (
      typeof obj.lines !== "number" ||
      !Number.isSafeInteger(obj.lines) ||
      obj.lines < 1 ||
      obj.lines > MAX_TERMINAL_READ_LINES
    ) {
      throw new ControlRequestError(
        "invalid_params",
        `lines must be an integer between 1 and ${MAX_TERMINAL_READ_LINES}`,
      );
    }
    lines = obj.lines;
  }
  let since_offset: number | undefined;
  if (obj.since_offset !== undefined) {
    if (
      typeof obj.since_offset !== "number" ||
      !Number.isSafeInteger(obj.since_offset) ||
      obj.since_offset < 0
    ) {
      throw new ControlRequestError(
        "invalid_params",
        "since_offset must be a non-negative integer",
      );
    }
    since_offset = obj.since_offset;
  }
  return { terminal_id, mode, lines, since_offset };
}

export function parseTerminalWriteParams(params: unknown): TerminalWriteParams {
  const obj = requireObject(params, "terminal_write");
  const terminal_id = parseTerminalId(obj.terminal_id);
  if (typeof obj.text !== "string") {
    throw new ControlRequestError("invalid_params", "text must be a string");
  }
  if (utf8ByteLength(obj.text) > MAX_TERMINAL_WRITE_BYTES) {
    throw new ControlRequestError(
      "invalid_params",
      `text exceeds ${MAX_TERMINAL_WRITE_BYTES} bytes`,
    );
  }
  if (obj.submit !== undefined && typeof obj.submit !== "boolean") {
    throw new ControlRequestError("invalid_params", "submit must be a boolean");
  }
  return {
    terminal_id,
    text: obj.text,
    submit: (obj.submit as boolean | undefined) ?? false,
  };
}

export function parseTerminalKeyParams(params: unknown): TerminalKeyParams {
  const obj = requireObject(params, "terminal_key");
  const terminal_id = parseTerminalId(obj.terminal_id);
  if (
    !Array.isArray(obj.keys) ||
    obj.keys.length === 0 ||
    obj.keys.length > MAX_TERMINAL_KEYS ||
    !obj.keys.every((k) => typeof k === "string" && k.trim().length > 0)
  ) {
    throw new ControlRequestError(
      "invalid_params",
      `keys must be a non-empty array of at most ${MAX_TERMINAL_KEYS} strings`,
    );
  }
  return { terminal_id, keys: obj.keys as string[] };
}

export function parseTerminalRunParams(params: unknown): TerminalRunParams {
  const obj = requireObject(params, "terminal_run");
  const terminal_id =
    obj.terminal_id !== undefined ? parseTerminalId(obj.terminal_id) : undefined;
  if (typeof obj.command !== "string" || obj.command.trim().length === 0) {
    throw new ControlRequestError(
      "invalid_params",
      "command must be a non-empty string",
    );
  }
  if (utf8ByteLength(obj.command) > MAX_TERMINAL_COMMAND_BYTES) {
    throw new ControlRequestError(
      "invalid_params",
      `command exceeds ${MAX_TERMINAL_COMMAND_BYTES} bytes`,
    );
  }
  let timeout_ms = DEFAULT_TERMINAL_RUN_TIMEOUT_MS;
  if (obj.timeout_ms !== undefined) {
    if (
      typeof obj.timeout_ms !== "number" ||
      !Number.isSafeInteger(obj.timeout_ms) ||
      obj.timeout_ms < 1 ||
      obj.timeout_ms > MAX_TERMINAL_TIMEOUT_MS
    ) {
      throw new ControlRequestError(
        "invalid_params",
        `timeout_ms must be between 1 and ${MAX_TERMINAL_TIMEOUT_MS}`,
      );
    }
    timeout_ms = obj.timeout_ms;
  }
  if (obj.new !== undefined && typeof obj.new !== "boolean") {
    throw new ControlRequestError("invalid_params", "new must be a boolean");
  }
  const openNew = (obj.new as boolean | undefined) ?? false;
  if (openNew && terminal_id !== undefined) {
    throw new ControlRequestError(
      "invalid_params",
      "cannot specify both terminal_id and new=true",
    );
  }
  let cwd: string | undefined;
  if (obj.cwd !== undefined) {
    if (typeof obj.cwd !== "string" || obj.cwd.length === 0) {
      throw new ControlRequestError(
        "invalid_params",
        "cwd must be a non-empty string",
      );
    }
    cwd = obj.cwd;
  }
  return { terminal_id, command: obj.command, timeout_ms, new: openNew, cwd };
}

export function parseTerminalWaitParams(params: unknown): TerminalWaitParams {
  const obj = requireObject(params, "terminal_wait");
  const terminal_id = parseTerminalId(obj.terminal_id);
  let pattern: string | undefined;
  if (obj.pattern !== undefined) {
    if (
      typeof obj.pattern !== "string" ||
      obj.pattern.length === 0 ||
      obj.pattern.length > MAX_TERMINAL_PATTERN_BYTES
    ) {
      throw new ControlRequestError(
        "invalid_params",
        `pattern must be a string of 1-${MAX_TERMINAL_PATTERN_BYTES} characters`,
      );
    }
    pattern = obj.pattern;
  }
  let idle_ms: number | undefined;
  if (obj.idle_ms !== undefined) {
    if (
      typeof obj.idle_ms !== "number" ||
      !Number.isSafeInteger(obj.idle_ms) ||
      obj.idle_ms < 0 ||
      obj.idle_ms > MAX_TERMINAL_TIMEOUT_MS
    ) {
      throw new ControlRequestError(
        "invalid_params",
        `idle_ms must be between 0 and ${MAX_TERMINAL_TIMEOUT_MS}`,
      );
    }
    idle_ms = obj.idle_ms;
  }
  if (pattern === undefined && idle_ms === undefined) {
    throw new ControlRequestError(
      "invalid_params",
      "terminal_wait requires pattern and/or idle_ms",
    );
  }
  let timeout_ms = DEFAULT_TERMINAL_WAIT_TIMEOUT_MS;
  if (obj.timeout_ms !== undefined) {
    if (
      typeof obj.timeout_ms !== "number" ||
      !Number.isSafeInteger(obj.timeout_ms) ||
      obj.timeout_ms < 1 ||
      obj.timeout_ms > MAX_TERMINAL_TIMEOUT_MS
    ) {
      throw new ControlRequestError(
        "invalid_params",
        `timeout_ms must be between 1 and ${MAX_TERMINAL_TIMEOUT_MS}`,
      );
    }
    timeout_ms = obj.timeout_ms;
  }
  return { terminal_id, pattern, idle_ms, timeout_ms };
}

export function parseTerminalOpenParams(params: unknown): TerminalOpenParams {
  if (params === undefined || params === null) return {};
  const obj = requireObject(params, "terminal_open");
  let host: string | undefined;
  if (obj.host !== undefined) {
    if (typeof obj.host !== "string" || obj.host.trim().length === 0) {
      throw new ControlRequestError(
        "invalid_params",
        "host must be a non-empty string",
      );
    }
    host = obj.host;
  }
  let cwd: string | undefined;
  if (obj.cwd !== undefined) {
    if (typeof obj.cwd !== "string" || obj.cwd.length === 0) {
      throw new ControlRequestError(
        "invalid_params",
        "cwd must be a non-empty string",
      );
    }
    cwd = obj.cwd;
  }
  let title: string | undefined;
  if (obj.title !== undefined) {
    if (typeof obj.title !== "string" || obj.title.length === 0) {
      throw new ControlRequestError(
        "invalid_params",
        "title must be a non-empty string",
      );
    }
    title = obj.title;
  }
  return { host, cwd, title };
}

export function findLiveTerminalByLeaf(
  tabs: Tab[],
  leafId: number,
): TerminalTab | null {
  for (const tab of selectLiveTerminals(tabs)) {
    if (hasLeaf(tab.paneTree, leafId)) return tab;
  }
  return null;
}

function requireAccessibleTerminal(tabs: Tab[], leafId: number): TerminalTab {
  const tab = findLiveTerminalByLeaf(tabs, leafId);
  if (!tab) {
    throw new ControlRequestError(
      "terminal_not_found",
      `no live terminal with id ${leafId}`,
    );
  }
  if (tab.private === true) {
    throw new ControlRequestError(
      "terminal_private",
      `terminal ${leafId} is private`,
    );
  }
  return tab;
}

function shellFlavorForTab(tab: TerminalTab, isWindowsLocal: boolean): ShellMarkerFlavor {
  const env = tabEnv(tab);
  if (env.kind === "local" && isWindowsLocal) return "cmd";
  return "posix";
}

export async function handleTerminalList(
  deps: TerminalBridgeDeps,
): Promise<TerminalListResult> {
  const tabs = deps.getTabs();
  const activeTabId = deps.getActiveTabId();
  const liveTabs = selectLiveTerminals(tabs);
  const liveLeafSet = new Set<number>();
  const terminals: TerminalInfo[] = [];

  for (const tab of liveTabs) {
    const env = tabEnv(tab);
    const kind: TerminalKind = env.kind;
    const host =
      env.kind === "ssh"
        ? (deps.resolveHostAlias(env.hostId) ?? env.hostId)
        : null;
    const title = tab.customTitle || tab.title;
    const isPrivate = tab.private === true;

    for (const leafId of leafIds(tab.paneTree)) {
      liveLeafSet.add(leafId);
      const status = deps.leafCommandStatus(leafId);
      const running = status?.shellIntegrated
        ? status.running
        : await deps.leafHasForegroundProcess(leafId);
      const cwd =
        deps.leafCwd(leafId) ?? findLeafCwd(tab.paneTree, leafId) ?? tab.cwd ?? null;
      terminals.push({
        terminal_id: leafId,
        tab_id: tab.id,
        title,
        cwd,
        host,
        kind,
        focused: tab.id === activeTabId && leafId === tab.activeLeafId,
        running,
        private: isPrivate,
      });
    }
  }

  deps.offsetTracker.prune(liveLeafSet);
  return { terminals };
}

export async function handleTerminalRead(
  deps: TerminalBridgeDeps,
  rawParams: unknown,
): Promise<TerminalReadResult> {
  const params = parseTerminalReadParams(rawParams);
  requireAccessibleTerminal(deps.getTabs(), params.terminal_id);

  const effectiveMode =
    params.mode ??
    (params.since_offset !== undefined || params.lines !== undefined
      ? "scrollback"
      : "screen");
  const readLines =
    params.since_offset !== undefined
      ? MAX_TERMINAL_READ_LINES
      : (params.lines ?? DEFAULT_TERMINAL_READ_LINES);

  const snapshot = deps.readLeafBuffer(
    params.terminal_id,
    "scrollback",
    readLines,
  );
  if (!snapshot) {
    throw new ControlRequestError(
      "terminal_unavailable",
      `terminal ${params.terminal_id} session is not ready`,
    );
  }

  let text: string;
  let offset: number;
  if (params.since_offset !== undefined) {
    const delta = deps.offsetTracker.readSince(
      params.terminal_id,
      snapshot.text,
      params.since_offset,
    );
    text =
      params.lines !== undefined
        ? sliceLastLines(delta.text, params.lines)
        : delta.text;
    offset = delta.offset;
  } else {
    offset = deps.offsetTracker.advance(params.terminal_id, snapshot.text);
    text =
      effectiveMode === "screen"
        ? snapshot.screen
        : sliceLastLines(snapshot.text, params.lines ?? DEFAULT_TERMINAL_READ_LINES);
  }

  const running = snapshot.shellIntegrated
    ? snapshot.running
    : await deps.leafHasForegroundProcess(params.terminal_id);

  return {
    text: truncateOutputTail(text, MAX_TERMINAL_OUTPUT_BYTES),
    offset,
    ...(snapshot.cursor ? { cursor: snapshot.cursor } : {}),
    running,
    exit_code: snapshot.exitCode,
  };
}

export function handleTerminalWrite(
  deps: TerminalBridgeDeps,
  rawParams: unknown,
): TerminalWriteResult {
  const params = parseTerminalWriteParams(rawParams);
  requireAccessibleTerminal(deps.getTabs(), params.terminal_id);

  const current = deps.readLeafBuffer(
    params.terminal_id,
    "scrollback",
    MAX_TERMINAL_READ_LINES,
  );
  if (current) {
    deps.offsetTracker.recordActionAnchor(params.terminal_id, current.text);
  }

  deps.markAgentActivity(
    params.terminal_id,
    "Agent typing...",
    BRIDGE_TYPING_TTL_MS,
    deps.ptyIdForLeaf(params.terminal_id),
  );

  const ok = params.submit
    ? deps.submitToLeaf(params.terminal_id, params.text)
    : deps.writeToSession(params.terminal_id, params.text);
  if (!ok) {
    throw new ControlRequestError(
      "terminal_write_failed",
      `terminal ${params.terminal_id} did not accept input`,
    );
  }

  const written =
    utf8ByteLength(params.text) + (params.submit ? 1 : 0);
  return { written };
}

export function handleTerminalKey(
  deps: TerminalBridgeDeps,
  rawParams: unknown,
): Record<string, never> {
  const params = parseTerminalKeyParams(rawParams);
  requireAccessibleTerminal(deps.getTabs(), params.terminal_id);

  const sequence = encodeTerminalKeys(params.keys);

  const current = deps.readLeafBuffer(
    params.terminal_id,
    "scrollback",
    MAX_TERMINAL_READ_LINES,
  );
  if (current) {
    deps.offsetTracker.recordActionAnchor(params.terminal_id, current.text);
  }

  deps.markAgentActivity(
    params.terminal_id,
    "Agent typing...",
    BRIDGE_TYPING_TTL_MS,
    deps.ptyIdForLeaf(params.terminal_id),
  );

  if (!deps.writeToSession(params.terminal_id, sequence)) {
    throw new ControlRequestError(
      "terminal_write_failed",
      `terminal ${params.terminal_id} did not accept key input`,
    );
  }
  return {};
}

export async function handleTerminalOpen(
  deps: TerminalBridgeDeps,
  rawParams: unknown,
): Promise<TerminalOpenResult> {
  const params = parseTerminalOpenParams(rawParams);
  const opened = await deps.openTerminal(params);
  if ("error" in opened) {
    throw new ControlRequestError(opened.error.code, opened.error.message);
  }
  await deps.whenSessionReady(opened.terminalId, NEW_TERMINAL_READY_TIMEOUT_MS);
  return { terminal_id: opened.terminalId };
}

async function waitForInitialPrompt(
  deps: TerminalBridgeDeps,
  leafId: number,
  maxMs: number,
): Promise<void> {
  if (deps.leafCommandStatus(leafId)?.shellIntegrated) return;
  await new Promise<void>((resolve) => {
    let settled = false;
    let unsubEvents: (() => void) | null = null;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      unsubEvents?.();
      resolve();
    };
    const timer = setTimeout(done, maxMs);
    unsubEvents = deps.subscribeLeafEvents(leafId, (event) => {
      if (event.type === "prompt-start" || event.type === "prompt-end") {
        done();
      }
    });
  });
}

export async function handleTerminalRun(
  deps: TerminalBridgeDeps,
  rawParams: unknown,
  defaultLeafId: number | null,
): Promise<TerminalRunResult> {
  const params = parseTerminalRunParams(rawParams);
  let leafId: number;
  let tab: TerminalTab;

  if (params.new) {
    const opened = await deps.openTerminal({ cwd: params.cwd });
    if ("error" in opened) {
      throw new ControlRequestError(opened.error.code, opened.error.message);
    }
    leafId = opened.terminalId;
    await deps.whenSessionReady(
      leafId,
      Math.min(params.timeout_ms, RUN_NEW_TERMINAL_READY_TIMEOUT_MS),
    );
    await waitForInitialPrompt(
      deps,
      leafId,
      Math.min(params.timeout_ms, RUN_NEW_SHELL_SETTLE_MS),
    );
    const createdTab = findLiveTerminalByLeaf(deps.getTabs(), leafId);
    if (!createdTab) {
      throw new ControlRequestError(
        "terminal_unavailable",
        `newly opened terminal ${leafId} is unavailable`,
      );
    }
    tab = createdTab;
  } else {
    const targetId = params.terminal_id ?? defaultLeafId;
    if (targetId === null) {
      throw new ControlRequestError(
        "terminal_not_found",
        "no active terminal available; pass terminal_id or new=true",
      );
    }
    leafId = targetId;
    tab = requireAccessibleTerminal(deps.getTabs(), leafId);
  }

  const ptyId = deps.ptyIdForLeaf(leafId);
  deps.markAgentActivity(leafId, "Agent running...", params.timeout_ms + 2_000, ptyId);

  const outcome = await runCommandInTerminal(
    {
      readScrollback: () =>
        deps.readLeafBuffer(leafId, "scrollback", MAX_TERMINAL_READ_LINES)
          ?.text ?? "",
      readTextRange: (startLine, endLine, startCol, endCol) =>
        deps.readLeafTextRange(leafId, startLine, endLine, startCol, endCol),
      semanticMarkerPosition: (marker) =>
        deps.leafSemanticMarkerPosition(leafId, marker),
      bufferCursorLine: () => deps.leafBufferCursorLine(leafId),
      isShellIntegrated: () =>
        deps.leafCommandStatus(leafId)?.shellIntegrated ?? false,
      submit: (text) => deps.submitToLeaf(leafId, text),
      subscribeEvents: (listener) => deps.subscribeLeafEvents(leafId, listener),
      subscribeOutput: (listener) => deps.subscribeLeafOutput(leafId, listener),
      shellFlavor: shellFlavorForTab(tab, deps.isWindowsLocal),
    },
    params.command,
    params.timeout_ms,
  );

  deps.markAgentActivity(leafId, "Agent", BRIDGE_DONE_TTL_MS, ptyId);

  const postRead = deps.readLeafBuffer(
    leafId,
    "scrollback",
    MAX_TERMINAL_READ_LINES,
  );
  if (postRead) {
    deps.offsetTracker.advance(leafId, postRead.text);
  }

  return {
    terminal_id: leafId,
    output: outcome.output,
    exit_code: outcome.exit_code,
    timed_out: outcome.timed_out,
  };
}

export async function handleTerminalWait(
  deps: TerminalBridgeDeps,
  rawParams: unknown,
): Promise<TerminalWaitResult> {
  const params = parseTerminalWaitParams(rawParams);
  requireAccessibleTerminal(deps.getTabs(), params.terminal_id);

  let regex: RegExp | null = null;
  if (params.pattern !== undefined) {
    try {
      regex = new RegExp(params.pattern, "m");
    } catch (error) {
      throw new ControlRequestError(
        "invalid_params",
        `invalid regex pattern: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  const readCurrent = (): string =>
    deps.readLeafBuffer(
      params.terminal_id,
      "scrollback",
      MAX_TERMINAL_READ_LINES,
    )?.text ?? "";

  const initialText = readCurrent();
  const baseOffset = deps.offsetTracker.consumeActionAnchor(
    params.terminal_id,
    initialText,
  );

  const readNewOutput = (): string => {
    const current = readCurrent();
    return deps.offsetTracker.readSince(
      params.terminal_id,
      current,
      baseOffset,
    ).text;
  };

  // Immediate check in case output arrived right after a prior write/key call.
  const initialDelta = readNewOutput();
  if (regex?.test(initialDelta)) {
    return {
      matched: true,
      text: truncateOutputTail(initialDelta, MAX_TERMINAL_OUTPUT_BYTES),
      timed_out: false,
    };
  }
  if (!regex && params.idle_ms === 0) {
    return {
      matched: true,
      text: truncateOutputTail(initialDelta, MAX_TERMINAL_OUTPUT_BYTES),
      timed_out: false,
    };
  }

  return new Promise<TerminalWaitResult>((resolve) => {
    let settled = false;
    let lastLength = initialDelta.length;
    let lastChangeAt = Date.now();
    let unsubOutput: (() => void) | null = null;
    let timeoutTimer: ReturnType<typeof setTimeout> | null = null;
    let idleTimer: ReturnType<typeof setTimeout> | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;

    const finish = (result: TerminalWaitResult) => {
      if (settled) return;
      settled = true;
      if (timeoutTimer !== null) clearTimeout(timeoutTimer);
      if (idleTimer !== null) clearTimeout(idleTimer);
      if (pollTimer !== null) clearInterval(pollTimer);
      unsubOutput?.();
      resolve({
        ...result,
        text: truncateOutputTail(result.text, MAX_TERMINAL_OUTPUT_BYTES),
      });
    };

    const scheduleIdle = () => {
      if (params.idle_ms === undefined) return;
      if (idleTimer !== null) clearTimeout(idleTimer);
      const remaining = Math.max(0, params.idle_ms - (Date.now() - lastChangeAt));
      idleTimer = setTimeout(() => {
        const latest = readNewOutput();
        if (latest.length !== lastLength) {
          lastLength = latest.length;
          lastChangeAt = Date.now();
          if (regex?.test(latest)) {
            finish({ matched: true, text: latest, timed_out: false });
            return;
          }
          scheduleIdle();
          return;
        }
        finish({
          matched: regex ? regex.test(latest) : true,
          text: latest,
          timed_out: false,
        });
      }, remaining);
    };

    const check = () => {
      const latest = readNewOutput();
      if (regex?.test(latest)) {
        finish({ matched: true, text: latest, timed_out: false });
        return;
      }
      if (latest.length !== lastLength) {
        lastLength = latest.length;
        lastChangeAt = Date.now();
        scheduleIdle();
      }
    };

    unsubOutput = deps.subscribeLeafOutput(params.terminal_id, check);
    pollTimer = setInterval(check, 60);
    scheduleIdle();
    timeoutTimer = setTimeout(() => {
      const latest = readNewOutput();
      const matched = regex ? regex.test(latest) : false;
      finish({ matched, text: latest, timed_out: !matched });
    }, params.timeout_ms);
  });
}
