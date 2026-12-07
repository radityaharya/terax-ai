import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { focusAcpTerminal, useAcpTerminalStore } from "@/modules/acp/terminal";
import {
  extractTerminalCardData,
  TERMINAL_CARD_TAIL_LINES,
  type TerminalCardData,
} from "@/modules/acp/terminalCard";
import type {
  AcpToolDiff,
  AcpToolInput,
  AcpToolOutput,
} from "@/modules/acp/updates";
import {
  ArrowRight01Icon,
  Delete02Icon,
  File01Icon,
  FileEditIcon,
  GlobalSearchIcon,
  SparklesIcon,
  TerminalIcon,
  ToolsIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import type { DynamicToolUIPart, ToolUIPart } from "ai";
import { memo, type ReactNode, useState } from "react";

type ToolState = (ToolUIPart | DynamicToolUIPart)["state"];

const KIND_ICON: Record<string, typeof File01Icon> = {
  read: File01Icon,
  edit: FileEditIcon,
  delete: Delete02Icon,
  move: FileEditIcon,
  search: GlobalSearchIcon,
  execute: TerminalIcon,
  think: SparklesIcon,
  fetch: GlobalSearchIcon,
  switch_mode: ToolsIcon,
  other: ToolsIcon,
};

const STATUS_DOT: Record<ToolState, string> = {
  "approval-requested": "bg-amber-500",
  "approval-responded": "bg-muted-foreground/60",
  "input-streaming": "bg-muted-foreground/40",
  "input-available": "bg-amber-500",
  "output-available": "bg-emerald-500/70",
  "output-denied": "bg-amber-500",
  "output-error": "bg-destructive",
};

const STATUS_LABEL: Record<ToolState, string> = {
  "approval-requested": "awaiting approval",
  "approval-responded": "responded",
  "input-streaming": "preparing",
  "input-available": "running",
  "output-available": "done",
  "output-denied": "denied",
  "output-error": "error",
};

const MAX_DIFF_LINES = 160;
const MAX_TEXT_CHARS = 12_000;

type DiffLine = { key: string; kind: "add" | "del" | "ctx"; text: string };

function computeCompactDiff(
  oldText: string | null | undefined,
  newText: string,
): { lines: DiffLine[]; truncated: boolean; added: number; removed: number } {
  if (oldText == null) {
    const addedLines = newText.split("\n");
    const truncated = addedLines.length > MAX_DIFF_LINES;
    return {
      lines: addedLines
        .slice(0, MAX_DIFF_LINES)
        .map((text, n) => ({ key: `a${n}`, kind: "add" as const, text })),
      truncated,
      added: addedLines.length,
      removed: 0,
    };
  }

  const oldLines = oldText.split("\n");
  const newLines = newText.split("\n");
  let prefix = 0;
  while (
    prefix < oldLines.length &&
    prefix < newLines.length &&
    oldLines[prefix] === newLines[prefix]
  ) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    oldLines[oldLines.length - 1 - suffix] ===
      newLines[newLines.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const out: DiffLine[] = [];
  if (prefix > 0) {
    const ctxStart = Math.max(0, prefix - 2);
    for (let i = ctxStart; i < prefix; i += 1) {
      out.push({ key: `p${i}`, kind: "ctx", text: oldLines[i] });
    }
  }
  const removedCount = oldLines.length - suffix - prefix;
  for (let i = prefix; i < oldLines.length - suffix; i += 1) {
    out.push({ key: `d${i}`, kind: "del", text: oldLines[i] });
  }
  const addedCount = newLines.length - suffix - prefix;
  for (let i = prefix; i < newLines.length - suffix; i += 1) {
    out.push({ key: `a${i}`, kind: "add", text: newLines[i] });
  }
  if (suffix > 0) {
    const tailStart = oldLines.length - suffix;
    const tailEnd = Math.min(oldLines.length, tailStart + 2);
    for (let i = tailStart; i < tailEnd; i += 1) {
      out.push({ key: `s${i}`, kind: "ctx", text: oldLines[i] });
    }
  }

  const truncated = out.length > MAX_DIFF_LINES;
  return {
    lines: out.slice(0, MAX_DIFF_LINES),
    truncated,
    added: Math.max(0, addedCount),
    removed: Math.max(0, removedCount),
  };
}

function asAcpInput(value: unknown): AcpToolInput | null {
  if (!value || typeof value !== "object") return null;
  const r = value as Partial<AcpToolInput>;
  return r.__acp === true ? (r as AcpToolInput) : null;
}

function asAcpOutput(value: unknown): AcpToolOutput | null {
  if (!value || typeof value !== "object") return null;
  const r = value as Partial<AcpToolOutput>;
  return r.__acp === true ? (r as AcpToolOutput) : null;
}

function formatLocation(loc: { path: string; line?: number | null }): string {
  return loc.line != null ? `${loc.path}:${loc.line}` : loc.path;
}

function basename(path: string): string {
  const idx = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return idx >= 0 ? path.slice(idx + 1) : path;
}

function truncateText(text: string): string {
  if (text.length <= MAX_TEXT_CHARS) return text;
  return `${text.slice(0, MAX_TEXT_CHARS)}\n... (truncated)`;
}

type Props = {
  toolName: string;
  state: ToolState;
  title?: string;
  input?: unknown;
  output?: unknown;
  errorText?: string;
  /** Tool calls the agent made inside this one (a subagent's steps). */
  nested?: ReactNode;
  nestedCount?: number;
};

export const AcpToolCard = memo(function AcpToolCard({
  toolName,
  state,
  title: partTitle,
  input,
  output,
  errorText,
  nested,
  nestedCount = 0,
}: Props) {
  const acpIn = asAcpInput(input);
  const acpOut = asAcpOutput(output);
  const acpTerminalId =
    acpOut?.terminalIds?.[0] ?? acpIn?.terminalIds?.[0] ?? null;
  const terminalSnapshot = useAcpTerminalStore((s) =>
    acpTerminalId ? s.terminals[acpTerminalId] : undefined,
  );
  const terminalCard = extractTerminalCardData({
    toolName,
    state,
    title: partTitle,
    acpIn,
    acpOut,
    snapshot: terminalSnapshot,
  });

  if (terminalCard) {
    return (
      <TerminalToolCard
        data={terminalCard}
        state={state}
        errorText={errorText}
      />
    );
  }

  const kind =
    acpOut?.kind ?? acpIn?.kind ?? toolName.replace(/^acp:/, "") ?? "other";
  const Icon = KIND_ICON[kind] ?? ToolsIcon;
  const title = acpOut?.title ?? acpIn?.title ?? partTitle ?? kind;
  const locations = acpOut?.locations ?? acpIn?.locations ?? [];
  const diffs = acpOut?.diffs ?? acpIn?.diffs ?? [];
  const contentText = acpOut?.text ?? acpIn?.text ?? "";
  const rawInput = acpIn?.rawInput;
  const rawOutput = acpOut?.rawOutput;

  const isError = state === "output-error";
  const isDenied = state === "output-denied";
  const isRunning = state === "input-streaming" || state === "input-available";

  const summary =
    locations.length > 0
      ? locations
          .slice(0, 2)
          .map((l) =>
            l.line != null ? `${basename(l.path)}:${l.line}` : basename(l.path),
          )
          .join(", ") +
        (locations.length > 2 ? ` +${locations.length - 2}` : "")
      : null;

  const hasRawInput = rawInput !== undefined && rawInput !== null;
  const hasRawOutput =
    !contentText &&
    diffs.length === 0 &&
    rawOutput !== undefined &&
    rawOutput !== null;

  const hasDetails =
    nestedCount > 0 ||
    locations.length > 0 ||
    diffs.length > 0 ||
    contentText.length > 0 ||
    hasRawInput ||
    hasRawOutput ||
    Boolean(errorText);

  return (
    <Collapsible defaultOpen={isError} className="group/tool not-prose w-full">
      <CollapsibleTrigger
        disabled={!hasDetails}
        className={cn(
          "flex h-7 w-full items-center gap-2 rounded-md px-2 text-left transition-colors",
          "hover:bg-accent/60 disabled:cursor-default disabled:hover:bg-transparent",
          "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
        )}
      >
        <HugeiconsIcon
          icon={Icon}
          size={14}
          strokeWidth={1.75}
          className="shrink-0 text-muted-foreground"
        />
        <span className="min-w-0 truncate text-[13px] font-medium text-foreground">
          {title}
        </span>
        {summary ? (
          <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-muted-foreground">
            {summary}
          </span>
        ) : nestedCount > 0 ? (
          <span className="min-w-0 flex-1 truncate text-[12px] text-muted-foreground">
            {nestedCount} {nestedCount === 1 ? "step" : "steps"}
          </span>
        ) : (
          <span className="flex-1" />
        )}
        {isRunning ? (
          <Spinner className="size-3 shrink-0 text-muted-foreground" />
        ) : isError ? (
          <span className="flex shrink-0 items-center gap-1.5 text-[11px] font-medium text-destructive">
            <span className="size-1.5 rounded-full bg-destructive" />
            Failed
          </span>
        ) : isDenied ? (
          <span className="flex shrink-0 items-center gap-1.5 text-[11px] text-muted-foreground">
            <span className="size-1.5 rounded-full bg-amber-500" />
            Denied
          </span>
        ) : (
          <span
            className={cn("size-1.5 shrink-0 rounded-full", STATUS_DOT[state])}
            title={STATUS_LABEL[state]}
          />
        )}
        {hasDetails ? (
          <HugeiconsIcon
            icon={ArrowRight01Icon}
            size={13}
            strokeWidth={1.75}
            className="shrink-0 text-muted-foreground transition-transform group-data-[state=open]/tool:rotate-90"
          />
        ) : null}
      </CollapsibleTrigger>

      {hasDetails ? (
        <CollapsibleContent className="terax-collapsible-content">
          <div className="ml-2.5 mt-1 space-y-2 border-l border-border pl-3 pb-1">
            {nested ? <div className="space-y-0.5">{nested}</div> : null}
            {locations.length > 0 ? (
              <div className="space-y-0.5 font-mono text-[11px] text-muted-foreground">
                {locations.map((loc, idx) => (
                  <div
                    key={`${loc.path}-${loc.line ?? idx}`}
                    className="truncate"
                  >
                    {formatLocation(loc)}
                  </div>
                ))}
              </div>
            ) : null}

            {diffs.map((diff) => (
              <DiffBlock
                key={`${diff.path}:${diff.newText.length}:${diff.oldText?.length ?? 0}`}
                diff={diff}
              />
            ))}

            {contentText ? (
              <pre className="max-h-60 overflow-auto rounded-md border border-border bg-muted/40 p-2 font-mono text-[11px] leading-relaxed text-foreground whitespace-pre-wrap">
                {truncateText(contentText)}
              </pre>
            ) : null}

            {hasRawInput && !diffs.length && !contentText ? (
              <div className="space-y-1">
                <div className="text-[11px] font-medium text-muted-foreground">
                  Input
                </div>
                <pre className="max-h-48 overflow-auto rounded-md border border-border bg-muted/40 p-2 font-mono text-[11px] leading-relaxed text-foreground whitespace-pre-wrap">
                  {truncateText(
                    typeof rawInput === "string"
                      ? rawInput
                      : JSON.stringify(rawInput, null, 2),
                  )}
                </pre>
              </div>
            ) : null}

            {hasRawOutput ? (
              <div className="space-y-1">
                <div className="text-[11px] font-medium text-muted-foreground">
                  Output
                </div>
                <pre className="max-h-60 overflow-auto rounded-md border border-border bg-muted/40 p-2 font-mono text-[11px] leading-relaxed text-foreground whitespace-pre-wrap">
                  {truncateText(
                    typeof rawOutput === "string"
                      ? rawOutput
                      : JSON.stringify(rawOutput, null, 2),
                  )}
                </pre>
              </div>
            ) : null}

            {errorText ? (
              <div className="rounded-md border border-destructive/25 bg-card px-2.5 py-1.5 font-mono text-[11px] text-destructive whitespace-pre-wrap">
                {errorText}
              </div>
            ) : null}
          </div>
        </CollapsibleContent>
      ) : null}
    </Collapsible>
  );
});

function TerminalToolCard({
  data,
  state,
  errorText,
}: {
  data: TerminalCardData;
  state: ToolState;
  errorText?: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const isError =
    state === "output-error" ||
    data.timedOut ||
    (data.exitCode !== null && data.exitCode !== 0);
  const isDenied = state === "output-denied";
  const hasOutput = data.tail.length > 0;
  const hasDetails = hasOutput || Boolean(errorText);
  const canExpand = data.totalLines > TERMINAL_CARD_TAIL_LINES;
  const shownText = expanded
    ? truncateText(data.fullOutput)
    : data.tail.join("\n");

  return (
    <Collapsible
      defaultOpen={data.running || isError}
      className="group/tool not-prose w-full"
    >
      <div className="flex h-7 w-full items-center gap-1 rounded-md transition-colors hover:bg-accent/60">
        <CollapsibleTrigger
          disabled={!hasDetails}
          className={cn(
            "flex h-7 min-w-0 flex-1 items-center gap-2 rounded-md px-2 text-left",
            "disabled:cursor-default",
            "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
          )}
        >
          <HugeiconsIcon
            icon={TerminalIcon}
            size={14}
            strokeWidth={1.75}
            className="shrink-0 text-muted-foreground"
          />
          <span
            className="min-w-0 flex-1 truncate font-mono text-[12px] text-foreground"
            title={data.command}
          >
            {data.command}
          </span>

          {data.running ? (
            <span className="flex shrink-0 items-center gap-1.5 text-[11px] text-muted-foreground">
              <Spinner className="size-3" />
              <span>Running</span>
            </span>
          ) : data.timedOut ? (
            <span className="flex shrink-0 items-center gap-1.5 font-mono text-[11px] text-destructive">
              <span className="size-1.5 rounded-full bg-destructive" />
              timed out
            </span>
          ) : data.exitCode !== null ? (
            <span
              className={cn(
                "flex shrink-0 items-center gap-1.5 font-mono text-[11px]",
                data.exitCode === 0
                  ? "text-muted-foreground"
                  : "text-destructive",
              )}
            >
              <span
                className={cn(
                  "size-1.5 rounded-full",
                  data.exitCode === 0 ? "bg-emerald-500/70" : "bg-destructive",
                )}
              />
              exit {data.exitCode}
            </span>
          ) : data.signal ? (
            <span className="flex shrink-0 items-center gap-1.5 font-mono text-[11px] text-destructive">
              <span className="size-1.5 rounded-full bg-destructive" />
              {data.signal}
            </span>
          ) : isDenied ? (
            <span className="flex shrink-0 items-center gap-1.5 text-[11px] text-muted-foreground">
              <span className="size-1.5 rounded-full bg-amber-500" />
              Denied
            </span>
          ) : state === "output-error" ? (
            <span className="flex shrink-0 items-center gap-1.5 text-[11px] font-medium text-destructive">
              <span className="size-1.5 rounded-full bg-destructive" />
              Failed
            </span>
          ) : (
            <span
              className={cn("size-1.5 shrink-0 rounded-full", STATUS_DOT[state])}
              title={STATUS_LABEL[state]}
            />
          )}

          {hasDetails ? (
            <HugeiconsIcon
              icon={ArrowRight01Icon}
              size={13}
              strokeWidth={1.75}
              className="shrink-0 text-muted-foreground transition-transform group-data-[state=open]/tool:rotate-90"
            />
          ) : null}
        </CollapsibleTrigger>

        {data.leafId !== null ? (
          <button
            type="button"
            onClick={() => {
              if (data.leafId !== null) {
                focusAcpTerminal(data.leafId);
              }
            }}
            className="mr-1 h-6 shrink-0 rounded-md px-1.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            Open terminal
          </button>
        ) : null}
      </div>

      {hasDetails ? (
        <CollapsibleContent className="terax-collapsible-content">
          <div className="ml-2.5 mt-1 space-y-1.5 border-l border-border pl-3 pb-1">
            {hasOutput ? (
              <div className="overflow-hidden rounded-lg border border-border bg-card">
                <pre
                  className={cn(
                    "overflow-auto px-2.5 py-2 font-mono text-[11px] leading-relaxed text-foreground whitespace-pre-wrap break-words",
                    expanded ? "max-h-80" : "max-h-48",
                  )}
                >
                  {shownText}
                </pre>
                {canExpand ? (
                  <div className="flex items-center justify-between border-t border-border px-2.5 py-1 text-[11px] text-muted-foreground">
                    <span>
                      {expanded
                        ? `${data.totalLines} lines`
                        : `Showing last ${TERMINAL_CARD_TAIL_LINES} of ${data.totalLines} lines`}
                    </span>
                    <button
                      type="button"
                      onClick={() => setExpanded((v) => !v)}
                      className="rounded-md px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground"
                    >
                      {expanded ? "Collapse" : "Show all"}
                    </button>
                  </div>
                ) : null}
              </div>
            ) : null}

            {errorText ? (
              <div className="rounded-md border border-destructive/25 bg-card px-2.5 py-1.5 font-mono text-[11px] text-destructive whitespace-pre-wrap">
                {errorText}
              </div>
            ) : null}
          </div>
        </CollapsibleContent>
      ) : null}
    </Collapsible>
  );
}

function DiffBlock({ diff }: { diff: AcpToolDiff }) {
  const { lines, truncated, added, removed } = computeCompactDiff(
    diff.oldText,
    diff.newText,
  );
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-card">
      <div className="flex items-center justify-between gap-2 border-b border-border bg-muted/40 px-2.5 py-1.5 font-mono text-[11px]">
        <span className="min-w-0 truncate text-muted-foreground">
          {diff.path}
        </span>
        <span className="flex shrink-0 items-center gap-1.5 tabular-nums">
          {added > 0 ? (
            <span className="text-emerald-600 dark:text-emerald-400">
              +{added}
            </span>
          ) : null}
          {removed > 0 ? (
            <span className="text-destructive">-{removed}</span>
          ) : null}
        </span>
      </div>
      <pre className="max-h-60 overflow-auto p-1.5 font-mono text-[11px] leading-relaxed">
        {lines.map((line) => (
          <div
            key={line.key}
            className={cn(
              "rounded-sm px-1.5 whitespace-pre-wrap break-all",
              line.kind === "add" &&
                "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
              line.kind === "del" && "bg-destructive/10 text-destructive",
              line.kind === "ctx" && "text-muted-foreground",
            )}
          >
            {line.kind === "add" ? "+ " : line.kind === "del" ? "- " : "  "}
            {line.text}
          </div>
        ))}
        {truncated ? (
          <div className="px-1.5 pt-1 text-[11px] text-muted-foreground">
            ... diff truncated
          </div>
        ) : null}
      </pre>
    </div>
  );
}
