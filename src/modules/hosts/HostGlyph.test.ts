import { describe, expect, it } from "vitest";
import { hostMeta, hostTarget, statusDot } from "./HostGlyph";
import type { SshHost } from "./lib/types";

const host: SshHost = {
  id: "box",
  alias: "box",
  user: "me",
  hostname: "10.0.0.2",
  port: 22,
  agentForward: false,
  createdAtMs: 0,
  updatedAtMs: 0,
};

describe("hostTarget", () => {
  it("omits the default port", () => {
    expect(hostTarget(host)).toBe("me@10.0.0.2");
  });

  it("includes a custom port", () => {
    expect(hostTarget({ ...host, port: 2222 })).toBe("me@10.0.0.2:2222");
  });
});

describe("hostMeta", () => {
  it("shows user@hostname when the alias differs", () => {
    expect(hostMeta({ ...host, alias: "prod" })).toBe("me@10.0.0.2");
  });

  it("shows only the user when alias equals hostname", () => {
    expect(hostMeta({ ...host, alias: "10.0.0.2" })).toBe("me");
  });

  it("keeps a non-default port", () => {
    expect(hostMeta({ ...host, alias: "10.0.0.2", port: 2222 })).toBe(
      "me:2222",
    );
    expect(hostMeta({ ...host, alias: "prod", port: 2222 })).toBe(
      "me@10.0.0.2:2222",
    );
  });

  it("handles imported hosts without a hostname or user", () => {
    expect(hostMeta({ alias: "dev" })).toBe("dev");
    expect(hostMeta({ alias: "dev", hostname: "d.example.com" })).toBe(
      "d.example.com",
    );
  });
});

describe("statusDot", () => {
  it("hides the dot when the state is unknown", () => {
    expect(statusDot(undefined).visible).toBe(false);
    expect(statusDot({ state: "unknown" }).visible).toBe(false);
    expect(statusDot({ state: "online", home: "/h" }).visible).toBe(true);
  });

  it("maps connection states to labels", () => {
    expect(statusDot({ state: "online", home: "/h" }).label).toBe("Connected");
    expect(statusDot({ state: "offline", message: "x" }).label).toBe("Offline");
    expect(statusDot({ state: "host-key", message: "x" }).label).toBe(
      "Needs attention",
    );
    expect(statusDot(undefined).label).toBe("Unknown");
  });
});
