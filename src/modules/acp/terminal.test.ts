import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type AcpTerminalControlBridge,
  buildMarkerCommand,
  buildTerminalCommandLine,
  type ControlTerminalRunResult,
  createAcpTerminalManager,
  formatTerminalTabTitle,
  parseMarkerOutput,
  registerAcpTerminalBridge,
  shellStyleForWorkspace,
  tailLines,
  truncateOutputFromStart,
  useAcpTerminalStore,
} from "./terminal";

beforeEach(() => {
  useAcpTerminalStore.getState().clear();
  registerAcpTerminalBridge(null);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("ACP terminal pure helpers", () => {
  it("picks shell style by workspace kind and host platform", () => {
    expect(shellStyleForWorkspace({ kind: "ssh", hostId: "h1" }, "Win32")).toBe(
      "posix",
    );
    expect(
      shellStyleForWorkspace({ kind: "wsl", distro: "Ubuntu" }, "Win32"),
    ).toBe("posix");
    expect(shellStyleForWorkspace({ kind: "local" }, "Win32")).toBe(
      "powershell",
    );
    expect(shellStyleForWorkspace({ kind: "local" }, "MacIntel")).toBe("posix");
  });

  it("builds safe POSIX and PowerShell command lines and rejects hostile inputs", () => {
    expect(
      buildTerminalCommandLine({
        command: "pytest",
        args: ["-k", "it's ok"],
        env: [{ name: "CI", value: "1" }],
        cwd: "/srv/my app",
        shellStyle: "posix",
      }),
    ).toBe("cd '/srv/my app' && env CI=1 pytest -k 'it'\\''s ok'");

    expect(
      buildTerminalCommandLine({
        command: "npm test",
        env: [{ name: "NODE_ENV", value: "test" }],
        shellStyle: "posix",
      }),
    ).toBe("(export NODE_ENV=test; npm test)");

    expect(
      buildTerminalCommandLine({
        command: "cargo",
        args: ["test", "a'b"],
        env: [{ name: "RUST_LOG", value: "info" }],
        cwd: "C:\\Users\\me\\repo",
        shellStyle: "powershell",
      }),
    ).toBe(
      "Set-Location -LiteralPath 'C:\\Users\\me\\repo'; $env:RUST_LOG='info'; & 'cargo' 'test' 'a''b'",
    );

    expect(() =>
      buildTerminalCommandLine({
        command: "echo",
        env: [{ name: "BAD;NAME", value: "1" }],
        shellStyle: "posix",
      }),
    ).toThrow(/Invalid environment variable/);

    expect(() =>
      buildTerminalCommandLine({
        command: "echo",
        args: ["bad\0arg"],
        shellStyle: "posix",
      }),
    ).toThrow(/NUL/);
  });

  it("truncates output from the start on UTF-8 and surrogate-pair boundaries", () => {
    expect(truncateOutputFromStart("hello", null)).toEqual({
      output: "hello",
      truncated: false,
    });
    expect(truncateOutputFromStart("hello", 0)).toEqual({
      output: "",
      truncated: true,
    });
    expect(truncateOutputFromStart("abcdef", 3)).toEqual({
      output: "def",
      truncated: true,
    });

    // Multi-byte CJK (3 bytes each): limit 5 bytes retains 1 char (3 bytes), never splits.
    const cjk = truncateOutputFromStart("日本語", 5);
    expect(cjk).toEqual({ output: "語", truncated: true });

    // 4-byte astral code point (surrogate pair in UTF-16): limit 5 bytes fits "😀x" (5 bytes), limit 4 fits "x".
    const astral = `ab\u{1F600}x`;
    expect(truncateOutputFromStart(astral, 5)).toEqual({
      output: "\u{1F600}x",
      truncated: true,
    });
    expect(truncateOutputFromStart(astral, 4)).toEqual({
      output: "x",
      truncated: true,
    });
  });

  it("builds and parses fallback exit markers and tails lines", () => {
    const wrapped = buildMarkerCommand("echo hi", "tok1", "posix");
    expect(wrapped).toContain("__TERAX_ACP_DONE_tok1__");
    expect(
      parseMarkerOutput("hello\nworld\n__TERAX_ACP_DONE_tok1__:0\n", "tok1"),
    ).toEqual({
      output: "hello\nworld",
      exitCode: 0,
    });
    expect(parseMarkerOutput("still running...", "tok1")).toBeNull();

    const lines = Array.from({ length: 20 }, (_, i) => `line-${i + 1}`).join(
      "\n",
    );
    expect(tailLines(`${lines}\n\n`, 12)).toEqual(
      Array.from({ length: 12 }, (_, i) => `line-${i + 9}`),
    );
    expect(formatTerminalTabTitle("pnpm", ["test", "acp"])).toBe(
      "acp: pnpm test acp",
    );
  });
});

describe("createAcpTerminalManager", () => {
  it("runs terminal/create, output, wait_for_exit, kill, and release through terminalRun bridge", async () => {
    let resolveRun!: (value: ControlTerminalRunResult) => void;
    const runPromise = new Promise<ControlTerminalRunResult>((resolve) => {
      resolveRun = resolve;
    });

    const bridge: AcpTerminalControlBridge = {
      terminalOpen: vi.fn(async () => ({ terminal_id: 77 })),
      terminalRead: vi
        .fn()
        .mockResolvedValueOnce({
          text: "",
          offset: 10,
          running: false,
          exit_code: null,
        })
        .mockResolvedValue({
          text: "step 1\nstep 2\n",
          offset: 24,
          running: true,
          exit_code: null,
        }),
      terminalWrite: vi.fn(async () => ({ written: 0 })),
      terminalKey: vi.fn(async () => ({})),
      terminalRun: vi.fn(() => runPromise),
    };

    const manager = createAcpTerminalManager({
      chatSessionId: "chat-1",
      workspace: { kind: "ssh", hostId: "prod-1" },
      defaultCwd: "/srv/app",
      bridge,
      pollIntervalMs: 10_000,
    });

    const created = await manager.createTerminal({
      sessionId: "acp-s1",
      command: "pnpm",
      args: ["test"],
      outputByteLimit: 16,
    });
    expect(created.terminalId).toContain("77");
    expect(bridge.terminalOpen).toHaveBeenCalledWith({
      host: "prod-1",
      cwd: "/srv/app",
      title: "acp: pnpm test",
    });
    expect(bridge.terminalRun).toHaveBeenCalledWith(
      expect.objectContaining({
        terminal_id: 77,
        command: "pnpm test",
        cwd: "/srv/app",
      }),
    );

    // Live output while running
    const mid = await manager.terminalOutput({
      sessionId: "acp-s1",
      terminalId: created.terminalId,
    });
    expect(mid).toEqual({
      output: "step 1\nstep 2\n",
      truncated: false,
      exitStatus: null,
    });
    expect(
      useAcpTerminalStore.getState().terminals[created.terminalId],
    ).toMatchObject({
      leafId: 77,
      status: "running",
      command: "pnpm test",
    });

    // Kill sends ctrl+c without releasing the terminal handle
    await manager.killTerminal({
      sessionId: "acp-s1",
      terminalId: created.terminalId,
    });
    expect(bridge.terminalKey).toHaveBeenCalledWith({
      terminal_id: 77,
      keys: ["ctrl+c"],
    });

    const waitPromise = manager.waitForTerminalExit({
      sessionId: "acp-s1",
      terminalId: created.terminalId,
    });

    resolveRun({
      terminal_id: 77,
      output: "0123456789abcdefghij",
      exit_code: 130,
      timed_out: false,
    });

    const exitRes = await waitPromise;
    expect(exitRes).toEqual({ exitCode: 130, signal: "SIGINT" });

    // Final output obeys outputByteLimit (last 16 bytes)
    const after = await manager.terminalOutput({
      sessionId: "acp-s1",
      terminalId: created.terminalId,
    });
    expect(after).toEqual({
      output: "456789abcdefghij",
      truncated: true,
      exitStatus: { exitCode: 130, signal: "SIGINT" },
    });

    // Release invalidates the terminal id
    await manager.releaseTerminal({
      sessionId: "acp-s1",
      terminalId: created.terminalId,
    });
    await expect(
      manager.terminalOutput({
        sessionId: "acp-s1",
        terminalId: created.terminalId,
      }),
    ).rejects.toThrow(/Unknown or released terminal/);
  });

  it("falls back to terminalWrite + marker polling when terminalRun is absent", async () => {
    vi.useFakeTimers();
    let writtenCmd = "";
    let readCall = 0;

    const bridge: AcpTerminalControlBridge = {
      terminalOpen: vi.fn(async () => ({ terminal_id: 5 })),
      terminalWrite: vi.fn(async ({ text }) => {
        writtenCmd = text;
        return { written: text.length };
      }),
      terminalRead: vi.fn(async () => {
        readCall += 1;
        if (readCall === 1) {
          return { text: "", offset: 0, running: false, exit_code: null };
        }
        const tokenMatch = writtenCmd.match(/__TERAX_ACP_DONE_([^_]+_[^_]+)__/);
        const token = tokenMatch?.[1] ?? "";
        return {
          text: `done output\n__TERAX_ACP_DONE_${token}__:0\n`,
          offset: 40,
          running: false,
          exit_code: 0,
        };
      }),
      terminalKey: vi.fn(async () => ({})),
    };

    const manager = createAcpTerminalManager({
      chatSessionId: "chat-2",
      workspace: { kind: "local" },
      defaultCwd: "/repo",
      platform: "Linux",
      bridge,
      pollIntervalMs: 50,
    });

    const { terminalId } = await manager.createTerminal({
      sessionId: "acp-s2",
      command: "echo done",
    });
    expect(bridge.terminalWrite).toHaveBeenCalledTimes(1);

    const waitPromise = manager.waitForTerminalExit({
      sessionId: "acp-s2",
      terminalId,
    });
    await vi.advanceTimersByTimeAsync(60);

    expect(await waitPromise).toEqual({ exitCode: 0, signal: null });
    const out = await manager.terminalOutput({
      sessionId: "acp-s2",
      terminalId,
    });
    expect(out.output).toBe("done output");
    await manager.releaseAll();
  });
});
