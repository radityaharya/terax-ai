import { describe, expect, it } from "vitest";
import {
  findBufferDelta,
  sliceLastLines,
  TerminalOffsetTracker,
  truncateOutputTail,
} from "./terminalRead";

describe("sliceLastLines", () => {
  it("returns the trailing N lines cleanly", () => {
    expect(sliceLastLines("a\nb\nc\nd", 2)).toBe("c\nd");
    expect(sliceLastLines("a\nb", 5)).toBe("a\nb");
    expect(sliceLastLines("a\nb", 0)).toBe("");
    expect(sliceLastLines("", 10)).toBe("");
  });
});

describe("truncateOutputTail", () => {
  it("keeps full text when within budget", () => {
    expect(truncateOutputTail("hello\nworld", 64)).toBe("hello\nworld");
  });

  it("retains the trailing bytes and snaps to a nearby line boundary", () => {
    const text = "line1\nline2\nline3\nline4\nline5";
    const truncated = truncateOutputTail(text, 16);
    expect(Buffer.byteLength(truncated, "utf8")).toBeLessThanOrEqual(16);
    expect(truncated.endsWith("line5")).toBe(true);
    expect(truncated).toBe("line4\nline5");
  });

  it("handles multibyte UTF-8 characters without exceeding byte budget", () => {
    const text = "αβγδεζηθικλμνξοπ";
    const truncated = truncateOutputTail(text, 10);
    expect(Buffer.byteLength(truncated, "utf8")).toBeLessThanOrEqual(10);
    expect(text.endsWith(truncated)).toBe(true);
  });
});

describe("findBufferDelta", () => {
  it("returns appended suffix on normal growth", () => {
    expect(findBufferDelta("$ echo hi\n", "$ echo hi\nhi\n$ ")).toBe("hi\n$ ");
  });

  it("returns empty string when buffer is unchanged", () => {
    expect(findBufferDelta("same", "same")).toBe("");
  });

  it("detects new lines after scrollback rolls off the top", () => {
    expect(findBufferDelta("L1\nL2\nL3\nL4", "L2\nL3\nL4\nL5")).toBe("\nL5");
  });

  it("returns full buffer when screen was cleared with no overlap", () => {
    expect(findBufferDelta("old screen content", "fresh prompt")).toBe(
      "fresh prompt",
    );
  });
});

describe("TerminalOffsetTracker", () => {
  it("tracks monotonic offsets across incremental reads", () => {
    const tracker = new TerminalOffsetTracker();
    const o1 = tracker.advance(1, "$ echo hi\nhi\n");
    expect(o1).toBe(13);

    const r1 = tracker.readSince(1, "$ echo hi\nhi\n$ echo bye\nbye\n", o1);
    expect(r1).toEqual({ text: "$ echo bye\nbye\n", offset: 28 });

    const r2 = tracker.readSince(1, "$ echo hi\nhi\n$ echo bye\nbye\n", r1.offset);
    expect(r2).toEqual({ text: "", offset: 28 });

    // Re-reading from an earlier offset still inside the buffer is idempotent.
    const replay = tracker.readSince(1, "$ echo hi\nhi\n$ echo bye\nbye\n", o1);
    expect(replay).toEqual({ text: "$ echo bye\nbye\n", offset: 28 });
  });

  it("tracks offsets accurately when scrollback rolls", () => {
    const tracker = new TerminalOffsetTracker();
    const o1 = tracker.advance(2, "line-1\nline-2\nline-3");
    const r = tracker.readSince(2, "line-2\nline-3\nline-4", o1);
    expect(r.text).toBe("\nline-4");
    expect(r.offset).toBe(o1 + 7);
  });

  it("records and consumes action anchors for subsequent waits", () => {
    const tracker = new TerminalOffsetTracker();
    const anchor = tracker.recordActionAnchor(3, "$ ");
    const consumed = tracker.consumeActionAnchor(3, "$ ls\nfile.txt\n");
    expect(consumed).toBe(anchor);
    // Consuming a second time returns the current head offset.
    const next = tracker.consumeActionAnchor(3, "$ ls\nfile.txt\n");
    expect(next).toBe("$ ls\nfile.txt\n".length);
  });

  it("prunes closed leaves", () => {
    const tracker = new TerminalOffsetTracker();
    tracker.advance(1, "hello");
    tracker.advance(2, "world");
    tracker.prune(new Set([2]));
    expect(tracker.advance(1, "new")).toBe(3);
  });
});
