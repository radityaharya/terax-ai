import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildSessionMcpServers,
  buildTeraxMcpServer,
  resolveTeraxMcpServer,
} from "./mcp";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: mocks.invoke,
}));

beforeEach(() => {
  mocks.invoke.mockReset();
});

describe("Terax MCP server spec builder", () => {
  it("normalizes local, WSL, and SSH stdio specs", () => {
    expect(
      buildTeraxMcpServer({
        name: "terax",
        command: "C:/Program Files/Terax/terax-cli.exe",
        args: ["mcp"],
        env: [
          { name: "TERAX_CONTROL_ADDR", value: "127.0.0.1:42000" },
          { name: "TERAX_CONTROL_TOKEN", value: "abcd" },
        ],
      }),
    ).toEqual({
      name: "terax",
      command: "C:/Program Files/Terax/terax-cli.exe",
      args: ["mcp"],
      env: [
        { name: "TERAX_CONTROL_ADDR", value: "127.0.0.1:42000" },
        { name: "TERAX_CONTROL_TOKEN", value: "abcd" },
      ],
    });

    expect(
      buildTeraxMcpServer({
        command: "/home/deploy/.cache/terax/terax-remote",
        args: [
          "mcp",
          "--socket",
          "/tmp/terax-ctl-0123456789abcdef.sock",
          "--token",
          "tok",
        ],
        env: [],
      }),
    ).toEqual({
      name: "terax",
      command: "/home/deploy/.cache/terax/terax-remote",
      args: [
        "mcp",
        "--socket",
        "/tmp/terax-ctl-0123456789abcdef.sock",
        "--token",
        "tok",
      ],
      env: [],
    });
  });

  it("rejects empty or missing specs and filters invalid env entries", () => {
    expect(buildTeraxMcpServer(null)).toBeNull();
    expect(buildTeraxMcpServer(undefined)).toBeNull();
    expect(buildTeraxMcpServer({ command: "   ", args: ["mcp"] })).toBeNull();

    const spec = buildTeraxMcpServer({
      command: "/usr/local/bin/terax-cli",
      args: ["mcp"],
      env: [
        { name: "", value: "ignored" },
        { name: "TERAX_CONTROL_ADDR", value: "127.0.0.1:12345" },
      ],
    });
    expect(spec?.env).toEqual([
      { name: "TERAX_CONTROL_ADDR", value: "127.0.0.1:12345" },
    ]);
  });

  it("deduplicates MCP servers by name when building session list", () => {
    const servers = buildSessionMcpServers(
      {
        name: "terax",
        command: "/opt/terax-cli",
        args: ["mcp"],
        env: [],
      },
      [
        {
          name: "terax",
          command: "/other/terax",
          args: [],
          env: [],
        },
        {
          name: "docs",
          command: "/usr/bin/docs-mcp",
          args: [],
          env: [],
        },
      ],
    );
    expect(servers).toHaveLength(2);
    expect(servers[0]).toMatchObject({
      name: "terax",
      command: "/opt/terax-cli",
    });
    expect(servers[1]).toMatchObject({ name: "docs" });
  });

  it("resolves specs per workspace kind via acp_terax_mcp_spec", async () => {
    mocks.invoke.mockResolvedValueOnce({
      name: "terax",
      command: "/usr/bin/terax-cli",
      args: ["mcp"],
      env: [{ name: "TERAX_CONTROL_ADDR", value: "127.0.0.1:50000" }],
    });
    const local = await resolveTeraxMcpServer({ kind: "local" }, 11);
    expect(mocks.invoke).toHaveBeenCalledWith("acp_terax_mcp_spec", {
      workspace: { kind: "local" },
      sessionId: 11,
    });
    expect(local?.command).toBe("/usr/bin/terax-cli");

    mocks.invoke.mockResolvedValueOnce({
      name: "terax",
      command: "/home/me/.cache/terax/terax-remote",
      args: [
        "mcp",
        "--socket",
        "/tmp/terax-ctl-deadbeefcafebabe.sock",
        "--token",
        "secret",
      ],
      env: [],
    });
    const ssh = await resolveTeraxMcpServer(
      { kind: "ssh", hostId: "prod" },
      12,
    );
    expect(mocks.invoke).toHaveBeenCalledWith("acp_terax_mcp_spec", {
      workspace: { kind: "ssh", hostId: "prod" },
      sessionId: 12,
    });
    expect(ssh?.args).toContain("/tmp/terax-ctl-deadbeefcafebabe.sock");

    mocks.invoke.mockResolvedValueOnce({
      name: "terax",
      command: "/mnt/c/Terax/terax-cli.exe",
      args: ["mcp"],
      env: [
        { name: "TERAX_CONTROL_ADDR", value: "127.0.0.1:50000" },
        { name: "TERAX_CONTROL_TOKEN", value: "tok" },
        { name: "WSLENV", value: "TERAX_CONTROL_ADDR:TERAX_CONTROL_TOKEN" },
      ],
    });
    const wsl = await resolveTeraxMcpServer(
      { kind: "wsl", distro: "Ubuntu" },
      13,
    );
    expect(wsl?.command).toBe("/mnt/c/Terax/terax-cli.exe");
  });

  it("returns null gracefully when acp_terax_mcp_spec fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mocks.invoke.mockRejectedValueOnce(new Error("control unavailable"));
    const result = await resolveTeraxMcpServer({ kind: "local" });
    expect(result).toBeNull();
    warn.mockRestore();
  });
});
