import type {
  AuthMethod,
  ContentBlock,
  PlanEntry,
  SessionUpdate,
  ToolCall,
  ToolCallContent,
  ToolCallLocation,
  ToolCallStatus,
  ToolCallUpdate,
  ToolKind,
} from "@agentclientprotocol/sdk";
import type { UIMessageChunk } from "ai";
import type { AcpAgentConfig } from "./config";
import type { AcpExit } from "./transport";
import type { Todo } from "@/modules/ai/lib/todos";

export const ACP_TOOL_NAME_PREFIX = "acp:";
export const ACP_AUTH_REQUIRED_CODE = -32000;

export type AcpToolDiff = {
  type: "diff";
  path: string;
  oldText?: string | null;
  newText: string;
};

export type AcpToolInput = {
  __acp: true;
  title: string;
  kind?: ToolKind;
  name?: string;
  status?: ToolCallStatus;
  locations?: Array<{ path: string; line?: number | null }>;
  rawInput?: unknown;
  diffs?: AcpToolDiff[];
  text?: string;
  terminalIds?: string[];
  /** Set when the call ran inside a subagent (e.g. Claude Code's Task tool). */
  parentToolCallId?: string;
};

export type AcpToolOutput = {
  __acp: true;
  title: string;
  kind?: ToolKind;
  name?: string;
  status: ToolCallStatus;
  text?: string;
  diffs?: AcpToolDiff[];
  locations?: Array<{ path: string; line?: number | null }>;
  rawOutput?: unknown;
  terminalIds?: string[];
};

type ToolCallRecord = {
  toolCallId: string;
  title: string;
  kind?: ToolKind;
  name?: string;
  status: ToolCallStatus;
  content: ToolCallContent[];
  locations: ToolCallLocation[];
  rawInput?: unknown;
  rawOutput?: unknown;
  parentToolCallId?: string;
  emittedInput: boolean;
  settled: boolean;
};

/** Claude Code's adapter tags calls made inside a Task subagent with their parent's id. */
export function parentToolCallId(meta: unknown): string | undefined {
  const id = (meta as { claudeCode?: { parentToolUseId?: unknown } } | null | undefined)
    ?.claudeCode?.parentToolUseId;
  return typeof id === "string" && id ? id : undefined;
}

export function acpToolName(kind?: ToolKind | null): string {
  return `${ACP_TOOL_NAME_PREFIX}${kind ?? "other"}`;
}

export function isAcpToolName(toolName: string): boolean {
  return toolName.startsWith(ACP_TOOL_NAME_PREFIX);
}

export function extractContentBlockText(block: ContentBlock): string {
  switch (block.type) {
    case "text":
      return block.text;
    case "resource_link":
      return `[${block.title ?? block.name}](${block.uri})`;
    case "resource":
      if ("text" in block.resource && typeof block.resource.text === "string") {
        return block.resource.text;
      }
      return `[resource: ${block.resource.uri}]`;
    case "image":
      return `[image: ${block.mimeType}]`;
    case "audio":
      return `[audio: ${block.mimeType}]`;
    default:
      return "";
  }
}

export function extractToolContent(items: readonly ToolCallContent[]): {
  text: string;
  diffs: AcpToolDiff[];
  terminalIds: string[];
} {
  const texts: string[] = [];
  const diffs: AcpToolDiff[] = [];
  const terminalIds: string[] = [];
  for (const item of items) {
    if (item.type === "content") {
      const t = extractContentBlockText(item.content);
      if (t) texts.push(t);
    } else if (item.type === "diff") {
      diffs.push({
        type: "diff",
        path: item.path,
        oldText: item.oldText ?? null,
        newText: item.newText,
      });
    } else if (item.type === "terminal") {
      if (item.terminalId && !terminalIds.includes(item.terminalId)) {
        terminalIds.push(item.terminalId);
      }
    }
  }
  return { text: texts.join("\n"), diffs, terminalIds };
}

export function mapPlanEntriesToTodos(entries: readonly PlanEntry[]): Todo[] {
  return entries.map((entry, idx) => ({
    id: `acp-plan-${idx}`,
    title: entry.content,
    description: entry.priority ? `Priority: ${entry.priority}` : undefined,
    status: entry.status,
  }));
}

function buildToolInput(rec: ToolCallRecord): AcpToolInput {
  const { text, diffs, terminalIds } = extractToolContent(rec.content);
  const input: AcpToolInput = {
    __acp: true,
    title: rec.title,
    status: rec.status,
  };
  if (rec.kind) input.kind = rec.kind;
  if (rec.name) input.name = rec.name;
  if (rec.locations.length > 0) {
    input.locations = rec.locations.map((loc) => ({
      path: loc.path,
      ...(loc.line != null ? { line: loc.line } : {}),
    }));
  }
  if (rec.rawInput !== undefined) input.rawInput = rec.rawInput;
  if (diffs.length > 0) input.diffs = diffs;
  if (text) input.text = text;
  if (terminalIds.length > 0) input.terminalIds = terminalIds;
  if (rec.parentToolCallId) input.parentToolCallId = rec.parentToolCallId;
  return input;
}

