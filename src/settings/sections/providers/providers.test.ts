import { describe, expect, it } from "vitest";
import { hostOf, isValidBaseUrl } from "./apiPresets";
import {
  countModels,
  endpointStatus,
  friendlyEndpointError,
} from "./endpointStatus";
import { joinArgs, splitArgs } from "./shellArgs";

describe("splitArgs / joinArgs", () => {
  it("splits on whitespace and honours quotes", () => {
    expect(splitArgs("-y @zed-industries/codex-acp")).toEqual([
      "-y",
      "@zed-industries/codex-acp",
    ]);
    expect(splitArgs(`--name "two words" 'single quoted' x`)).toEqual([
      "--name",
      "two words",
      "single quoted",
      "x",
    ]);
    expect(splitArgs("  ")).toEqual([]);
    expect(splitArgs('a "" b')).toEqual(["a", "", "b"]);
  });

  it("keeps Windows backslashes literal", () => {
    expect(splitArgs(String.raw`--cwd C:\Users\me\repo`)).toEqual([
      "--cwd",
      String.raw`C:\Users\me\repo`,
    ]);
  });

  it("round-trips through joinArgs", () => {
    const args = ["acp", "two words", 'say "hi"', "", "plain"];
    expect(splitArgs(joinArgs(args))).toEqual(args);
    expect(joinArgs(["-y", "pkg"])).toBe("-y pkg");
  });
});

describe("endpointStatus", () => {
  const base = "https://api.openai.com/v1";
  it("reports model count with host", () => {
    expect(
      endpointStatus({
        baseURL: base,
        hasKey: true,
        entry: { models: 12, error: null },
        loading: false,
      }),
    ).toEqual({ text: "api.openai.com · 12 models", tone: "muted" });
  });

  it("distinguishes missing key, rejected key and unreachable", () => {
    const err = (error: string, hasKey: boolean) =>
      endpointStatus({
        baseURL: base,
        hasKey,
        entry: { models: 0, error },
        loading: false,
      });
    expect(err("HTTP 401 Unauthorized", false).text).toBe("No API key");
    expect(err("HTTP 401 Unauthorized", true).text).toBe("API key was rejected");
    expect(err("error sending request", true)).toEqual({
      text: "Couldn't reach endpoint",
      tone: "error",
    });
  });

  it("shows host while checking or before the first result", () => {
    expect(
      endpointStatus({ baseURL: base, hasKey: false, loading: false }).text,
    ).toBe("api.openai.com");
    expect(
      endpointStatus({ baseURL: base, hasKey: false, loading: true }).text,
    ).toBe("api.openai.com · Checking…");
  });
});

describe("countModels", () => {
  it("reads data, models and bare arrays", () => {
    expect(countModels({ data: [{ id: "a" }, { id: "b" }] })).toBe(2);
    expect(countModels({ models: [{ name: "a" }] })).toBe(1);
    expect(countModels([1, 2, 3])).toBe(3);
    expect(countModels({ nope: true })).toBe(0);
    expect(countModels(null)).toBe(0);
  });
});

describe("friendlyEndpointError", () => {
  it("maps common failures", () => {
    expect(friendlyEndpointError("HTTP 403 Forbidden")).toMatch(/API key/);
    expect(friendlyEndpointError("HTTP 404 Not Found")).toMatch(/base URL/);
    expect(friendlyEndpointError("HTTP 500 Server Error")).toBe(
      "HTTP 500 Server Error",
    );
    expect(friendlyEndpointError("dns failure")).toMatch(/Couldn't reach/);
  });
});

describe("url helpers", () => {
  it("validates http(s) base URLs", () => {
    expect(isValidBaseUrl("https://api.openai.com/v1")).toBe(true);
    expect(isValidBaseUrl("http://localhost:11434/v1")).toBe(true);
    expect(isValidBaseUrl("api.openai.com")).toBe(false);
    expect(isValidBaseUrl("ftp://x.y")).toBe(false);
    expect(isValidBaseUrl("")).toBe(false);
  });

  it("extracts the host", () => {
    expect(hostOf("http://localhost:1234/v1")).toBe("localhost:1234");
    expect(hostOf("not a url")).toBe("not a url");
  });
});
