import { beforeEach, describe, expect, it, vi } from "vitest";

const storage = vi.hoisted(() => {
  const data = new Map<string, unknown>();
  const save = vi.fn(async () => {});
  class LazyStore {
    get = vi.fn(async (key: string) => data.get(key));
    set = vi.fn(async (key: string, value: unknown) => {
      data.set(key, value);
    });
    save = save;
  }
  return { data, save, LazyStore };
});

vi.mock("@tauri-apps/plugin-store", () => ({ LazyStore: storage.LazyStore }));
vi.mock("@tauri-apps/api/event", () => ({
  emit: vi.fn(async () => {}),
  listen: vi.fn(async () => () => {}),
}));

async function load() {
  vi.resetModules();
  return import("./config");
}

async function flush() {
  for (let i = 0; i < 10; i++) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
}

beforeEach(() => {
  storage.data.clear();
  storage.save.mockClear();
});

describe("acp agent config store", () => {
  it("ships the documented presets", () => {
    return load().then(({ ACP_PRESETS }) => {
      const by = Object.fromEntries(ACP_PRESETS.map((p) => [p.preset, p]));
      expect(by["claude-code"]).toMatchObject({
        command: "npx",
        args: ["-y", "@agentclientprotocol/claude-agent-acp"],
      });
      expect(by.codex).toMatchObject({
        command: "npx",
        args: ["-y", "@agentclientprotocol/codex-acp"],
      });
      expect(by.gemini).toMatchObject({
        command: "gemini",
        args: ["--experimental-acp"],
      });
      expect(by.opencode).toMatchObject({ command: "opencode", args: ["acp"] });
      expect(by.custom).toBeDefined();
    });
  });

  it("adds, updates and removes agents and persists each change", async () => {
    const { acpAgentsStore, ensureAcpAgentsHydrated } = await load();
    await ensureAcpAgentsHydrated();
    expect(acpAgentsStore.getState().hydrated).toBe(true);

    const a = acpAgentsStore.getState().add({
      name: "Codex",
      command: "npx",
      args: ["-y", "@agentclientprotocol/codex-acp"],
      env: {},
      enabled: true,
      preset: "codex",
    });
    expect(a.id).toMatch(/[0-9a-f-]{36}/);
    await flush();
    expect(storage.data.get("agents")).toEqual([a]);

    acpAgentsStore.getState().update(a.id, { enabled: false, id: "nope" });
    expect(acpAgentsStore.getState().agents[0]).toMatchObject({
      id: a.id,
      enabled: false,
    });
    await flush();
    expect((storage.data.get("agents") as unknown[])[0]).toMatchObject({
      enabled: false,
    });

    acpAgentsStore.getState().remove(a.id);
    await flush();
    expect(acpAgentsStore.getState().agents).toEqual([]);
    expect(storage.data.get("agents")).toEqual([]);
    expect(storage.save).toHaveBeenCalled();
  });

  it("hydrates from disk and drops malformed entries", async () => {
    storage.data.set("agents", [
      {
        id: "a1",
        name: "Gemini CLI",
        command: "gemini",
        args: ["--experimental-acp", 4],
        env: { KEY: "v", BAD: 1 },
        cwd: "",
        enabled: true,
        preset: "gemini",
      },
      { id: "", name: "x", command: "y" },
      null,
      "junk",
    ]);
    const { acpAgentsStore, ensureAcpAgentsHydrated } = await load();
    await ensureAcpAgentsHydrated();
    expect(acpAgentsStore.getState().agents).toEqual([
      {
        id: "a1",
        name: "Gemini CLI",
        command: "gemini",
        args: ["--experimental-acp"],
        env: { KEY: "v" },
        cwd: null,
        enabled: true,
        preset: "gemini",
      },
    ]);
  });

  it("keeps an agent added before hydration finished", async () => {
    storage.data.set("agents", [
      { id: "old", name: "Old", command: "old", args: [], env: {}, enabled: true },
    ]);
    const { acpAgentsStore } = await load();
    const added = acpAgentsStore.getState().add({
      name: "New",
      command: "new",
      args: [],
      env: {},
      enabled: true,
    });
    await flush();
    const ids = acpAgentsStore.getState().agents.map((a) => a.id);
    expect(ids).toEqual(["old", added.id]);
    expect(
      (storage.data.get("agents") as Array<{ id: string }>).map((a) => a.id),
    ).toEqual(["old", added.id]);
  });
});
