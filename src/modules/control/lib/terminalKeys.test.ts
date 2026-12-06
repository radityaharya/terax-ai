import { describe, expect, it } from "vitest";
import { encodeTerminalKey, encodeTerminalKeys } from "./terminalKeys";

describe("encodeTerminalKey", () => {
  it("encodes standard control and navigation keys", () => {
    expect(encodeTerminalKey("enter")).toBe("\r");
    expect(encodeTerminalKey("return")).toBe("\r");
    expect(encodeTerminalKey("tab")).toBe("\t");
    expect(encodeTerminalKey("shift+tab")).toBe("\x1b[Z");
    expect(encodeTerminalKey("esc")).toBe("\x1b");
    expect(encodeTerminalKey("escape")).toBe("\x1b");
    expect(encodeTerminalKey("backspace")).toBe("\x7f");
    expect(encodeTerminalKey("delete")).toBe("\x1b[3~");
    expect(encodeTerminalKey("up")).toBe("\x1b[A");
    expect(encodeTerminalKey("down")).toBe("\x1b[B");
    expect(encodeTerminalKey("right")).toBe("\x1b[C");
    expect(encodeTerminalKey("left")).toBe("\x1b[D");
    expect(encodeTerminalKey("home")).toBe("\x1b[H");
    expect(encodeTerminalKey("end")).toBe("\x1b[F");
    expect(encodeTerminalKey("pgup")).toBe("\x1b[5~");
    expect(encodeTerminalKey("pageup")).toBe("\x1b[5~");
    expect(encodeTerminalKey("pgdn")).toBe("\x1b[6~");
    expect(encodeTerminalKey("pagedown")).toBe("\x1b[6~");
  });

  it("encodes ctrl and alt combinations case-insensitively", () => {
    expect(encodeTerminalKey("ctrl+a")).toBe("\x01");
    expect(encodeTerminalKey("ctrl+c")).toBe("\x03");
    expect(encodeTerminalKey("CTRL+D")).toBe("\x04");
    expect(encodeTerminalKey("control+z")).toBe("\x1a");
    expect(encodeTerminalKey("ctrl+backspace")).toBe("\x17");
    expect(encodeTerminalKey("alt+b")).toBe("\x1bb");
    expect(encodeTerminalKey("Alt+F")).toBe("\x1bf");
    expect(encodeTerminalKey("alt+left")).toBe("\x1bb");
    expect(encodeTerminalKey("alt+right")).toBe("\x1bf");
    expect(encodeTerminalKey("alt+backspace")).toBe("\x17");
    expect(encodeTerminalKey("ctrl+up")).toBe("\x1b[1;5A");
    expect(encodeTerminalKey("shift+down")).toBe("\x1b[1;2B");
  });

  it("encodes single printable characters and rejects unsupported tokens", () => {
    expect(encodeTerminalKey("y")).toBe("y");
    expect(encodeTerminalKey("+")).toBe("+");
    expect(encodeTerminalKey("")).toBeNull();
    expect(encodeTerminalKey("   ")).toBeNull();
    expect(encodeTerminalKey("super+x")).toBeNull();
    expect(encodeTerminalKey("boguskey")).toBeNull();
  });
});

describe("encodeTerminalKeys", () => {
  it("concatenates a sequence of keystrokes", () => {
    expect(encodeTerminalKeys(["ctrl+c", "up", "enter"])).toBe("\x03\x1b[A\r");
  });

  it("rejects empty arrays and unsupported entries", () => {
    expect(() => encodeTerminalKeys([])).toThrow(/at least one key/);
    expect(() => encodeTerminalKeys(["enter", "nope"])).toThrow(
      /unsupported terminal key/,
    );
  });
});
