import type { GhosttyTerminalEvent } from "@terax/ghostty-core/protocol";
import {
  findBufferDelta,
  MAX_TERMINAL_OUTPUT_BYTES,
  truncateOutputTail,
} from "./terminalRead";

export type ShellMarkerFlavor = "posix" | "cmd";

export function createEndMarker(randomBytes?: Uint8Array): string {
  let bytes: Uint8Array;
  if (randomBytes) {
    bytes = randomBytes;
  } else {
    const generated = new Uint8Array(8);
    if (typeof crypto !== "undefined" && crypto.getRandomValues) {
      crypto.getRandomValues(generated);
    } else {
      for (let i = 0; i < generated.length; i++) {
        generated[i] = Math.floor(Math.random() * 256);
      }
    }
    bytes = generated;
  }
  let hex = "";
  for (const byte of bytes) {
    hex += byte.toString(16).padStart(2, "0");
  }
  return `__TERAX_END_${hex}__`;
}

export function wrapCommandWithMarker(
  command: string,
  marker: string,
  flavor: ShellMarkerFlavor,
): string {
  const trimmed = command.trimEnd();
  if (flavor === "cmd") {
    return `${trimmed} & echo ${marker}:%ERRORLEVEL%`;
  }
  // Keep multiline commands intact by separating with a newline when needed.
  const sep = trimmed.includes("\n") || trimmed.endsWith(";") ? "\n" : "; ";
  return `${trimmed}${sep}printf '\\n%s:%s\\n' '${marker}' "$?"`;
}

export function parseMarkerOutput(
  newOutput: string,
  marker: string,
  wrappedCommand: string,
): { done: boolean; exitCode: number | null; output: string } {
  const escaped = marker.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`^${escaped}:(-?\\d+)\\s*$`, "m");
  const match = pattern.exec(newOutput);
  if (!match) {
    return {
      done: false,
      exitCode: null,
      output: extractCommandOutput(newOutput, wrappedCommand),
    };
  }
  const exitCode = Number.parseInt(match[1], 10);
  const beforeMarker = newOutput.slice(0, match.index);
  return {
    done: true,
    exitCode: Number.isNaN(exitCode) ? null : exitCode,
    output: extractCommandOutput(beforeMarker, wrappedCommand),
  };
}

/**
 * Strips the shell's echoed input line from raw captured output when present.
 */
export function extractCommandOutput(
  rawOutput: string,
  command: string,
): string {
  const normalized = rawOutput.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = normalized.split("\n");
  const firstCommandLine = command.split(/\r?\n/)[0]?.trim() ?? "";

  if (
    lines.length > 0 &&
    firstCommandLine.length > 0 &&
    lines[0].trimEnd().endsWith(firstCommandLine)
  ) {
    lines.shift();
  }

  return lines.join("\n").replace(/^\n+/, "").trimEnd();
}

export type TerminalRunDeps = {
  readScrollback: () => string;
  readTextRange?: (
    startLine: number,
    endLine: number,
    startCol?: number,
    endCol?: number,
  ) => string | null;
  semanticMarkerPosition?: (marker: number) => { line: number; col: number } | null;
  bufferCursorLine?: () => number | null;
  isShellIntegrated: () => boolean;
  submit: (text: string) => boolean;
  subscribeEvents: (listener: (event: GhosttyTerminalEvent) => void) => () => void;
  subscribeOutput: (listener: () => void) => () => void;
  shellFlavor: ShellMarkerFlavor;
  createMarker?: () => string;
  maxOutputBytes?: number;
};

export type TerminalRunOutcome = {
  output: string;
  exit_code: number | null;
  timed_out: boolean;
};

export function runCommandInTerminal(
  deps: TerminalRunDeps,
  command: string,
  timeoutMs: number,
): Promise<TerminalRunOutcome> {
  const maxBytes = deps.maxOutputBytes ?? MAX_TERMINAL_OUTPUT_BYTES;
  if (deps.isShellIntegrated()) {
    return runWithOsc133(deps, command, timeoutMs, maxBytes);
  }
  return runWithMarkerFallback(deps, command, timeoutMs, maxBytes);
}

function captureRangeOutput(
  deps: TerminalRunDeps,
  startPos: { line: number; col: number } | null,
  endPos: { line: number; col: number } | null,
): string | null {
  if (!deps.readTextRange || !startPos || !endPos) return null;
  if (endPos.line < startPos.line) return null;
  const empty = endPos.line === startPos.line && endPos.col <= startPos.col;
  if (empty) return "";
  const adjustedEndLine =
    endPos.col === 0 && endPos.line > startPos.line
      ? endPos.line - 1
      : endPos.line;
  const adjustedEndCol = endPos.col === 0 ? undefined : endPos.col - 1;
  const text = deps.readTextRange(
    startPos.line,
    adjustedEndLine,
    startPos.col,
    adjustedEndCol,
  );
  return text === null ? null : text.trimEnd();
}

