import type { GhosttyTerminalEvent } from "@terax/ghostty-core/protocol";
import type { Tab, TerminalTab } from "@/modules/tabs/lib/useTabs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ControlRequestError } from "./errors";
import {
  handleTerminalKey,
  handleTerminalList,
  handleTerminalOpen,
  handleTerminalRead,
  handleTerminalRun,
  handleTerminalWait,
  handleTerminalWrite,
  type TerminalBridgeDeps,
} from "./terminalHandlers";
import { TerminalOffsetTracker } from "./terminalRead";

function makeTerminalTab(overrides: Partial<TerminalTab> = {}): TerminalTab {
  const leafId = overrides.activeLeafId ?? 2;
  return {
    id: 1,
    kind: "terminal",
    spaceId: "default",
    title: "shell",
    cwd: "/workspace",
    paneTree: { kind: "leaf", id: leafId, cwd: "/workspace" },
    activeLeafId: leafId,
    ...overrides,
  };
}

function createDeps(overrides: Partial<TerminalBridgeDeps> = {}): TerminalBridgeDeps {
  return {
    getTabs: () => [makeTerminalTab()],
    getActiveTabId: () => 1,
    resolveHostAlias: () => null,
    leafCwd: () => null,
    readLeafBuffer: () => ({
      text: "$ echo hi\nhi\n$ ",
      screen: "$ echo hi\nhi\n$ ",
      cursor: { row: 2, col: 2 },
      rows: 24,
      cols: 80,
      historyLines: 0,
      cursorLine: 2,
      running: false,
      exitCode: 0,
      shellIntegrated: true,
    }),
    readLeafTextRange: () => null,
    leafSemanticMarkerPosition: () => null,
    leafBufferCursorLine: () => 2,
    leafCommandStatus: () => ({
      running: false,
      exitCode: 0,
      shellIntegrated: true,
    }),
    leafHasForegroundProcess: async () => false,
    ptyIdForLeaf: () => 10,
    writeToSession: vi.fn(() => true),
    submitToLeaf: vi.fn(() => true),
    whenSessionReady: vi.fn(async () => {}),
    subscribeLeafEvents: () => () => {},
    subscribeLeafOutput: () => () => {},
    markAgentActivity: vi.fn(),
    openTerminal: vi.fn(async () => ({ terminalId: 99 })),
    isWindowsLocal: false,
    offsetTracker: new TerminalOffsetTracker(),
    ...overrides,
  };
}

describe("handleTerminalList", () => {
  it("lists all live terminals across spaces and splits with exact contract fields", async () => {
    const tabs: Tab[] = [
      makeTerminalTab({
        id: 1,
        spaceId: "space-a",
        title: "main",
        paneTree: {
          kind: "split",
          id: 100,
          dir: "row",
          children: [
            { kind: "leaf", id: 2, cwd: "/repo" },
            { kind: "leaf", id: 3, cwd: "/repo/sub" },
          ],
        },
        activeLeafId: 2,
      }),
      makeTerminalTab({
        id: 4,
        spaceId: "space-b",
        title: "prod-shell",
        customTitle: "deploy",
        cwd: "/srv/app",
        env: { kind: "ssh", hostId: "host-1" },
        paneTree: { kind: "leaf", id: 5, cwd: "/srv/app" },
        activeLeafId: 5,
      }),
      makeTerminalTab({
        id: 6,
        spaceId: "space-b",
        title: "wsl",
        cwd: "/home/dev",
        env: { kind: "wsl", distro: "Ubuntu" },
        paneTree: { kind: "leaf", id: 7, cwd: "/home/dev" },
        activeLeafId: 7,
        private: true,
      }),
      makeTerminalTab({
        id: 8,
        spaceId: "space-c",
        title: "cold-restored",
        cold: true,
        paneTree: { kind: "leaf", id: 9 },
        activeLeafId: 9,
      }),
      {
        id: 10,
        kind: "editor",
        spaceId: "space-a",
        title: "README.md",
        path: "/repo/README.md",
        dirty: false,
        preview: false,
      },
    ];

    const deps = createDeps({
      getTabs: () => tabs,
      getActiveTabId: () => 1,
      resolveHostAlias: (id) => (id === "host-1" ? "prod-eu" : null),
      leafCwd: (leafId) => (leafId === 2 ? "/repo/live" : null),
      leafCommandStatus: (leafId) => ({
        running: leafId === 5,
        exitCode: 0,
        shellIntegrated: true,
      }),
    });

    const result = await handleTerminalList(deps);
    expect(result).toEqual({
      terminals: [
        {
          terminal_id: 2,
          tab_id: 1,
          title: "main",
          cwd: "/repo/live",
          host: null,
          kind: "local",
          focused: true,
          running: false,
          private: false,
        },
        {
          terminal_id: 3,
          tab_id: 1,
          title: "main",
          cwd: "/repo/sub",
          host: null,
          kind: "local",
          focused: false,
          running: false,
          private: false,
        },
        {
          terminal_id: 5,
          tab_id: 4,
          title: "deploy",
          cwd: "/srv/app",
          host: "prod-eu",
          kind: "ssh",
          focused: false,
          running: true,
          private: false,
        },
        {
          terminal_id: 7,
          tab_id: 6,
          title: "wsl",
          cwd: "/home/dev",
          host: null,
          kind: "wsl",
          focused: false,
          running: false,
          private: true,
        },
      ],
    });
  });
});

