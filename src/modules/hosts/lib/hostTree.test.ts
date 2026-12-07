import { describe, expect, it } from "vitest";
import {
  buildHostTree,
  listFolders,
  normalizeFolder,
  splitFolder,
} from "./hostTree";
import type { SshHost } from "./types";

function host(alias: string, folder?: string | null): SshHost {
  return {
    id: alias,
    alias,
    user: "u",
    hostname: `${alias}.test`,
    port: 22,
    agentForward: false,
    folder,
    createdAtMs: 0,
    updatedAtMs: 0,
  };
}

describe("hostTree", () => {
  it("cleans folder paths", () => {
    expect(splitFolder(" Work / /Prod/ ")).toEqual(["Work", "Prod"]);
    expect(normalizeFolder("//")).toBe("");
    expect(normalizeFolder(null)).toBe("");
  });

  it("nests subfolders, counts descendants and sorts by name", () => {
    const tree = buildHostTree([
      host("b"),
      host("a"),
      host("web", "Work/Production"),
      host("api", "Work/Production"),
      host("dev", "Work/Development"),
      host("vps", "Personal"),
      host("do", "Work/Production/Digitalocean"),
    ]);
    expect(tree.hosts.map((h) => h.alias)).toEqual(["a", "b"]);
    expect(tree.folders.map((f) => f.name)).toEqual(["Personal", "Work"]);
    const work = tree.folders[1];
    expect(work.total).toBe(4);
    expect(work.hosts).toEqual([]);
    expect(work.folders.map((f) => f.name)).toEqual([
      "Development",
      "Production",
    ]);
    const prod = work.folders[1];
    expect(prod.path).toBe("Work/Production");
    expect(prod.total).toBe(3);
    expect(prod.hosts.map((h) => h.alias)).toEqual(["api", "web"]);
    expect(prod.folders[0].path).toBe("Work/Production/Digitalocean");
  });

  it("lists every folder including parents", () => {
    expect(listFolders([host("x", "A/B"), host("y", "C"), host("z")])).toEqual(
      ["A", "A/B", "C"],
    );
  });
});
