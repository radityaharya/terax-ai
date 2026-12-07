import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { SessionUpdate } from "@agentclientprotocol/sdk";
import { readUIMessageStream, type UIMessage, type UIMessageChunk } from "ai";
import { describe, expect, it } from "vitest";
import { migrateAdapterPackage } from "./config";
import { AcpTurnMapper } from "./updates";

// Real Claude Code turns recorded over SSH (scripts/acp-probe.mjs), each asking
// the agent to delegate to a Task subagent and then answer.
function load(name: string): SessionUpdate[] {
  return readFileSync(join(__dirname, "__fixtures__", name), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
}

async function replay(updates: SessionUpdate[]): Promise<UIMessage> {
  const mapper = new AcpTurnMapper();
  const chunks: UIMessageChunk[] = [{ type: "start" }];
  for (const u of updates) chunks.push(...mapper.applyUpdate(u));
  chunks.push(...mapper.flush("end_turn"), { type: "finish", finishReason: "stop" });
  const stream = new ReadableStream<UIMessageChunk>({
    start(c) {
      for (const chunk of chunks) c.enqueue(chunk);
      c.close();
    },
  });
  let last: UIMessage | undefined;
  for await (const message of readUIMessageStream({ stream, terminateOnError: true })) {
    last = message;
  }
  if (!last) throw new Error("no message");
  return last;
}

const textOf = (m: UIMessage) =>
  m.parts
    .filter((p) => p.type === "text")
    .map((p) => (p as { text: string }).text)
    .join("\n");

type ToolPart = { type: string; state: string; toolCallId: string; input?: { parentToolCallId?: string } };
const toolsOf = (m: UIMessage) => m.parts.filter((p) => p.type === "dynamic-tool") as unknown as ToolPart[];

describe("recorded Claude Code turn (deprecated @zed-industries adapter)", () => {
  it("still shows every message the agent sent, including after the subagent", async () => {
    const m = await replay(load("claude-task-turn.jsonl"));
    expect(textOf(m)).toContain("I'll list the top-level files");
    expect(textOf(m)).toContain("This CLIProxyAPI repository is a Go");
    expect(toolsOf(m).every((p) => p.state.startsWith("output-"))).toBe(true);
  });
});

describe("recorded Claude Code turn (@agentclientprotocol/claude-agent-acp)", () => {
  it("delivers the final answer after the subagent hands back", async () => {
    const m = await replay(load("claude-agent-task-turn.jsonl"));
    expect(textOf(m)).toContain("The top level of the CLIProxyAPI repo contains");
  });

  it("tags the subagent's own tool calls with the Task call that ran them", async () => {
    const m = await replay(load("claude-agent-task-turn.jsonl"));
    const tools = toolsOf(m);
    const task = tools.find((p) => !p.input?.parentToolCallId);
    const nested = tools.filter((p) => p.input?.parentToolCallId);
    expect(task).toBeDefined();
    expect(nested.length).toBe(3);
    expect(nested.every((p) => p.input?.parentToolCallId === task?.toolCallId)).toBe(true);
    expect(tools.every((p) => p.state.startsWith("output-"))).toBe(true);
  });
});

describe("adapter package migration", () => {
  it("moves saved agents off the deprecated @zed-industries adapters", () => {
    expect(migrateAdapterPackage("@zed-industries/claude-code-acp")).toBe(
      "@agentclientprotocol/claude-agent-acp",
    );
    expect(migrateAdapterPackage("@zed-industries/codex-acp@0.16.0")).toBe(
      "@agentclientprotocol/codex-acp",
    );
    expect(migrateAdapterPackage("-y")).toBe("-y");
    expect(migrateAdapterPackage("@agentclientprotocol/claude-agent-acp")).toBe(
      "@agentclientprotocol/claude-agent-acp",
    );
  });
});
