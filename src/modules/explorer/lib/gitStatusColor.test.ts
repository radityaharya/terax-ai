import { describe, expect, it } from "vitest";
import { explorerGitTextClass } from "./gitStatusColor";

describe("explorer git status colors", () => {
  it("maps each status code to its tint", () => {
    expect(explorerGitTextClass("M")).toBe(
      "text-amber-600 dark:text-amber-400",
    );
    expect(explorerGitTextClass("A")).toBe(
      "text-emerald-600 dark:text-emerald-400",
    );
    expect(explorerGitTextClass("U")).toBe(
      "text-emerald-600 dark:text-emerald-400",
    );
    expect(explorerGitTextClass("R")).toBe("text-sky-600 dark:text-sky-400");
    expect(explorerGitTextClass("D")).toBe("text-rose-600 dark:text-rose-400");
  });

  it("treats adds and untracked identically", () => {
    expect(explorerGitTextClass("A")).toBe(explorerGitTextClass("U"));
  });
});