function runWithOsc133(
  deps: TerminalRunDeps,
  command: string,
  timeoutMs: number,
  maxBytes: number,
): Promise<TerminalRunOutcome> {
  const beforeBuffer = deps.readScrollback();
  let startMarker: number | null = null;
  let startLine: number | null = null;

  return new Promise<TerminalRunOutcome>((resolve) => {
    let settled = false;
    let unsubEvents: (() => void) | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const finish = (outcome: TerminalRunOutcome) => {
      if (settled) return;
      settled = true;
      if (timer !== null) clearTimeout(timer);
      unsubEvents?.();
      resolve({
        ...outcome,
        output: truncateOutputTail(outcome.output, maxBytes),
      });
    };

    const readCurrentDelta = (): string => {
      const current = deps.readScrollback();
      return extractCommandOutput(findBufferDelta(beforeBuffer, current), command);
    };

    unsubEvents = deps.subscribeEvents((event) => {
      if (event.type === "end-of-input") {
        startMarker = event.marker ?? null;
        startLine = deps.bufferCursorLine?.() ?? null;
      } else if (event.type === "end-of-command") {
        let output: string | null = null;
        if (startMarker !== null && event.marker != null && deps.semanticMarkerPosition) {
          output = captureRangeOutput(
            deps,
            deps.semanticMarkerPosition(startMarker),
            deps.semanticMarkerPosition(event.marker),
          );
        }
        if (output === null && startLine !== null && deps.bufferCursorLine) {
          const endLine = deps.bufferCursorLine();
          if (endLine !== null && endLine >= startLine && deps.readTextRange) {
            const raw = deps.readTextRange(startLine, endLine);
            if (raw !== null) output = raw.trimEnd();
          }
        }
        if (output === null) {
          output = readCurrentDelta();
        }
        finish({
          output,
          exit_code: event.exitCode,
          timed_out: false,
        });
      }
    });

    if (!deps.submit(command)) {
      finish({ output: "", exit_code: null, timed_out: false });
      return;
    }

    timer = setTimeout(() => {
      let output: string | null = null;
      if (startLine !== null && deps.bufferCursorLine && deps.readTextRange) {
        const endLine = deps.bufferCursorLine();
        if (endLine !== null && endLine >= startLine) {
          const raw = deps.readTextRange(startLine, endLine);
          if (raw !== null) output = raw.trimEnd();
        }
      }
      finish({
        output: output ?? readCurrentDelta(),
        exit_code: null,
        timed_out: true,
      });
    }, timeoutMs);
  });
}

function runWithMarkerFallback(
  deps: TerminalRunDeps,
  command: string,
  timeoutMs: number,
  maxBytes: number,
): Promise<TerminalRunOutcome> {
  const beforeBuffer = deps.readScrollback();
  const marker = (deps.createMarker ?? createEndMarker)();
  const wrapped = wrapCommandWithMarker(command, marker, deps.shellFlavor);

  return new Promise<TerminalRunOutcome>((resolve) => {
    let settled = false;
    let unsubOutput: (() => void) | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;

    const finish = (outcome: TerminalRunOutcome) => {
      if (settled) return;
      settled = true;
      if (timer !== null) clearTimeout(timer);
      if (pollTimer !== null) clearInterval(pollTimer);
      unsubOutput?.();
      resolve({
        ...outcome,
        output: truncateOutputTail(outcome.output, maxBytes),
      });
    };

    const check = () => {
      const current = deps.readScrollback();
      const delta = findBufferDelta(beforeBuffer, current);
      const parsed = parseMarkerOutput(delta, marker, wrapped);
      if (parsed.done) {
        finish({
          output: parsed.output,
          exit_code: parsed.exitCode,
          timed_out: false,
        });
      }
    };

    unsubOutput = deps.subscribeOutput(check);
    pollTimer = setInterval(check, 50);

    if (!deps.submit(wrapped)) {
      finish({ output: "", exit_code: null, timed_out: false });
      return;
    }

    timer = setTimeout(() => {
      const current = deps.readScrollback();
      const delta = findBufferDelta(beforeBuffer, current);
      const parsed = parseMarkerOutput(delta, marker, wrapped);
      finish({
        output: parsed.output,
        exit_code: parsed.done ? parsed.exitCode : null,
        timed_out: !parsed.done,
      });
    }, timeoutMs);
  });
}
