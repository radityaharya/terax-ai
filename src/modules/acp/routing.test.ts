import { beforeEach, describe, expect, it, vi } from "vitest";
import type { UIMessage } from "@ai-sdk/react";
import type { AcpAgentConfig } from "@/modules/acp/config";
import { acpModelId } from "@/modules/acp/modelId";
import { type CustomEndpoint, modelSelectionKey } from "@/modules/ai/config";
import {
  computeHasComposer,
  resolveDefaultSelection,
} from "@/modules/ai/hooks/useAiBootstrap";
import { createContextAwareTransport } from "@/modules/ai/lib/transport";

const mocks = vi.hoisted(() => ({
  runAcpTurnStream: vi.fn(),
  runAgentStream: vi.fn(),
}));

vi.mock("@/modules/acp/client", () => ({
  runAcpTurnStream: mocks.runAcpTurnStream,
}));

vi.mock("@/modules/ai/lib/agent", () => ({
  runAgentStream: mocks.runAgentStream,
}));

const endpoint: CustomEndpoint = {
  id: "ep1",
  name: "OpenAI",
  baseURL: "https://api.openai.com/v1",
  contextLimit: 128_000,
};

const claudeAgent: AcpAgentConfig = {
  id: "claude-1",
  name: "Claude Code",
  command: "npx",
  args: ["-y", "@agentclientprotocol/claude-agent-acp"],
  env: {},
  cwd: null,
  enabled: true,
  preset: "claude-code",
};

beforeEach(() => {
  mocks.runAcpTurnStream.mockReset();
  mocks.runAgentStream.mockReset();
});

describe("hasComposer gating", () => {
  it("is false when neither endpoints nor enabled ACP agents exist", () => {
    expect(computeHasComposer([], [])).toBe(false);
    expect(
      computeHasComposer([], [{ ...claudeAgent, enabled: false }]),
    ).toBe(false);
  });

  it("is true when only an enabled ACP agent is configured", () => {
    expect(computeHasComposer([], [claudeAgent])).toBe(true);
  });

  it("is true when an endpoint is configured without ACP agents", () => {
    expect(computeHasComposer([endpoint], [])).toBe(true);
  });
});

describe("resolveDefaultSelection", () => {
  it("auto-selects the first enabled ACP agent when no endpoints are configured", () => {
    expect(
      resolveDefaultSelection({
        prefDefaultModel: "",
        currentSelectedModelId: "",
        customEndpoints: [],
        acpAgents: [claudeAgent],
      }),
    ).toBe(acpModelId("claude-1"));
  });

  it("mirrors a persisted ACP default model when enabled", () => {
    expect(
      resolveDefaultSelection({
        prefDefaultModel: acpModelId("claude-1"),
        currentSelectedModelId: "",
        customEndpoints: [endpoint],
        acpAgents: [claudeAgent],
      }),
    ).toBe(acpModelId("claude-1"));
  });

  it("ignores a disabled ACP default model", () => {
    expect(
      resolveDefaultSelection({
        prefDefaultModel: acpModelId("claude-1"),
        currentSelectedModelId: "",
        customEndpoints: [endpoint],
        acpAgents: [{ ...claudeAgent, enabled: false }],
      }),
    ).toBeNull();
  });

  it("mirrors a configured API endpoint default model", () => {
    const key = modelSelectionKey("ep1", "gpt-4o");
    expect(
      resolveDefaultSelection({
        prefDefaultModel: key,
        currentSelectedModelId: "",
        customEndpoints: [endpoint],
        acpAgents: [claudeAgent],
      }),
    ).toBe(key);
  });
});

describe("transport model ID routing", () => {
  const userMessage: UIMessage = {
    id: "m1",
    role: "user",
    parts: [{ type: "text", text: "Fix the test" }],
  };

  function makeTransport(modelId: string) {
    return createContextAwareTransport({
      getEndpoints: () => [endpoint],
      getEndpointKeys: () => ({}),
      toolContext: {
        getCwd: () => "/repo",
        getWorkspaceRoot: () => "/repo",
        getTerminalContext: () => null,
        isActiveTerminalPrivate: () => false,
        injectIntoActivePty: () => false,
        openPreview: () => false,
        spawnAgent: () => null,
        readAgentOutput: () => null,
        readCache: new Map(),
        getSessionId: () => "sess-1",
      },
      getModelId: () => modelId,
      getCustomInstructions: () => "",
      getAgentPersona: () => null,
      getLive: () => ({
        cwd: "/repo",
        terminalPrivate: false,
        workspaceRoot: "/repo",
        activeFile: null,
      }),
    });
  }

  it("routes acp:<agentId> selections to runAcpTurnStream without calling runAgentStream", async () => {
    const fakeStream = new ReadableStream();
    mocks.runAcpTurnStream.mockReturnValue(fakeStream);

    const transport = makeTransport(acpModelId("claude-1"));
    const out = await transport.sendMessages({ messages: [userMessage] });

    expect(out).toBe(fakeStream);
    expect(mocks.runAcpTurnStream).toHaveBeenCalledWith(
      expect.objectContaining({
        chatSessionId: "sess-1",
        agentId: "claude-1",
        messages: [userMessage],
      }),
    );
    expect(mocks.runAgentStream).not.toHaveBeenCalled();
  });

  it("routes endpoint::model selections to runAgentStream without calling runAcpTurnStream", async () => {
    const fakeUiStream = new ReadableStream();
    mocks.runAgentStream.mockResolvedValue({
      toUIMessageStream: () => fakeUiStream,
    });

    const key = modelSelectionKey("ep1", "gpt-4o");
    const transport = makeTransport(key);
    const out = await transport.sendMessages({ messages: [userMessage] });

    expect(out).toBe(fakeUiStream);
    expect(mocks.runAgentStream).toHaveBeenCalledWith(
      expect.objectContaining({ modelId: key }),
    );
    expect(mocks.runAcpTurnStream).not.toHaveBeenCalled();
  });
});
