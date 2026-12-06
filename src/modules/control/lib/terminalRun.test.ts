import type { GhosttyTerminalEvent } from "@terax/ghostty-core/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createEndMarker,
  extractCommandOutput,
  parseMarkerOutput,
  runCommandInTerminal,
  wrapCommandWithMarker,
} from "./terminalRun";

describe("marker fallback helpers", () => {
  it("generates deterministic hex markers from provided bytes", () => {
    const marker = createEndMarker(new Uint8Array([0xde, 0xad, 0xbe, 0xef]));
    expect(marker).toBe("__TERAX_END_deadbeef__");
  });

  it("wraps commands for posix and cmd shells", () => {
    expect(wrapCommandWithMarker("echo hi", "__M__", "posix")).toBe(
      "echo hi; printf '\\n%s:%s\\n' '__M__' \"$?\"",
    );
    expect(wrapCommandWithMarker("echo hi", "__M__", "cmd")).toBe(
      "echo hi & echo __M__:%ERRORLEVEL%",
    );
  });

  it("ignores echoed marker syntax and captures actual exit code + output", () => {
    const wrapped = wrapCommandWithMarker("echo hi", "__M__", "posix");
    const stillRunning = `$ ${wrapped}\nhi\n`;
    expect(parseMarkerOutput(stillRunning, "__M__", wrapped)).toEqual({
      done: false,
      exitCode: null,
      output: "hi",
    });

    const finished = `$ ${wrapped}\nhi\n__M__:42\n$ `;
    expect(parseMarkerOutput(finished, "__M__", wrapped)).toEqual({
      done: true,
      exitCode: 42,
      output: "hi",
    });
  });

  it("strips echoed command prefix cleanly", () => {
    expect(extractCommandOutput("$ ls -la\nfile1\nfile2\n", "ls -la")).toBe(
      "file1\nfile2",
    );
  });
});

describe("runCommandInTerminal", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("completes via simulated OSC 133 block events with markers and exit code", async () => {
    const eventListeners = new Set<(event: GhosttyTerminalEvent) => void>();
    const submitted: string[] = [];

    const runPromise = runCommandInTerminal(
      {
        readScrollback: () => "$ ",
        readTextRange: (startLine, endLine) =>
          startLine === 5 && endLine === 6 ? "alpha\nbeta\n" : null,
        semanticMarkerPosition: (marker) =>
          marker === 101
            ? { line: 5, col: 0 }
            : marker === 102
              ? { line: 7, col: 0 }
              : null,
        bufferCursorLine: () => 5,
        isShellIntegrated: () => true,
        submit: (text) => {
          submitted.push(text);
          return true;
        },
        subscribeEvents: (listener) => {
          eventListeners.add(listener);
          return () => eventListeners.delete(listener);
        },
        subscribeOutput: () => () => {},
        shellFlavor: "posix",
      },
      "printf 'alpha\\nbeta\\n'",
      5_000,
    );

    expect(submitted).toEqual(["printf 'alpha\\nbeta\\n'"]);
    for (const listener of eventListeners) {
      listener({ type: "end-of-input", marker: 101 });
      listener({ type: "end-of-command", marker: 102, exitCode: 0 });
    }

    await expect(runPromise).resolves.toEqual({
      output: "alpha\nbeta",
      exit_code: 0,
      timed_out: false,
    });
    expect(eventListeners.size).toBe(0);
  });

  it("captures non-zero exit code via OSC 133 even without native block markers", async () => {
    const eventListeners = new Set<(event: GhosttyTerminalEvent) => void>();
    let buffer = "$ ";

    const runPromise = runCommandInTerminal(
      {
        readScrollback: () => buffer,
        isShellIntegrated: () => true,
        submit: () => true,
        subscribeEvents: (listener) => {
          eventListeners.add(listener);
          return () => eventListeners.delete(listener);
        },
        subscribeOutput: () => () => {},
        shellFlavor: "posix",
      },
      "false",
      5_000,
    );

    buffer = "$ false\nerror: failed\n";
    for (const listener of eventListeners) {
      listener({ type: "end-of-input" });
      listener({ type: "end-of-command", exitCode: 1 });
    }

    await expect(runPromise).resolves.toEqual({
      output: "error: failed",
      exit_code: 1,
      timed_out: false,
    });
  });

  it("falls back to marker echo when shell integration is inactive", async () => {
    const outputListeners = new Set<() => void>();
    let buffer = "$ ";
    let sent = "";

    const runPromise = runCommandInTerminal(
      {
        readScrollback: () => buffer,
        isShellIntegrated: () => false,
        submit: (text) => {
          sent = text;
          return true;
        },
        subscribeEvents: () => () => {},
        subscribeOutput: (listener) => {
          outputListeners.add(listener);
          return () => outputListeners.delete(listener);
        },
        shellFlavor: "posix",
        createMarker: () => "__TERAX_END_01020304__",
      },
      "echo ok",
      5_000,
    );

    expect(sent).toContain("__TERAX_END_01020304__");
    buffer = `$ ${sent}\nok\n__TERAX_END_01020304__:0\n$ `;
    for (const listener of outputListeners) listener();

    await expect(runPromise).resolves.toEqual({
      output: "ok",
      exit_code: 0,
      timed_out: false,
    });
    expect(outputListeners.size).toBe(0);
  });

  it("times out cleanly and returns partial output", async () => {
    vi.useFakeTimers();
    let buffer = "$ ";

    const runPromise = runCommandInTerminal(
      {
        readScrollback: () => buffer,
        isShellIntegrated: () => true,
        submit: () => true,
        subscribeEvents: () => () => {},
        subscribeOutput: () => () => {},
        shellFlavor: "posix",
      },
      "sleep 999",
      1_000,
    );

    buffer = "$ sleep 999\nstill working...\n";
    await vi.advanceTimersByTimeAsync(1_000);

    await expect(runPromise).resolves.toEqual({
      output: "still working...",
      exit_code: null,
      timed_out: true,
    });
  });
});