function buildToolOutput(rec: ToolCallRecord): AcpToolOutput {
  const { text, diffs, terminalIds } = extractToolContent(rec.content);
  const output: AcpToolOutput = {
    __acp: true,
    title: rec.title,
    status: rec.status,
  };
  if (rec.kind) output.kind = rec.kind;
  if (rec.name) output.name = rec.name;
  if (text) output.text = text;
  if (diffs.length > 0) output.diffs = diffs;
  if (rec.locations.length > 0) {
    output.locations = rec.locations.map((loc) => ({
      path: loc.path,
      ...(loc.line != null ? { line: loc.line } : {}),
    }));
  }
  if (rec.rawOutput !== undefined) output.rawOutput = rec.rawOutput;
  if (terminalIds.length > 0) output.terminalIds = terminalIds;
  return output;
}

function extractFailureText(rec: ToolCallRecord): string {
  const { text } = extractToolContent(rec.content);
  if (text.trim()) return text.trim();
  if (typeof rec.rawOutput === "string" && rec.rawOutput.trim()) {
    return rec.rawOutput.trim();
  }
  if (rec.rawOutput && typeof rec.rawOutput === "object") {
    const r = rec.rawOutput as Record<string, unknown>;
    if (typeof r.error === "string" && r.error.trim()) return r.error.trim();
    if (typeof r.message === "string" && r.message.trim()) {
      return r.message.trim();
    }
    try {
      return JSON.stringify(rec.rawOutput, null, 2);
    } catch {}
  }
  return `${rec.title} failed`;
}

export type AcpUpdateCallbacks = {
  onPlan?: (todos: Todo[]) => void;
  onStep?: (step: string | null) => void;
  /** Raw `configOptions` from a `config_option_update` (e.g. the agent switched model). */
  onConfigOptions?: (configOptions: unknown) => void;
};

/**
 * Stateful per-turn mapper from ACP `SessionUpdate` events into AI SDK v6
 * `UIMessageChunk`s. Pure data transformation; no I/O or SDK runtime dependency.
 */
export class AcpTurnMapper {
  private activeTextId: string | null = null;
  private activeReasoningId: string | null = null;
  private blockSeq = 0;
  private toolCalls = new Map<string, ToolCallRecord>();
  private callbacks: AcpUpdateCallbacks;

  constructor(callbacks: AcpUpdateCallbacks = {}) {
    this.callbacks = callbacks;
  }

  private nextBlockId(prefix: string): string {
    this.blockSeq += 1;
    return `${prefix}-${this.blockSeq}`;
  }

  private closeText(chunks: UIMessageChunk[]): void {
    if (!this.activeTextId) return;
    chunks.push({ type: "text-end", id: this.activeTextId });
    this.activeTextId = null;
  }

  private closeReasoning(chunks: UIMessageChunk[]): void {
    if (!this.activeReasoningId) return;
    chunks.push({ type: "reasoning-end", id: this.activeReasoningId });
    this.activeReasoningId = null;
  }

  private ensureRecord(toolCallId: string, fallbackTitle?: string): ToolCallRecord {
    const existing = this.toolCalls.get(toolCallId);
    if (existing) return existing;
    const rec: ToolCallRecord = {
      toolCallId,
      title: fallbackTitle || "Tool call",
      status: "pending",
      content: [],
      locations: [],
      emittedInput: false,
      settled: false,
    };
    this.toolCalls.set(toolCallId, rec);
    return rec;
  }

  private emitToolInput(rec: ToolCallRecord, chunks: UIMessageChunk[]): void {
    chunks.push({
      type: "tool-input-available",
      toolCallId: rec.toolCallId,
      toolName: acpToolName(rec.kind),
      title: rec.title,
      input: buildToolInput(rec),
      dynamic: true,
      providerExecuted: true,
    });
    rec.emittedInput = true;
  }

  private emitToolState(rec: ToolCallRecord, chunks: UIMessageChunk[]): void {
    // AI SDK requires a tool-input-available part to exist before any output
    // or error chunk can target the same toolCallId.
    if (!rec.emittedInput || rec.status === "pending" || rec.status === "in_progress") {
      this.emitToolInput(rec, chunks);
    }

    if (rec.status === "completed") {
      rec.settled = true;
      chunks.push({
        type: "tool-output-available",
        toolCallId: rec.toolCallId,
        output: buildToolOutput(rec),
        dynamic: true,
        providerExecuted: true,
      });
    } else if (rec.status === "failed") {
      rec.settled = true;
      chunks.push({
        type: "tool-output-error",
        toolCallId: rec.toolCallId,
        errorText: extractFailureText(rec),
        dynamic: true,
        providerExecuted: true,
      });
    }
  }

