import { describe, expect, it } from "vitest";
import {
  normalizeConfigOptions,
  orderConfigOptions,
  pendingPreferences,
} from "./sessionConfig";

// Shape returned by @agentclientprotocol/claude-agent-acp's session/new.
const claude = [
  {
    id: "mode",
    name: "Mode",
    category: "mode",
    type: "select",
    currentValue: "auto",
    options: [
      { value: "default", name: "Manual" },
      { value: "auto", name: "Auto" },
    ],
  },
  {
    id: "model",
    name: "Model",
    category: "model",
    type: "select",
    currentValue: "haiku",
    options: [
      { value: "sonnet", name: "Sonnet" },
      { value: "haiku", name: "Haiku" },
    ],
  },
  {
    id: "effort",
    name: "Effort",
    category: "thought_level",
    type: "select",
    currentValue: "default",
    options: [{ group: "levels", name: "Levels", options: [{ value: "high", name: "High" }, { value: "default", name: "Default" }] }],
  },
  { id: "flag", name: "Flag", type: "boolean", currentValue: true },
];

describe("acp session config", () => {
  it("keeps select options, flattens groups, and orders model first", () => {
    const opts = orderConfigOptions(normalizeConfigOptions(claude));
    expect(opts.map((o) => o.id)).toEqual(["model", "effort", "mode"]);
    expect(opts[1].options.map((c) => c.value)).toEqual(["high", "default"]);
    expect(opts[0].currentValue).toBe("haiku");
  });

  it("re-applies only remembered choices the agent actually offers", () => {
    const opts = normalizeConfigOptions(claude);
    expect(
      pendingPreferences(opts, { model: "sonnet", mode: "auto", effort: "nope" }),
    ).toEqual([{ configId: "model", value: "sonnet" }]);
    expect(pendingPreferences(opts, undefined)).toEqual([]);
  });

  it("ignores junk", () => {
    expect(normalizeConfigOptions(null)).toEqual([]);
    expect(normalizeConfigOptions([{ id: "x", type: "select", currentValue: "a", options: [] }])).toEqual([]);
  });
});
