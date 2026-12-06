import type { AcpTerminalSnapshot } from "./terminal";
import { tailLines } from "./terminal";
import type { AcpToolInput, AcpToolOutput } from "./updates";

export const TERMINAL_CARD_TAIL_LINES = 12;

const TERAX_TERMINAL_TOOL_PATTERN =
  /^(?:acp:)?(?:mcp__)?terax(?:\/|__|:|\.)terminal_[a-z0-9_]+$/i;

export type TerminalCardData = {
  command: string;
  acpTerminalId: string | null;
  leafId: number | null;
  running: boolean;
  exitCode: number | null;
  signal: string | null;
  timedOut: boolean;
  tail: string[];
  fullOutput: string;
  totalLines: number;
  truncated: boolean;
};

export function isTeraxTerminalToolName(
  name: string | null | undefined,
): boolean {
  if (!name) return false;
  return TERAX_TERMINAL_TOOL_PATTERN.test(name.trim());
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function tryParseJsonRecord(text: string): Record<string, unknown> | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) return null;
  try {
    return asRecord(JSON.parse(trimmed));
  } catch {
    return null;
  }
}

const MCP_META_KEYS = new Set([
  "terminal_id",
  "exit_code",
  "timed_out",
  "running",
  "offset",
  "matched",
  "cursor",
]);

function parseMcpMetaValue(raw: string): unknown {
  const trimmed = raw.trim();
  if (trimmed === "null") return null;
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (/^-?\d+$/.test(trimmed)) return Number.parseInt(trimmed, 10);
  return trimmed;
}

/**
 * Parses `terax-mcp`'s `key: value\n\n<body>` formatted output for
 * `terminal_run`, `terminal_read`, and `terminal_wait`.
 */
export function parseMcpHeaderBody(text: string): {
  meta: Record<string, unknown>;
  body: string;
} | null {
  const normalized = text.replace(/\r\n/g, "\n");
  const sepIdx = normalized.indexOf("\n\n");
  const headerPart = sepIdx >= 0 ? normalized.slice(0, sepIdx) : normalized;
  const body = sepIdx >= 0 ? normalized.slice(sepIdx + 2) : "";
  const lines = headerPart.split("\n").filter((l) => l.length > 0);
  if (lines.length === 0) return null;

  const meta: Record<string, unknown> = {};
  let knownCount = 0;
  for (const line of lines) {
    const colon = line.indexOf(":");
    if (colon <= 0) return null;
    const key = line.slice(0, colon).trim();
    if (!/^[a-z_][a-z0-9_]*$/.test(key)) return null;
    if (MCP_META_KEYS.has(key)) knownCount += 1;
    meta[key] = parseMcpMetaValue(line.slice(colon + 1));
  }
  if (knownCount === 0) return null;
  return { meta, body };
}

function asTerminalId(value: unknown): number | null {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) {
    return value;
  }
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const parsed = Number.parseInt(value.trim(), 10);
    if (Number.isSafeInteger(parsed)) return parsed;
  }
  return null;
}

function asNullableInt(value: unknown): number | null {
  if (typeof value === "number" && Number.isSafeInteger(value)) {
    return value;
  }
  return null;
}

function deriveCommandLabel(
  rawInput: Record<string, unknown> | null,
  fallbackTitle: string,
): string {
  if (rawInput) {
    if (typeof rawInput.command === "string" && rawInput.command.trim()) {
      return rawInput.command.trim();
    }
    if (Array.isArray(rawInput.keys)) {
      const keys = rawInput.keys.filter(
        (k): k is string => typeof k === "string" && k.trim().length > 0,
      );
      if (keys.length > 0) return `keys: ${keys.join(" ")}`;
    }
    if (typeof rawInput.text === "string" && rawInput.text.trim()) {
      const oneLine = rawInput.text.trim().replace(/\r?\n/g, "\\n");
      return oneLine.length > 80 ? `${oneLine.slice(0, 79)}...` : oneLine;
    }
    if (typeof rawInput.title === "string" && rawInput.title.trim()) {
      return rawInput.title.trim();
    }
    if (typeof rawInput.host === "string" && rawInput.host.trim()) {
      return `open terminal (${rawInput.host.trim()})`;
    }
    if (typeof rawInput.cwd === "string" && rawInput.cwd.trim()) {
      return `open terminal (${rawInput.cwd.trim()})`;
    }
  }
  return fallbackTitle || "terminal";
}

