import { describe, expect, it } from "vitest";
import {
  extractTerminalCardData,
  isTeraxTerminalToolName,
} from "./terminalCard";

describe("AcpToolCard terminal model extraction", () => {
  it("recognizes Terax MCP terminal tool names across ACP naming conventions", () => {
    expect(isTeraxTerminalToolName("terax/terminal_run")).toBe(true);
    expect(isTeraxTerminalToolName("terax/terminal_read")).toBe(true);
    expect(isTeraxTerminalToolName("mcp__terax__terminal_open")).toBe(true);
    expect(isTeraxTerminalToolName("terax:terminal_write")).toBe(true);
    expect(isTeraxTerminalToolName("acp:terax/terminal_key")).toBe(true);
    expect(isTeraxTerminalToolName("acp:edit")).toBe(false);
    expect(isTeraxTerminalToolName("terax/open")).toBe(false);
    expect(isTeraxTerminalToolName(null)).toBe(false);
  });

  it("extracts live terminal card state for ACP terminal/* tool calls", () => {
    const output = Array.from({ length: 18 }, (_, i) => `row ${i + 1}`).join(
      "\n",
    );
    const data = extractTerminalCardData({
      toolName: "acp:execute",
      state: "input-available",
      acpIn: {
        __acp: true,
        title: "Run tests",
        kind: "execute",
        terminalIds: ["terax-term-c1-1-42"],
      },
      snapshot: {
        terminalId: "terax-term-c1-1-42",
        leafId: 42,
        chatSessionId: "c1",
        command: "pnpm test",
        status: "running",
        exitCode: null,
        signal: null,
        output,
        truncated: false,
        updatedAt: 1,
      },
    });

    expect(data).not.toBeNull();
    expect(data?.command).toBe("pnpm test");
    expect(data?.leafId).toBe(42);
    expect(data?.running).toBe(true);
    expect(data?.tail).toHaveLength(12);
    expect(data?.tail[0]).toBe("row 7");
    expect(data?.tail[11]).toBe("row 18");
    expect(data?.totalLines).toBe(18);
  });

  it("extracts compact card data for MCP terax/terminal_run tool calls", () => {
    const data = extractTerminalCardData({
      toolName: "acp:other",
      state: "output-available",
      acpIn: {
        __acp: true,
        title: "terax/terminal_run",
        name: "terax/terminal_run",
        rawInput: { command: "cargo test --lib", terminal_id: 9 },
      },
      acpOut: {
        __acp: true,
        title: "terax/terminal_run",
        name: "terax/terminal_run",
        status: "completed",
        text: JSON.stringify({
          terminal_id: 9,
          output: "running 4 tests\ntest result: ok.",
          exit_code: 0,
          timed_out: false,
        }),
      },
    });

    expect(data).toEqual({
      command: "cargo test --lib",
      acpTerminalId: null,
      leafId: 9,
      running: false,
      exitCode: 0,
      signal: null,
      timedOut: false,
      tail: ["running 4 tests", "test result: ok."],
      fullOutput: "running 4 tests\ntest result: ok.",
      totalLines: 2,
      truncated: false,
    });
  });

  it("parses terax-mcp key-value header + body text output cleanly", () => {
    const data = extractTerminalCardData({
      toolName: "acp:other",
      state: "output-available",
      acpIn: {
        __acp: true,
        title: "terax/terminal_run",
        name: "terax/terminal_run",
        rawInput: { command: "echo hi" },
      },
      acpOut: {
        __acp: true,
        title: "terax/terminal_run",
        name: "terax/terminal_run",
        status: "completed",
        text: "terminal_id: 14\nexit_code: 1\ntimed_out: false\n\nline one\nline two",
      },
    });

    expect(data).toEqual({
      command: "echo hi",
      acpTerminalId: null,
      leafId: 14,
      running: false,
      exitCode: 1,
      signal: null,
      timedOut: false,
      tail: ["line one", "line two"],
      fullOutput: "line one\nline two",
      totalLines: 2,
      truncated: false,
    });
  });

  it("returns null for non-terminal ACP tools", () => {
    expect(
      extractTerminalCardData({
        toolName: "acp:read",
        state: "output-available",
        acpIn: { __acp: true, title: "Read file", kind: "read" },
      }),
    ).toBeNull();
  });
});
