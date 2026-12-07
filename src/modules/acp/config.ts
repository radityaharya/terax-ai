import { emit, listen } from "@tauri-apps/api/event";
import { LazyStore } from "@tauri-apps/plugin-store";
import { useEffect } from "react";
import { createStore, useStore } from "zustand";

export type AcpAgentPreset =
  | "claude-code"
  | "codex"
  | "gemini"
  | "opencode"
  | "custom";

export type AcpAgentConfig = {
  id: string;
  name: string;
  command: string;
  args: string[];
  env: Record<string, string>;
  /** null/undefined = active tab cwd. */
  cwd?: string | null;
  enabled: boolean;
  preset?: AcpAgentPreset;
};

export const ACP_PRESETS: Array<
  Omit<AcpAgentConfig, "id" | "enabled" | "env" | "cwd"> & {
    description: string;
  }
> = [
  {
    preset: "claude-code",
    name: "Claude Code",
    command: "npx",
    args: ["-y", "@agentclientprotocol/claude-agent-acp"],
    description: "Anthropic's coding agent, through the official ACP adapter.",
  },
  {
    preset: "codex",
    name: "Codex",
    command: "npx",
    args: ["-y", "@agentclientprotocol/codex-acp"],
    description: "OpenAI's Codex CLI, through the official ACP adapter.",
  },
  {
    preset: "gemini",
    name: "Gemini CLI",
    command: "gemini",
    args: ["--experimental-acp"],
    description: "Google's Gemini CLI in ACP mode. Requires gemini on PATH.",
  },
  {
    preset: "opencode",
    name: "OpenCode",
    command: "opencode",
    args: ["acp"],
    description: "OpenCode's built-in ACP server. Requires opencode on PATH.",
  },
  {
    preset: "custom",
    name: "",
    command: "",
    args: [],
    description: "Any agent that speaks the Agent Client Protocol over stdio.",
  },
];

type AcpAgentsState = {
  agents: AcpAgentConfig[];
  hydrated: boolean;
  add: (a: Omit<AcpAgentConfig, "id">) => AcpAgentConfig;
  update: (id: string, patch: Partial<AcpAgentConfig>) => void;
  remove: (id: string) => void;
};

const STORE_PATH = "acp-agents.json";
const KEY_AGENTS = "agents";
const CHANGED_EVENT = "terax://acp-agents-changed";
const PRESET_IDS: ReadonlySet<string> = new Set([
  "claude-code",
  "codex",
  "gemini",
  "opencode",
  "custom",
]);

const disk = new LazyStore(STORE_PATH, { defaults: {}, autoSave: 200 });
const instanceId = Math.random().toString(36).slice(2);

// The Zed-scoped adapters are deprecated; the old Claude one also drops a
// subagent's report from the turn, which left the chat without a follow-up.
const RENAMED_ADAPTERS: Record<string, string> = {
  "@zed-industries/claude-code-acp": "@agentclientprotocol/claude-agent-acp",
  "@zed-industries/codex-acp": "@agentclientprotocol/codex-acp",
};

export function migrateAdapterPackage(arg: string): string {
  const at = arg.lastIndexOf("@");
  const name = at > 0 ? arg.slice(0, at) : arg;
  return RENAMED_ADAPTERS[name] ?? arg;
}

function sanitizeAgent(raw: unknown): AcpAgentConfig | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || !r.id) return null;
  if (typeof r.name !== "string" || typeof r.command !== "string") return null;
  const args = Array.isArray(r.args)
    ? r.args.filter((a): a is string => typeof a === "string")
    : [];
  const env: Record<string, string> = {};
  if (r.env && typeof r.env === "object") {
    for (const [k, v] of Object.entries(r.env as Record<string, unknown>)) {
      if (typeof v === "string") env[k] = v;
    }
  }
  return {
    id: r.id,
    name: r.name,
    command: r.command,
    args: args.map(migrateAdapterPackage),
    env,
    cwd: typeof r.cwd === "string" && r.cwd ? r.cwd : null,
    enabled: r.enabled !== false,
    preset:
      typeof r.preset === "string" && PRESET_IDS.has(r.preset)
        ? (r.preset as AcpAgentPreset)
        : undefined,
  };
}

function sanitizeList(raw: unknown): AcpAgentConfig[] {
  if (!Array.isArray(raw)) return [];
  const out: AcpAgentConfig[] = [];
  for (const item of raw) {
    const a = sanitizeAgent(item);
    if (a) out.push(a);
  }
  return out;
}

let hydrating: Promise<void> | null = null;
let writeChain: Promise<void> = Promise.resolve();

export const acpAgentsStore = createStore<AcpAgentsState>((set, get) => ({
  agents: [],
  hydrated: false,
  add: (a) => {
    const agent: AcpAgentConfig = { ...a, id: crypto.randomUUID() };
    set({ agents: [...get().agents, agent] });
    persist();
    return agent;
  },
  update: (id, patch) => {
    const { id: _ignored, ...rest } = patch;
    set({
      agents: get().agents.map((a) => (a.id === id ? { ...a, ...rest } : a)),
    });
    persist();
  },
  remove: (id) => {
    set({ agents: get().agents.filter((a) => a.id !== id) });
    persist();
  },
}));

async function loadFromDisk(): Promise<AcpAgentConfig[]> {
  return sanitizeList(await disk.get<unknown>(KEY_AGENTS));
}

/** Loads the persisted list once. Safe to call from any window, any number of times. */
export function ensureAcpAgentsHydrated(): Promise<void> {
  if (hydrating) return hydrating;
  hydrating = (async () => {
    try {
      const loaded = await loadFromDisk();
      const ids = new Set(loaded.map((a) => a.id));
      const pending = acpAgentsStore
        .getState()
        .agents.filter((a) => !ids.has(a.id));
      acpAgentsStore.setState({
        agents: [...loaded, ...pending],
        hydrated: true,
      });
      void listen<{ origin?: string }>(CHANGED_EVENT, async (e) => {
        if (e.payload?.origin === instanceId) return;
        try {
          acpAgentsStore.setState({ agents: await loadFromDisk() });
        } catch {}
      });
    } catch (e) {
      hydrating = null;
      throw e;
    }
  })();
  return hydrating;
}

function persist(): void {
  writeChain = writeChain
    .then(async () => {
      await ensureAcpAgentsHydrated();
      await disk.set(KEY_AGENTS, acpAgentsStore.getState().agents);
      await disk.save();
      await emit(CHANGED_EVENT, { origin: instanceId });
    })
    .catch(() => {});
}

/** Reactive list of configured ACP agents. Triggers lazy hydration on first mount. */
export function useAcpAgents(): AcpAgentConfig[] {
  useEffect(() => {
    void ensureAcpAgentsHydrated().catch(() => {});
  }, []);
  return useStore(acpAgentsStore, (s) => s.agents);
}
