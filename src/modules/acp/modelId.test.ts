import { describe, expect, it } from "vitest";
import type { AcpAgentConfig } from "./config";
import {
  acpAgentIdForSelection,
  acpModelId,
  formatAcpAgentLabel,
  hasConfiguredAcpAgent,
  isAcpModelId,
  workspaceLocationLabel,
} from "./modelId";
import { isKnownModelId } from "@/modules/ai/config";

const makeAgent = (patch: Partial<AcpAgentConfig> = {}): AcpAgentConfig => ({
  id: "agent-1",
  name: "Claude Code",
  command: "npx",
  args: ["-y", "@agentclientprotocol/claude-agent-acp"],
  env: {},
  cwd: null,
  enabled: true,
  preset: "claude-code",
  ...patch,
});

describe("ACP model IDs and labels", () => {
  it("round-trips acp:<agentId> selection keys", () => {
    const id = acpModelId("abc-123");
    expect(id).toBe("acp:abc-123");
    expect(isAcpModelId(id)).toBe(true);
    expect(acpAgentIdForSelection(id)).toBe("abc-123");
    expect(isKnownModelId(id)).toBe(true);
  });

  it("rejects non-ACP and empty ACP keys", () => {
    expect(isAcpModelId("")).toBe(false);
    expect(isAcpModelId("acp:")).toBe(false);
    expect(isAcpModelId("ep1::gpt-4o")).toBe(false);
    expect(acpAgentIdForSelection("ep1::gpt-4o")).toBeNull();
    expect(acpAgentIdForSelection("acp:")).toBeNull();
  });

  it("detects configured enabled ACP agents", () => {
    expect(hasConfiguredAcpAgent([])).toBe(false);
    expect(hasConfiguredAcpAgent([makeAgent({ enabled: false })])).toBe(false);
    expect(hasConfiguredAcpAgent([makeAgent({ command: "   " })])).toBe(false);
    expect(hasConfiguredAcpAgent([makeAgent()])).toBe(true);
  });

  it("formats workspace location labels for local, WSL, and SSH", () => {
    const hosts = [{ id: "h-1", alias: "prod-box" }];
    expect(workspaceLocationLabel({ kind: "local" }, hosts)).toBe("This PC");
    expect(
      workspaceLocationLabel({ kind: "wsl", distro: "Ubuntu-24.04" }, hosts),
    ).toBe("Ubuntu-24.04");
    expect(
      workspaceLocationLabel({ kind: "ssh", hostId: "h-1" }, hosts),
    ).toBe("prod-box");
    expect(
      workspaceLocationLabel({ kind: "ssh", hostId: "unknown" }, hosts),
    ).toBe("unknown");

    expect(formatAcpAgentLabel("Claude Code", "prod-box")).toBe(
      "Claude Code · prod-box",
    );
    expect(formatAcpAgentLabel("Claude Code", "This PC")).toBe(
      "Claude Code · This PC",
    );
  });
});
