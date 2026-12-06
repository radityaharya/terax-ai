import { describe, expect, it, vi } from "vitest";
import type { AcpAgentConfig } from "./config";
import {
  ACP_AUTH_REQUIRED_CODE,
  AcpTurnMapper,
  formatAcpError,
  formatAcpExitError,
  formatAuthRequiredMessage,
  isAuthRequiredError,
  mapPlanEntriesToTodos,
} from "./updates";

const claudeAgent: Pick<AcpAgentConfig, "name" | "command" | "preset"> = {
  name: "Claude Code",
  command: "npx",
  preset: "claude-code",
};

describe("AcpTurnMapper", () => {
  it("streams agent text and thought chunks with proper block boundaries", () => {
    const steps: Array<string | null> = [];
    const mapper = new AcpTurnMapper({ onStep: (s) => steps.push(s) });

    const c1 = mapper.applyUpdate({
      sessionUpdate: "agent_thought_chunk",
      content: { type: "text", text: "Let me check " },
    });
    const c2 = mapper.applyUpdate({
      sessionUpdate: "agent_thought_chunk",
      content: { type: "text", text: "the file." },
    });
    const c3 = mapper.applyUpdate({
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: "Hello " },
    });
    const c4 = mapper.applyUpdate({
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: "world!" },
    });
    const end = mapper.flush("end_turn");

    expect(c1).toEqual([
      { type: "reasoning-start", id: "reasoning-1" },
      { type: "reasoning-delta", id: "reasoning-1", delta: "Let me check " },
    ]);
    expect(c2).toEqual([
      { type: "reasoning-delta", id: "reasoning-1", delta: "the file." },
    ]);
    expect(c3).toEqual([
      { type: "reasoning-end", id: "reasoning-1" },
      { type: "text-start", id: "text-2" },
      { type: "text-delta", id: "text-2", delta: "Hello " },
    ]);
    expect(c4).toEqual([
      { type: "text-delta", id: "text-2", delta: "world!" },
    ]);
    expect(end).toEqual([{ type: "text-end", id: "text-2" }]);
    expect(steps[steps.length - 1]).toBeNull();
  });

  it("maps tool_call and tool_call_update including diffs and locations", () => {
    const mapper = new AcpTurnMapper();

    const startChunks = mapper.applyUpdate({
      sessionUpdate: "tool_call",
      toolCallId: "tc-1",
      title: "Edit src/main.ts",
      kind: "edit",
      status: "in_progress",
      locations: [{ path: "/repo/src/main.ts", line: 12 }],
      rawInput: { file: "src/main.ts" },
    });

    expect(startChunks).toHaveLength(1);
    expect(startChunks[0]).toMatchObject({
      type: "tool-input-available",
      toolCallId: "tc-1",
      toolName: "acp:edit",
      title: "Edit src/main.ts",
      dynamic: true,
      providerExecuted: true,
      input: {
        __acp: true,
        title: "Edit src/main.ts",
        kind: "edit",
        locations: [{ path: "/repo/src/main.ts", line: 12 }],
      },
    });

    const doneChunks = mapper.applyUpdate({
      sessionUpdate: "tool_call_update",
      toolCallId: "tc-1",
      status: "completed",
      content: [
        {
          type: "diff",
          path: "/repo/src/main.ts",
          oldText: "const a = 1;",
          newText: "const a = 2;",
        },
        {
          type: "content",
          content: { type: "text", text: "Updated 1 line." },
        },
      ],
    });

    expect(doneChunks).toHaveLength(1);
    expect(doneChunks[0]).toMatchObject({
      type: "tool-output-available",
      toolCallId: "tc-1",
      dynamic: true,
      providerExecuted: true,
      output: {
        __acp: true,
        title: "Edit src/main.ts",
        kind: "edit",
        status: "completed",
        text: "Updated 1 line.",
        diffs: [
          {
            type: "diff",
            path: "/repo/src/main.ts",
            oldText: "const a = 1;",
            newText: "const a = 2;",
          },
        ],
      },
    });
  });

  it("emits tool-input-available before tool-output-error when tool_call_update arrives first", () => {
    const mapper = new AcpTurnMapper();
    const chunks = mapper.applyUpdate({
      sessionUpdate: "tool_call_update",
      toolCallId: "tc-orphan",
      title: "Run tests",
      kind: "execute",
      status: "failed",
      content: [
        { type: "content", content: { type: "text", text: "exit status 1" } },
      ],
    });

    expect(chunks.map((c) => c.type)).toEqual([
      "tool-input-available",
      "tool-output-error",
    ]);
    expect(chunks[1]).toMatchObject({
      type: "tool-output-error",
      toolCallId: "tc-orphan",
      errorText: "exit status 1",
    });
  });

  it("maps plan updates to TodoStrip entries", () => {
    const onPlan = vi.fn();
    const mapper = new AcpTurnMapper({ onPlan });

    const chunks = mapper.applyUpdate({
      sessionUpdate: "plan",
      entries: [
        { content: "Inspect files", priority: "high", status: "completed" },
        { content: "Patch bug", priority: "medium", status: "in_progress" },
        { content: "Run tests", priority: "low", status: "pending" },
      ],
    });

    expect(chunks).toEqual([]);
    expect(onPlan).toHaveBeenCalledTimes(1);
    expect(onPlan).toHaveBeenCalledWith(
      mapPlanEntriesToTodos([
        { content: "Inspect files", priority: "high", status: "completed" },
        { content: "Patch bug", priority: "medium", status: "in_progress" },
        { content: "Run tests", priority: "low", status: "pending" },
      ]),
    );
    expect(onPlan.mock.calls[0][0]).toEqual([
      {
        id: "acp-plan-0",
        title: "Inspect files",
        description: "Priority: high",
        status: "completed",
      },
      {
        id: "acp-plan-1",
        title: "Patch bug",
        description: "Priority: medium",
        status: "in_progress",
      },
      {
        id: "acp-plan-2",
        title: "Run tests",
        description: "Priority: low",
        status: "pending",
      },
    ]);
  });

  it("handles permission requests and approved/denied resolutions", () => {
    const mapper = new AcpTurnMapper();
    const { chunks: reqChunks } = mapper.requestPermission("perm-1", {
      toolCallId: "tc-bash",
      title: "Run pnpm test",
      kind: "execute",
    });
    expect(reqChunks.map((c) => c.type)).toEqual([
      "tool-input-available",
      "tool-approval-request",
    ]);

    const approvedChunks = mapper.resolvePermission("tc-bash", "approved");
    expect(approvedChunks).toHaveLength(1);
    expect(approvedChunks[0]).toMatchObject({
      type: "tool-input-available",
      toolCallId: "tc-bash",
    });

    const deniedChunks = mapper.resolvePermission("tc-bash", "denied");
    expect(deniedChunks).toEqual([
      { type: "tool-output-denied", toolCallId: "tc-bash" },
    ]);
  });

  it("finalizes unsettled tool calls on flush", () => {
    const mapper = new AcpTurnMapper();
    mapper.applyUpdate({
      sessionUpdate: "tool_call",
      toolCallId: "tc-open",
      title: "Working",
      status: "in_progress",
    });

    const cancelled = mapper.flush("cancelled");
    expect(cancelled).toEqual([
      {
        type: "tool-output-error",
        toolCallId: "tc-open",
        errorText: "Cancelled",
        dynamic: true,
        providerExecuted: true,
      },
    ]);
  });

  it("preserves ACP terminal content ids on tool inputs and outputs", () => {
    const mapper = new AcpTurnMapper();
    const chunks = mapper.applyUpdate({
      sessionUpdate: "tool_call",
      toolCallId: "tc-term",
      title: "Run cargo test",
      kind: "execute",
      status: "in_progress",
      content: [{ type: "terminal", terminalId: "terax-term-1" }],
    });
    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toMatchObject({
      type: "tool-input-available",
      toolCallId: "tc-term",
      input: {
        __acp: true,
        terminalIds: ["terax-term-1"],
      },
    });
  });
});