describe("private terminal refusal", () => {
  it("lists private terminals but refuses read, write, key, run, and wait with terminal_private", async () => {
    const privateTab = makeTerminalTab({
      id: 1,
      activeLeafId: 2,
      paneTree: { kind: "leaf", id: 2 },
      private: true,
    });
    const deps = createDeps({ getTabs: () => [privateTab] });

    const listed = await handleTerminalList(deps);
    expect(listed.terminals).toHaveLength(1);
    expect(listed.terminals[0].private).toBe(true);

    const expectPrivate = async (fn: () => unknown) => {
      try {
        await fn();
        throw new Error("expected terminal_private rejection");
      } catch (error) {
        expect(error).toBeInstanceOf(ControlRequestError);
        expect((error as ControlRequestError).code).toBe("terminal_private");
      }
    };

    await expectPrivate(() => handleTerminalRead(deps, { terminal_id: 2 }));
    await expectPrivate(() =>
      handleTerminalWrite(deps, { terminal_id: 2, text: "hi" }),
    );
    await expectPrivate(() =>
      handleTerminalKey(deps, { terminal_id: 2, keys: ["enter"] }),
    );
    await expectPrivate(() =>
      handleTerminalRun(deps, { terminal_id: 2, command: "whoami" }, 2),
    );
    await expectPrivate(() =>
      handleTerminalWait(deps, { terminal_id: 2, pattern: "done" }),
    );
  });
});

describe("terminal_read, terminal_write, and terminal_key", () => {
  it("reads screen, scrollback, and incremental since_offset with string or numeric ids", async () => {
    let buffer = "l1\nl2\nl3";
    const deps = createDeps({
      readLeafBuffer: () => ({
        text: buffer,
        screen: "l2\nl3",
        cursor: { row: 1, col: 2 },
        rows: 2,
        cols: 80,
        historyLines: 1,
        cursorLine: 2,
        running: false,
        exitCode: 0,
        shellIntegrated: true,
      }),
    });

    const screenRead = await handleTerminalRead(deps, { terminal_id: "2" });
    expect(screenRead).toEqual({
      text: "l2\nl3",
      offset: buffer.length,
      cursor: { row: 1, col: 2 },
      running: false,
      exit_code: 0,
    });

    buffer = "l1\nl2\nl3\nl4\nl5";
    const deltaRead = await handleTerminalRead(deps, {
      terminal_id: 2,
      since_offset: screenRead.offset,
    });
    expect(deltaRead.text).toBe("\nl4\nl5");
    expect(deltaRead.offset).toBe(buffer.length);
  });

  it("writes text, submits when requested, and marks agent activity", () => {
    const deps = createDeps();
    expect(
      handleTerminalWrite(deps, { terminal_id: "2", text: "echo 1", submit: false }),
    ).toEqual({ written: 6 });
    expect(deps.writeToSession).toHaveBeenCalledWith(2, "echo 1");
    expect(deps.markAgentActivity).toHaveBeenCalled();

    expect(
      handleTerminalWrite(deps, { terminal_id: 2, text: "echo 2", submit: true }),
    ).toEqual({ written: 7 });
    expect(deps.submitToLeaf).toHaveBeenCalledWith(2, "echo 2");
  });

  it("encodes key chords and writes them to the terminal", () => {
    const deps = createDeps();
    expect(
      handleTerminalKey(deps, { terminal_id: 2, keys: ["ctrl+c", "enter"] }),
    ).toEqual({});
    expect(deps.writeToSession).toHaveBeenCalledWith(2, "\x03\r");
    expect(deps.markAgentActivity).toHaveBeenCalled();
  });
});

