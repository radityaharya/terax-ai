export const MAX_TERMINAL_OUTPUT_BYTES = 32 * 1024;
const MAX_TRACKED_SNAPSHOT_CHARS = 64 * 1024;

const utf8Encoder = new TextEncoder();

export function utf8ByteLength(text: string): number {
  return utf8Encoder.encode(text).byteLength;
}

/**
 * Keeps the most recent bytes of terminal output within `maxBytes`, preferring
 * a line boundary when one falls in the first quarter of the retained tail.
 */
export function truncateOutputTail(
  text: string,
  maxBytes = MAX_TERMINAL_OUTPUT_BYTES,
): string {
  if (maxBytes <= 0 || text.length === 0) return "";
  if (utf8ByteLength(text) <= maxBytes) return text;

  let low = 0;
  let high = text.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (utf8ByteLength(text.slice(mid)) <= maxBytes) {
      high = mid;
    } else {
      low = mid + 1;
    }
  }

  let start = low;
  // Avoid splitting a UTF-16 surrogate pair.
  if (
    start > 0 &&
    start < text.length &&
    text.charCodeAt(start) >= 0xdc00 &&
    text.charCodeAt(start) <= 0xdfff
  ) {
    start += 1;
  }

  const tail = text.slice(start);
  const newline = tail.indexOf("\n");
  if (newline >= 0 && newline <= Math.floor(tail.length / 4)) {
    return tail.slice(newline + 1);
  }
  return tail;
}

export function sliceLastLines(text: string, lines: number): string {
  if (lines <= 0 || text.length === 0) return "";
  const parts = text.split("\n");
  if (parts.length <= lines) return text;
  return parts.slice(parts.length - lines).join("\n");
}

/**
 * Computes the newly appended suffix between two snapshots of a rolling
 * terminal scrollback buffer.
 */
export function findBufferDelta(previous: string, current: string): string {
  if (previous.length === 0) return current;
  if (current.length === 0 || current === previous) return "";
  if (current.startsWith(previous)) {
    return current.slice(previous.length);
  }

  // Rolling scrollback: find the longest suffix of `previous` matching a
  // prefix of `current`. Check line boundaries first for fast O(lines) match.
  let pos = previous.indexOf("\n");
  while (pos !== -1) {
    const suffix = previous.slice(pos + 1);
    if (suffix.length > 0 && current.startsWith(suffix)) {
      return current.slice(suffix.length);
    }
    pos = previous.indexOf("\n", pos + 1);
  }

  // Fallback for single-line or partial-line shifts.
  const maxOverlap = Math.min(previous.length, current.length);
  const minOverlap = Math.min(16, maxOverlap);
  for (let len = maxOverlap; len >= minOverlap; len--) {
    if (previous.endsWith(current.slice(0, len))) {
      return current.slice(len);
    }
  }

  return current;
}

type TrackedLeaf = {
  endOffset: number;
  snapshot: string;
  actionAnchorOffset: number | null;
};

/**
 * Lazy per-leaf monotonic offset tracker. Allocates nothing for terminals that
 * are never read or awaited through the control bridge.
 */
export class TerminalOffsetTracker {
  private readonly entries = new Map<number, TrackedLeaf>();

  advance(leafId: number, currentText: string): number {
    const bounded =
      currentText.length > MAX_TRACKED_SNAPSHOT_CHARS
        ? currentText.slice(currentText.length - MAX_TRACKED_SNAPSHOT_CHARS)
        : currentText;
    const existing = this.entries.get(leafId);
    if (!existing) {
      const endOffset = bounded.length;
      this.entries.set(leafId, {
        endOffset,
        snapshot: bounded,
        actionAnchorOffset: null,
      });
      return endOffset;
    }
    const delta = findBufferDelta(existing.snapshot, bounded);
    existing.endOffset += delta.length;
    existing.snapshot = bounded;
    return existing.endOffset;
  }

  readSince(
    leafId: number,
    currentText: string,
    sinceOffset: number,
  ): { text: string; offset: number } {
    const endOffset = this.advance(leafId, currentText);
    if (sinceOffset >= endOffset) {
      return { text: "", offset: endOffset };
    }
    const wanted = endOffset - sinceOffset;
    const text =
      wanted >= currentText.length
        ? currentText
        : currentText.slice(currentText.length - wanted);
    return { text, offset: endOffset };
  }

  recordActionAnchor(leafId: number, currentText: string): number {
    const offset = this.advance(leafId, currentText);
    const entry = this.entries.get(leafId);
    if (entry) entry.actionAnchorOffset = offset;
    return offset;
  }

  consumeActionAnchor(leafId: number, currentText: string): number {
    const offset = this.advance(leafId, currentText);
    const entry = this.entries.get(leafId);
    if (!entry || entry.actionAnchorOffset === null) return offset;
    const anchor = entry.actionAnchorOffset;
    entry.actionAnchorOffset = null;
    return anchor;
  }

  forget(leafId: number): void {
    this.entries.delete(leafId);
  }

  prune(liveLeafIds: ReadonlySet<number>): void {
    for (const leafId of this.entries.keys()) {
      if (!liveLeafIds.has(leafId)) this.entries.delete(leafId);
    }
  }
}