describe("ACP error formatting", () => {
  it("detects auth-required errors by JSON-RPC code or message", () => {
    expect(isAuthRequiredError({ code: ACP_AUTH_REQUIRED_CODE })).toBe(true);
    expect(isAuthRequiredError(new Error("Authentication required"))).toBe(
      true,
    );
    expect(isAuthRequiredError(new Error("Connection refused"))).toBe(false);
  });

  it("formats actionable login instructions with host and authMethods", () => {
    const remote = formatAuthRequiredMessage({
      agent: claudeAgent,
      locationLabel: "prod-box",
      isLocal: false,
      authMethods: [
        { id: "oauth", name: "Anthropic", description: "Sign in with Claude" },
      ],
    });
    expect(remote).toContain("Claude Code requires authentication.");
    expect(remote).toContain("Run `claude /login` on prod-box");
    expect(remote).toContain("Anthropic: Sign in with Claude");

    const local = formatAuthRequiredMessage({
      agent: claudeAgent,
      locationLabel: "This PC",
      isLocal: true,
    });
    expect(local).toContain("Run `claude /login` in a terminal");
  });

  it("prefers AcpExit.reason and falls back to code + stderr tail", () => {
    expect(
      formatAcpExitError(claudeAgent, {
        code: 127,
        stderrTail: "sh: not found",
        reason: "`npx` was not found on box.",
      }),
    ).toBe("`npx` was not found on box.");

    expect(
      formatAcpExitError(claudeAgent, {
        code: 1,
        stderrTail: "Error: boom",
        reason: null,
      }),
    ).toBe("Claude Code exited unexpectedly (exit code 1).\nError: boom");
  });

  it("routes auth errors ahead of generic exit errors in formatAcpError", () => {
    const msg = formatAcpError(
      { code: ACP_AUTH_REQUIRED_CODE, message: "Authentication required" },
      {
        agent: claudeAgent,
        locationLabel: "staging",
        isLocal: false,
        exit: { code: 1, stderrTail: "stderr", reason: null },
      },
    );
    expect(msg).toContain("Run `claude /login` on staging");
  });
});
