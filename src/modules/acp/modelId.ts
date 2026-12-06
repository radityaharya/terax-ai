import type { AcpAgentConfig } from "./config";
import type { WorkspaceEnv } from "@/modules/workspace";

export const ACP_MODEL_PREFIX = "acp:";

export function acpModelId(agentId: string): string {
  return `${ACP_MODEL_PREFIX}${agentId}`;
}

export function isAcpModelId(selection: string): boolean {
  return (
    selection.startsWith(ACP_MODEL_PREFIX) &&
    selection.length > ACP_MODEL_PREFIX.length
  );
}

export function acpAgentIdForSelection(selection: string): string | null {
  if (!isAcpModelId(selection)) return null;
  return selection.slice(ACP_MODEL_PREFIX.length);
}

export function isEnabledAcpAgent(agent: AcpAgentConfig): boolean {
  return agent.enabled && agent.command.trim().length > 0;
}

export function hasConfiguredAcpAgent(
  agents: readonly AcpAgentConfig[],
): boolean {
  return agents.some(isEnabledAcpAgent);
}

export function workspaceLocationLabel(
  env: WorkspaceEnv,
  hosts: readonly { id: string; alias: string }[],
): string {
  if (env.kind === "local") return "This PC";
  if (env.kind === "wsl") return env.distro;
  return hosts.find((h) => h.id === env.hostId)?.alias ?? env.hostId;
}

export function formatAcpAgentLabel(
  agentName: string,
  locationLabel: string,
): string {
  const name = agentName.trim() || "Coding agent";
  return `${name} · ${locationLabel}`;
}
