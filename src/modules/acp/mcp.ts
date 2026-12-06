import type { McpServer, McpServerStdio } from "@agentclientprotocol/sdk";
import { invoke } from "@tauri-apps/api/core";
import type { WorkspaceEnv } from "@/modules/workspace";

export const TERAX_MCP_NAME = "terax";

export type TeraxMcpEnvVar = {
  name: string;
  value: string;
};

export type TeraxMcpSpecPayload = {
  name?: string;
  command: string;
  args: string[];
  env?: TeraxMcpEnvVar[];
};

export function buildTeraxMcpServer(
  spec: TeraxMcpSpecPayload | null | undefined,
): McpServerStdio | null {
  if (!spec) return null;
  const command = typeof spec.command === "string" ? spec.command.trim() : "";
  if (!command) return null;

  const args = Array.isArray(spec.args)
    ? spec.args.filter((a): a is string => typeof a === "string")
    : [];

  const env: TeraxMcpEnvVar[] = [];
  if (Array.isArray(spec.env)) {
    for (const entry of spec.env) {
      if (
        entry &&
        typeof entry.name === "string" &&
        entry.name.trim().length > 0 &&
        typeof entry.value === "string"
      ) {
        env.push({ name: entry.name.trim(), value: entry.value });
      }
    }
  }

  return {
    name: spec.name?.trim() || TERAX_MCP_NAME,
    command,
    args,
    env,
  };
}

export function buildSessionMcpServers(
  teraxSpec: TeraxMcpSpecPayload | null | undefined,
  extra: readonly McpServer[] = [],
): McpServer[] {
  const servers: McpServer[] = [];
  const seen = new Set<string>();
  const terax = buildTeraxMcpServer(teraxSpec);
  if (terax) {
    servers.push(terax);
    seen.add(terax.name);
  }
  for (const server of extra) {
    if (!seen.has(server.name)) {
      servers.push(server);
      seen.add(server.name);
    }
  }
  return servers;
}

export async function resolveTeraxMcpServer(
  workspace: WorkspaceEnv,
  sessionId?: number,
): Promise<McpServerStdio | null> {
  try {
    const raw = await invoke<TeraxMcpSpecPayload | null>("acp_terax_mcp_spec", {
      workspace,
      sessionId: sessionId ?? null,
    });
    return buildTeraxMcpServer(raw);
  } catch (err) {
    console.warn("[terax] could not resolve Terax MCP spec for ACP:", err);
    return null;
  }
}
