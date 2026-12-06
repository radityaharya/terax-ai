import { describe, expect, it } from "vitest";
import { overflowSegments, visibleSegments } from "./DockerPanel";

const ids = (s: { id: string }[]) => s.map((x) => x.id);

describe("docker section tabs", () => {
  it("shows the first three and moves the rest into More", () => {
    expect(ids(visibleSegments("containers"))).toEqual(["containers", "images", "compose"]);
    expect(ids(overflowSegments("containers"))).toEqual(["swarm", "volumes", "networks"]);
  });

  it("keeps an active overflow section visible in the last slot", () => {
    expect(ids(visibleSegments("volumes"))).toEqual(["containers", "images", "volumes"]);
    expect(ids(overflowSegments("volumes"))).toEqual(["compose", "swarm", "networks"]);
  });
});
