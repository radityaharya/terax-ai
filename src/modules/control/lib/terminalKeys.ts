import {
  terminalDeleteSequence,
  terminalWordNavigationSequence,
} from "@/modules/terminal/lib/keymap";
import { ControlRequestError } from "./errors";

const NAMED_KEYS: Record<string, string> = {
  enter: "\r",
  return: "\r",
  cr: "\r",
  tab: "\t",
  backtab: "\x1b[Z",
  esc: "\x1b",
  escape: "\x1b",
  backspace: "\x7f",
  bs: "\x7f",
  delete: "\x1b[3~",
  del: "\x1b[3~",
  space: " ",
  up: "\x1b[A",
  arrowup: "\x1b[A",
  down: "\x1b[B",
  arrowdown: "\x1b[B",
  right: "\x1b[C",
  arrowright: "\x1b[C",
  left: "\x1b[D",
  arrowleft: "\x1b[D",
  home: "\x1b[H",
  end: "\x1b[F",
  pgup: "\x1b[5~",
  pageup: "\x1b[5~",
  pgdn: "\x1b[6~",
  pagedown: "\x1b[6~",
  insert: "\x1b[2~",
  ins: "\x1b[2~",
  f1: "\x1bOP",
  f2: "\x1bOQ",
  f3: "\x1bOR",
  f4: "\x1bOS",
  f5: "\x1b[15~",
  f6: "\x1b[17~",
  f7: "\x1b[18~",
  f8: "\x1b[19~",
  f9: "\x1b[20~",
  f10: "\x1b[21~",
  f11: "\x1b[23~",
  f12: "\x1b[24~",
};

const ARROW_FINAL: Record<string, string> = {
  up: "A",
  arrowup: "A",
  down: "B",
  arrowdown: "B",
  right: "C",
  arrowright: "C",
  left: "D",
  arrowleft: "D",
  home: "H",
  end: "F",
};

const CTRL_PUNCTUATION: Record<string, string> = {
  "@": "\x00",
  space: "\x00",
  "[": "\x1b",
  "\\": "\x1c",
  "]": "\x1d",
  "^": "\x1e",
  _: "\x1f",
  "?": "\x7f",
};

function normalizeArrowKey(key: string): "ArrowLeft" | "ArrowRight" | null {
  if (key === "left" || key === "arrowleft") return "ArrowLeft";
  if (key === "right" || key === "arrowright") return "ArrowRight";
  return null;
}

export function encodeTerminalKey(spec: string): string | null {
  const trimmed = spec.trim();
  if (trimmed.length === 0) return null;

  // Literal "+" is a valid single-key spec, so handle single printable chars
  // before splitting on "+".
  if (trimmed.length === 1) {
    const code = trimmed.charCodeAt(0);
    if (code >= 0x20 && code <= 0x7e) return trimmed;
    return null;
  }

  const rawParts = trimmed.split("+");
  // Handle trailing "+" as the literal key (e.g. "alt++").
  const parts: string[] = [];
  for (let i = 0; i < rawParts.length; i++) {
    const part = rawParts[i];
    if (part === "" && i === rawParts.length - 1 && i > 0) {
      parts.push("+");
    } else if (part === "") {
      return null;
    } else {
      parts.push(part);
    }
  }

  const keyRaw = parts[parts.length - 1];
  const key = keyRaw.toLowerCase();
  let ctrl = false;
  let alt = false;
  let shift = false;

  for (let i = 0; i < parts.length - 1; i++) {
    const mod = parts[i].toLowerCase();
    if (mod === "ctrl" || mod === "control") ctrl = true;
    else if (mod === "alt" || mod === "meta" || mod === "option" || mod === "opt")
      alt = true;
    else if (mod === "shift") shift = true;
    else return null;
  }

  if (!ctrl && !alt && !shift) {
    return NAMED_KEYS[key] ?? null;
  }

  if (shift && !ctrl && !alt && key === "tab") {
    return "\x1b[Z";
  }

  if (alt && !ctrl && !shift) {
    const arrow = normalizeArrowKey(key);
    if (arrow) {
      return terminalWordNavigationSequence({
        altKey: true,
        ctrlKey: false,
        metaKey: false,
        key: arrow,
        code: arrow,
      });
    }
    if (key === "backspace" || key === "bs") {
      return terminalDeleteSequence(
        {
          altKey: true,
          ctrlKey: false,
          metaKey: false,
          key: "Backspace",
          code: "Backspace",
        },
        { isMac: true },
      );
    }
    if (keyRaw.length === 1) {
      const code = keyRaw.charCodeAt(0);
      if (code >= 0x20 && code <= 0x7e) {
        return `\x1b${keyRaw.toLowerCase()}`;
      }
    }
    const named = NAMED_KEYS[key];
    if (named && !named.startsWith("\x1b")) {
      return `\x1b${named}`;
    }
  }

  if (alt && shift && !ctrl && keyRaw.length === 1) {
    const code = keyRaw.charCodeAt(0);
    if (code >= 0x20 && code <= 0x7e) {
      return `\x1b${keyRaw.toUpperCase()}`;
    }
  }

  if (ctrl && !alt && !shift) {
    if (key === "backspace" || key === "bs") {
      return terminalDeleteSequence(
        {
          altKey: false,
          ctrlKey: true,
          metaKey: false,
          key: "Backspace",
          code: "Backspace",
        },
        { isMac: false },
      );
    }
    if (key.length === 1 && key >= "a" && key <= "z") {
      return String.fromCharCode(key.charCodeAt(0) - 96);
    }
    if (key in CTRL_PUNCTUATION) {
      return CTRL_PUNCTUATION[key];
    }
  }

  if (ctrl && alt && !shift && key.length === 1 && key >= "a" && key <= "z") {
    return `\x1b${String.fromCharCode(key.charCodeAt(0) - 96)}`;
  }

  const arrowFinal = ARROW_FINAL[key];
  if (arrowFinal) {
    const param = 1 + (shift ? 1 : 0) + (alt ? 2 : 0) + (ctrl ? 4 : 0);
    if (param > 1) return `\x1b[1;${param}${arrowFinal}`;
  }

  return null;
}

export function encodeTerminalKeys(keys: readonly string[]): string {
  if (keys.length === 0) {
    throw new ControlRequestError(
      "invalid_params",
      "keys must contain at least one key",
    );
  }
  let encoded = "";
  for (const key of keys) {
    const sequence = encodeTerminalKey(key);
    if (sequence === null) {
      throw new ControlRequestError(
        "invalid_params",
        `unsupported terminal key '${key}'`,
      );
    }
    encoded += sequence;
  }
  return encoded;
}