  applyUpdate(update: SessionUpdate): UIMessageChunk[] {
    const chunks: UIMessageChunk[] = [];

    switch (update.sessionUpdate) {
      case "agent_message_chunk": {
        const delta = extractContentBlockText(update.content);
        if (!delta) break;
        this.closeReasoning(chunks);
        if (!this.activeTextId) {
          this.activeTextId = this.nextBlockId("text");
          chunks.push({ type: "text-start", id: this.activeTextId });
        }
        chunks.push({
          type: "text-delta",
          id: this.activeTextId,
          delta,
        });
        this.callbacks.onStep?.(null);
        break;
      }

      case "agent_thought_chunk": {
        const delta = extractContentBlockText(update.content);
        if (!delta) break;
        this.closeText(chunks);
        if (!this.activeReasoningId) {
          this.activeReasoningId = this.nextBlockId("reasoning");
          chunks.push({ type: "reasoning-start", id: this.activeReasoningId });
        }
        chunks.push({
          type: "reasoning-delta",
          id: this.activeReasoningId,
          delta,
        });
        this.callbacks.onStep?.("Thinking...");
        break;
      }

      case "tool_call": {
        this.closeText(chunks);
        this.closeReasoning(chunks);
        const rec = this.mergeToolCall(update);
        this.callbacks.onStep?.(rec.title);
        this.emitToolState(rec, chunks);
        break;
      }

      case "tool_call_update": {
        this.closeText(chunks);
        this.closeReasoning(chunks);
        const rec = this.mergeToolCallUpdate(update);
        if (rec.status === "in_progress" || rec.status === "pending") {
          this.callbacks.onStep?.(rec.title);
        }
        this.emitToolState(rec, chunks);
        break;
      }

      case "config_option_update": {
        this.callbacks.onConfigOptions?.(update.configOptions);
        break;
      }

      case "plan": {
        this.callbacks.onPlan?.(mapPlanEntriesToTodos(update.entries));
        break;
      }

      default:
        break;
    }

    return chunks;
  }

  /**
   * Ensures the tool call exists in the stream, then emits a
   * `tool-approval-request` chunk so AiChatView renders the approval card.
   */
  requestPermission(
    approvalId: string,
    toolCall: ToolCallUpdate,
  ): { chunks: UIMessageChunk[]; record: ToolCallRecord } {
    const chunks: UIMessageChunk[] = [];
    this.closeText(chunks);
    this.closeReasoning(chunks);
    const rec = this.mergeToolCallUpdate(toolCall);
    this.emitToolInput(rec, chunks);
    chunks.push({
      type: "tool-approval-request",
      approvalId,
      toolCallId: rec.toolCallId,
    });
    this.callbacks.onStep?.(`Awaiting approval: ${rec.title}`);
    return { chunks, record: rec };
  }

  resolvePermission(
    toolCallId: string,
    outcome: "approved" | "denied",
  ): UIMessageChunk[] {
    const chunks: UIMessageChunk[] = [];
    const rec = this.toolCalls.get(toolCallId);
    if (!rec) return chunks;
    if (outcome === "denied") {
      rec.settled = true;
      chunks.push({
        type: "tool-output-denied",
        toolCallId,
      });
    } else {
      rec.status = "in_progress";
      this.emitToolInput(rec, chunks);
      this.callbacks.onStep?.(rec.title);
    }
    return chunks;
  }

  flush(reason: "end_turn" | "cancelled" | "other" = "end_turn"): UIMessageChunk[] {
    const chunks: UIMessageChunk[] = [];
    this.closeText(chunks);
    this.closeReasoning(chunks);
    for (const rec of this.toolCalls.values()) {
      if (rec.settled || !rec.emittedInput) continue;
      rec.settled = true;
      if (reason === "cancelled") {
        chunks.push({
          type: "tool-output-error",
          toolCallId: rec.toolCallId,
          errorText: "Cancelled",
          dynamic: true,
          providerExecuted: true,
        });
      } else {
        rec.status = "completed";
        chunks.push({
          type: "tool-output-available",
          toolCallId: rec.toolCallId,
          output: buildToolOutput(rec),
          dynamic: true,
          providerExecuted: true,
        });
      }
    }
    this.callbacks.onStep?.(null);
    return chunks;
  }