function countLines(text: string): number {
  if (!text) return 0;
  const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = normalized.split("\n");
  while (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }
  return lines.length;
}

export function extractTerminalCardData(opts: {
  toolName: string;
  state: string;
  title?: string;
  acpIn?: AcpToolInput | null;
  acpOut?: AcpToolOutput | null;
  snapshot?: AcpTerminalSnapshot;
}): TerminalCardData | null {
  const { toolName, state, title, acpIn, acpOut, snapshot } = opts;
  const acpTerminalId =
    acpOut?.terminalIds?.[0] ?? acpIn?.terminalIds?.[0] ?? null;
  const declaredName = acpOut?.name ?? acpIn?.name ?? null;
  const resolvedTitle = acpOut?.title ?? acpIn?.title ?? title ?? "";

  const isTerminalTool =
    acpTerminalId !== null ||
    isTeraxTerminalToolName(declaredName) ||
    isTeraxTerminalToolName(toolName) ||
    isTeraxTerminalToolName(resolvedTitle);

  if (!isTerminalTool) return null;

  const rawInput = asRecord(acpIn?.rawInput);
  const rawOutput = asRecord(acpOut?.rawOutput);
  const contentText = acpOut?.text ?? acpIn?.text ?? "";
  const parsedJson = contentText ? tryParseJsonRecord(contentText) : null;
  const parsedHeader =
    !parsedJson && contentText ? parseMcpHeaderBody(contentText) : null;
  const parsedMeta = parsedJson ?? parsedHeader?.meta ?? null;

  const leafId =
    snapshot?.leafId ??
    asTerminalId(rawOutput?.terminal_id) ??
    asTerminalId(parsedMeta?.terminal_id) ??
    asTerminalId(rawInput?.terminal_id) ??
    null;

  const command =
    snapshot?.command || deriveCommandLabel(rawInput, resolvedTitle);

  const isTerminalErrorOrDenied =
    state === "output-error" || state === "output-denied";

  const running = isTerminalErrorOrDenied
    ? false
    : snapshot
      ? snapshot.status === "running"
      : state === "input-streaming" ||
        state === "input-available" ||
        rawOutput?.running === true ||
        parsedMeta?.running === true;

  const exitCode =
    snapshot?.exitCode ??
    asNullableInt(rawOutput?.exit_code) ??
    asNullableInt(parsedMeta?.exit_code) ??
    null;

  const signal = snapshot?.signal ?? null;
  const timedOut = Boolean(rawOutput?.timed_out ?? parsedMeta?.timed_out);

  const outputFromPayload =
    (typeof rawOutput?.output === "string" ? rawOutput.output : null) ??
    (typeof rawOutput?.text === "string" ? rawOutput.text : null) ??
    (typeof parsedJson?.output === "string" ? parsedJson.output : null) ??
    (typeof parsedJson?.text === "string" ? parsedJson.text : null) ??
    (parsedHeader ? parsedHeader.body : null);

  const fullOutput =
    (snapshot && (snapshot.output.length > 0 || snapshot.status === "running")
      ? snapshot.output
      : null) ??
    outputFromPayload ??
    (parsedJson ? "" : contentText);

  const tail = tailLines(fullOutput, TERMINAL_CARD_TAIL_LINES);
  const totalLines = countLines(fullOutput);

  return {
    command,
    acpTerminalId,
    leafId,
    running,
    exitCode,
    signal,
    timedOut,
    tail,
    fullOutput,
    totalLines,
    truncated: snapshot?.truncated ?? false,
  };
}