describe("terminal_wait, terminal_run, and terminal_open", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("matches regex on newly arriving output in terminal_wait", async () => {
    const listeners = new Set<() => void>();
    let buffer = "$ npm run dev\n";
    const deps = createDeps({
      readLeafBuffer: () => ({
        text: buffer,
        screen: buffer,
        cursor: { row: 1, col: 0 },
        rows: 24,
        cols: 80,
        historyLines: 0,
        cursorLine: 1,
        running: true,
        exitCode: null,
        shellIntegrated: true,
      }),
      subscribeLeafOutput: (_leafId, listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    });

    const waiting = handleTerminalWait(deps, {
      terminal_id: 2,
      pattern: "Local:\\s+http://localhost:\\d+",
      timeout_ms: 5_000,
    });

    buffer += "VITE ready\nLocal: http://localhost:5173\n";
    for (const listener of listeners) listener();

    await expect(waiting).resolves.toEqual({
      matched: true,
      text: "VITE ready\nLocal: http://localhost:5173\n",
      timed_out: false,
    });
  });

  it("resolves terminal_wait once output stays idle for idle_ms", async () => {
    vi.useFakeTimers();
    let buffer = "$ ";
    const deps = createDeps({
      readLeafBuffer: () => ({
        text: buffer,
        screen: buffer,
        cursor: { row: 0, col: 2 },
        rows: 24,
        cols: 80,
        historyLines: 0,
        cursorLine: 0,
        running: false,
        exitCode: 0,
        shellIntegrated: true,
      }),
    });

    const waiting = handleTerminalWait(deps, {
      terminal_id: 2,
      idle_ms: 300,
      timeout_ms: 2_000,
    });
    buffer += "done\n";
    await vi.advanceTimersByTimeAsync(100);
    await vi.advanceTimersByTimeAsync(350);

    await expect(waiting).resolves.toEqual({
      matched: true,
      text: "done\n",
      timed_out: false,
    });
  });

  it("runs a command via OSC 133 and surfaces terminal_id and exit_code", async () => {
    const eventListeners = new Set<(event: GhosttyTerminalEvent) => void>();
    let buffer = "$ ";
    const deps = createDeps({
      readLeafBuffer: () => ({
        text: buffer,
        screen: buffer,
        cursor: { row: 0, col: 2 },
        rows: 24,
        cols: 80,
        historyLines: 0,
        cursorLine: 0,
        running: false,
        exitCode: 0,
        shellIntegrated: true,
      }),
      subscribeLeafEvents: (_leafId, listener) => {
        eventListeners.add(listener);
        return () => eventListeners.delete(listener);
      },
    });

    const running = handleTerminalRun(
      deps,
      { command: "echo ok", timeout_ms: 5_000 },
      2,
    );
    buffer = "$ echo ok\nok\n";
    for (const listener of eventListeners) {
      listener({ type: "end-of-input" });
      listener({ type: "end-of-command", exitCode: 0 });
    }

    await expect(running).resolves.toEqual({
      terminal_id: 2,
      output: "ok",
      exit_code: 0,
      timed_out: false,
    });
  });

  it("opens a new terminal via callback and awaits session readiness", async () => {
    const deps = createDeps({
      openTerminal: vi.fn(async () => ({ terminalId: 44 })),
    });
    const res = await handleTerminalOpen(deps, {
      host: "prod",
      cwd: "/srv/app",
      title: "deploy",
    });
    expect(res).toEqual({ terminal_id: 44 });
    expect(deps.whenSessionReady).toHaveBeenCalledWith(44, 3_000);
  });

  it("propagates host_not_found from openTerminal callback", async () => {
    const deps = createDeps({
      openTerminal: vi.fn(async () => ({
        error: { code: "host_not_found", message: "unknown SSH host 'nope'" },
      })),
    });
    await expect(
      handleTerminalOpen(deps, { host: "nope" }),
    ).rejects.toMatchObject({ code: "host_not_found" });
  });
});