  private mergeToolCall(tc: ToolCall): ToolCallRecord {
    const rec = this.ensureRecord(tc.toolCallId, tc.title);
    if (tc.title) rec.title = tc.title;
    if (tc.kind != null) rec.kind = tc.kind;
    if (tc.name != null) rec.name = tc.name;
    if (tc.status != null) rec.status = tc.status;
    if (tc.content != null) rec.content = [...tc.content];
    if (tc.locations != null) rec.locations = [...tc.locations];
    if (tc.rawInput !== undefined) rec.rawInput = tc.rawInput;
    if (tc.rawOutput !== undefined) rec.rawOutput = tc.rawOutput;
    rec.parentToolCallId ??= parentToolCallId(tc._meta);
    return rec;
  }

  private mergeToolCallUpdate(update: ToolCallUpdate): ToolCallRecord {
    const rec = this.ensureRecord(update.toolCallId, update.title ?? undefined);
    if (update.title != null && update.title.length > 0) {
      rec.title = update.title;
    }
    if (update.kind != null) rec.kind = update.kind;
    if (update.name != null) rec.name = update.name;
    if (update.status != null) rec.status = update.status;
    if (update.content != null) rec.content = [...update.content];
    if (update.locations != null) rec.locations = [...update.locations];
    if (update.rawInput !== undefined) rec.rawInput = update.rawInput;
    if (update.rawOutput !== undefined) rec.rawOutput = update.rawOutput;
    rec.parentToolCallId ??= parentToolCallId(update._meta);
    return rec;
  }
}

export function isAuthRequiredError(error: unknown): boolean {
  if (error && typeof error === "object") {
    const code = (error as { code?: unknown }).code;
    if (code === ACP_AUTH_REQUIRED_CODE) return true;
  }
  const msg = error instanceof Error ? error.message : String(error ?? "");
  return /\bauth(?:entication)?\s+required\b|\bunauthenticated\b|\bnot\s+authenticated\b|\bplease\s+(?:log\s*in|sign\s*in)\b/i.test(
    msg,
  );
}

export function formatAuthRequiredMessage(opts: {
  agent: Pick<AcpAgentConfig, "name" | "command" | "preset">;
  locationLabel: string;
  isLocal: boolean;
  authMethods?: readonly AuthMethod[];
}): string {
  const agentName = opts.agent.name.trim() || opts.agent.command;
  const where = opts.isLocal
    ? "in a terminal"
    : `on ${opts.locationLabel}`;

  let hint: string | null = null;
  if (opts.agent.preset === "claude-code") {
    hint = `Run \`claude /login\` ${where}, then send your message again.`;
  } else if (opts.agent.preset === "codex") {
    hint = `Run \`codex login\` ${where}, then send your message again.`;
  } else if (opts.agent.preset === "gemini") {
    hint = `Run \`gemini\` ${where} to sign in, then send your message again.`;
  } else if (opts.agent.preset === "opencode") {
    hint = `Authenticate OpenCode ${where}, then send your message again.`;
  }

  const methodsText = (opts.authMethods ?? [])
    .map((m) => (m.description ? `${m.name}: ${m.description}` : m.name))
    .filter(Boolean)
    .join("; ");

  const parts = [`${agentName} requires authentication.`];
  if (hint) parts.push(hint);
  if (methodsText) parts.push(`Supported auth methods: ${methodsText}.`);
  if (!hint && !methodsText) {
    parts.push(`Sign in to ${agentName} ${where}, then try again.`);
  }
  return parts.join(" ");
}

export function formatAcpExitError(
  agent: Pick<AcpAgentConfig, "name" | "command">,
  exit: AcpExit,
): string {
  if (exit.reason?.trim()) {
    return exit.reason.trim();
  }
  const label = agent.name.trim() || agent.command;
  const codeText = exit.code != null ? ` (exit code ${exit.code})` : "";
  const tail = exit.stderrTail.trim();
  return tail
    ? `${label} exited unexpectedly${codeText}.\n${tail}`
    : `${label} exited unexpectedly${codeText}.`;
}

export function formatAcpError(
  error: unknown,
  ctx: {
    agent: Pick<AcpAgentConfig, "name" | "command" | "preset">;
    locationLabel: string;
    isLocal: boolean;
    authMethods?: readonly AuthMethod[];
    exit?: AcpExit | null;
  },
): string {
  if (isAuthRequiredError(error)) {
    return formatAuthRequiredMessage(ctx);
  }
  if (ctx.exit) {
    return formatAcpExitError(ctx.agent, ctx.exit);
  }
  if (error instanceof Error && error.message.trim()) {
    return error.message.trim();
  }
  const str = String(error ?? "").trim();
  return str || `${ctx.agent.name || ctx.agent.command} request failed.`;
}
