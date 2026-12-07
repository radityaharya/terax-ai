// SDK-free: the agent panel reads this at render time without loading ACP.
import { create } from "zustand";

/** Simplified ACP `SessionConfigOption` (select options only). */
export type AcpConfigChoice = { value: string; name: string; description?: string };

export type AcpConfigOption = {
  id: string;
  name: string;
  category?: string;
  currentValue: string;
  options: AcpConfigChoice[];
};

type RawOption = {
  id?: unknown;
  name?: unknown;
  category?: unknown;
  type?: unknown;
  currentValue?: unknown;
  options?: unknown;
};

/** Flattens grouped options and drops anything that isn't a select we can render. */
export function normalizeConfigOptions(raw: unknown): AcpConfigOption[] {
  if (!Array.isArray(raw)) return [];
  const out: AcpConfigOption[] = [];
  for (const item of raw as RawOption[]) {
    if (item?.type !== "select" || typeof item.id !== "string") continue;
    if (typeof item.currentValue !== "string") continue;
    const choices: AcpConfigChoice[] = [];
    for (const entry of Array.isArray(item.options) ? item.options : []) {
      const group = entry as { options?: unknown };
      const flat = Array.isArray(group.options) ? group.options : [entry];
      for (const c of flat as Array<{ value?: unknown; name?: unknown; description?: unknown }>) {
        if (typeof c?.value !== "string") continue;
        choices.push({
          value: c.value,
          name: typeof c.name === "string" && c.name ? c.name : c.value,
          ...(typeof c.description === "string" && c.description
            ? { description: c.description }
            : {}),
        });
      }
    }
    if (choices.length === 0) continue;
    out.push({
      id: item.id,
      name: typeof item.name === "string" && item.name ? item.name : item.id,
      ...(typeof item.category === "string" ? { category: item.category } : {}),
      currentValue: item.currentValue,
      options: choices,
    });
  }
  return out;
}

/** Model first, then effort/thought level, then mode, then anything else. */
export function orderConfigOptions(options: AcpConfigOption[]): AcpConfigOption[] {
  const rank = (o: AcpConfigOption) =>
    o.category === "model" ? 0 : o.category === "thought_level" ? 1 : o.category === "mode" ? 2 : 3;
  return [...options].sort((a, b) => rank(a) - rank(b));
}

type State = {
  /** Live options per chat session, as last reported by its agent. */
  bySession: Record<string, AcpConfigOption[]>;
  /** User choices per agent, re-applied to every new session of that agent. */
  preferred: Record<string, Record<string, string>>;
  setOptions: (chatSessionId: string, options: AcpConfigOption[]) => void;
  clear: (chatSessionId: string) => void;
  remember: (agentId: string, configId: string, value: string) => void;
};

const PREFS_KEY = "terax:acp-config-prefs";

function loadPrefs(): State["preferred"] {
  try {
    const raw = globalThis.localStorage?.getItem(PREFS_KEY);
    return raw ? (JSON.parse(raw) as State["preferred"]) : {};
  } catch {
    return {};
  }
}

export const useAcpSessionConfig = create<State>((set, get) => ({
  bySession: {},
  preferred: loadPrefs(),
  setOptions: (chatSessionId, options) =>
    set((s) => ({ bySession: { ...s.bySession, [chatSessionId]: options } })),
  clear: (chatSessionId) =>
    set((s) => {
      if (!(chatSessionId in s.bySession)) return s;
      const { [chatSessionId]: _, ...rest } = s.bySession;
      return { bySession: rest };
    }),
  remember: (agentId, configId, value) => {
    const preferred = {
      ...get().preferred,
      [agentId]: { ...get().preferred[agentId], [configId]: value },
    };
    set({ preferred });
    try {
      globalThis.localStorage?.setItem(PREFS_KEY, JSON.stringify(preferred));
    } catch {}
  },
}));

/** Remembered choices that differ from what a new session started with. */
export function pendingPreferences(
  options: AcpConfigOption[],
  preferred: Record<string, string> | undefined,
): Array<{ configId: string; value: string }> {
  if (!preferred) return [];
  const out: Array<{ configId: string; value: string }> = [];
  for (const o of options) {
    const want = preferred[o.id];
    if (want && want !== o.currentValue && o.options.some((c) => c.value === want)) {
      out.push({ configId: o.id, value: want });
    }
  }
  return out;
}

type Setter = (chatSessionId: string, configId: string, value: string) => Promise<void>;
let setter: Setter | null = null;

/** Registered by the ACP client once loaded; keeps this module SDK-free. */
export function registerAcpConfigSetter(fn: Setter | null): void {
  setter = fn;
}

export async function setAcpConfigOption(
  chatSessionId: string,
  configId: string,
  value: string,
): Promise<void> {
  if (!setter) throw new Error("The coding agent isn't running yet.");
  await setter(chatSessionId, configId, value);
}
