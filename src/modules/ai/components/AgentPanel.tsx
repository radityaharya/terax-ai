import {
  Context,
  ContextContent,
  ContextContentBody,
  ContextContentFooter,
  ContextContentHeader,
  ContextTrigger,
} from "@/components/ai-elements/context";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { acpAgentIdForSelection, isAcpModelId } from "@/modules/acp/modelId";
import { useAcpSessionConfig } from "@/modules/acp/sessionConfig";
import { usePreferencesStore } from "@/modules/settings/preferences";
import { type UIMessage, useChat } from "@ai-sdk/react";
import {
  Add01Icon,
  AlertCircleIcon,
  ArrowDown01Icon,
  Cancel01Icon,
  Delete02Icon,
  FilterIcon,
  Key01Icon,
  TerminalIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useMemo } from "react";
import {
  computeCost,
  endpointIdForSelection,
  getModelContextLimit,
  modelIdForSelection,
} from "../config";
import { useEndpointCatalog } from "../lib/endpointCatalog";
import type { SessionMeta } from "../lib/sessions";
import { getOrCreateChat } from "../store/chatRuntime";
import { useChatStore } from "../store/chatStore";
import { usePlanStore } from "../store/planStore";
import { AgentComposer } from "./AgentComposer";
import { AiChatView } from "./AiChat";
import { PlanDiffReview } from "./PlanDiffReview";
import { TodoStrip } from "./TodoStrip";

const SUGGESTIONS = [
  {
    label: "Explain the last error",
    hint: "Read the terminal buffer",
    icon: AlertCircleIcon,
    text: "Explain the last error in the terminal.",
  },
  {
    label: "Generate a command",
    hint: "Tell me what you want to do",
    icon: TerminalIcon,
    text: "Give me a command to ",
  },
  {
    label: "Summarize buffer",
    hint: "Recap recent activity",
    icon: FilterIcon,
    text: "Summarize what just happened in the terminal.",
  },
];

type AgentPanelProps = {
  hasComposer: boolean;
  onConnect: () => void;
};

export function AgentPanel({ hasComposer, onConnect }: AgentPanelProps) {
  const closePanel = useChatStore((s) => s.closePanel);
  const sessionId = useChatStore((s) => s.activeSessionId);
  const selectedModelId = useChatStore((s) => s.selectedModelId);
  // Present while the agent is up; when it exits this flips and we boot it again.
  const agentLive = useAcpSessionConfig((s) =>
    sessionId ? sessionId in s.bySession : false,
  );

  // Boot the coding agent while the user types, not after they hit send.
  useEffect(() => {
    const agentId = acpAgentIdForSelection(selectedModelId);
    if (!hasComposer || !sessionId || !agentId || agentLive) return;
    const timer = window.setTimeout(() => {
      void import("@/modules/acp/client").then(({ prewarmAcpSession }) =>
        prewarmAcpSession({
          chatSessionId: sessionId,
          agentId,
          getCwd: () => useChatStore.getState().live.getCwd(),
          getWorkspaceRoot: () => useChatStore.getState().live.getWorkspaceRoot(),
        }),
      );
    }, 300);
    return () => window.clearTimeout(timer);
  }, [hasComposer, sessionId, selectedModelId, agentLive]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const target = e.target as HTMLElement | null;
      if (!target?.closest("[data-agent-panel]")) return;
      if (target.tagName === "INPUT" || target.tagName === "TEXTAREA") return;
      closePanel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [closePanel]);

  return (
    <div
      data-agent-panel
      className="relative flex h-full min-h-0 flex-col overflow-hidden bg-background text-[13px]"
    >
      {!hasComposer ? (
        <>
          <Header step={null} isBusy={false} onClose={closePanel} />
          <ConnectState onConnect={onConnect} />
        </>
      ) : sessionId ? (
        <Body sessionId={sessionId} onClose={closePanel} />
      ) : (
        <>
          <Header step={null} isBusy={false} onClose={closePanel} />
          <div className="flex flex-1 items-center justify-center gap-2 text-[12px] text-muted-foreground">
            <Spinner className="size-3.5" />
            <span>Loading sessions...</span>
          </div>
        </>
      )}
      <PlanDiffReview />
    </div>
  );
}

function ConnectState({ onConnect }: { onConnect: () => void }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
      <div className="flex size-8 items-center justify-center rounded-lg border border-border bg-muted text-muted-foreground">
        <HugeiconsIcon icon={Key01Icon} size={16} strokeWidth={1.75} />
      </div>
      <div className="space-y-1">
        <p className="text-[14px] font-medium text-foreground">
          Connect a provider or coding agent
        </p>
        <p className="max-w-[18rem] text-[12px] leading-relaxed text-muted-foreground">
          Add an OpenAI-compatible endpoint, a local model, or a coding agent.
          API keys stay in your OS keychain.
        </p>
      </div>
      <Button
        variant="secondary"
        size="sm"
        className="mt-1 h-8 rounded-md px-3 text-[12px]"
        onClick={onConnect}
      >
        Connect provider
      </Button>
    </div>
  );
}

function Body({
  sessionId,
  onClose,
}: {
  sessionId: string;
  onClose: () => void;
}) {
  const focusInput = useChatStore((s) => s.focusInput);
  const step = useChatStore((s) => s.agentMeta.step);

  const chat = useMemo(() => getOrCreateChat(sessionId), [sessionId]);
  const helpers = useChat<UIMessage>({ chat });
  const isBusy =
    helpers.status === "submitted" || helpers.status === "streaming";

  return (
    <>
      <Header
        step={step}
        isBusy={isBusy}
        onClose={onClose}
        messages={helpers.messages}
      />

      <PlanModeStrip />

      <div className="flex min-h-0 flex-1 flex-col">
        {helpers.messages.length === 0 ? (
          <EmptyState onPick={focusInput} />
        ) : (
          <div className="flex min-h-0 flex-1 flex-col [&_.text-sm]:text-[13px] [&_p]:leading-relaxed">
            <AiChatView
              messages={helpers.messages}
              status={helpers.status}
              error={helpers.error}
              clearError={helpers.clearError}
              addToolApprovalResponse={helpers.addToolApprovalResponse}
              stop={helpers.stop}
            />
          </div>
        )}
      </div>

      <TodoStrip sessionId={sessionId} />
      <AgentComposer />
    </>
  );
}

function PlanModeStrip() {
  const active = usePlanStore((s) => s.active);
  const queueLen = usePlanStore((s) => s.queue.length);
  const disable = usePlanStore((s) => s.disable);
  if (!active) return null;
  return (
    <div className="flex shrink-0 items-center gap-2 border-b border-border bg-muted/50 px-3 py-1.5 text-[12px]">
      <span className="size-1.5 shrink-0 rounded-full bg-amber-500" />
      <span className="font-medium text-foreground">Plan mode</span>
      <span className="text-muted-foreground">
        {queueLen > 0 ? `· ${queueLen} queued` : "· no edits queued"}
      </span>
      <span className="flex-1" />
      <button
        type="button"
        onClick={() => disable()}
        className="h-6 rounded-md px-2 text-[12px] text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground"
      >
        Exit
      </button>
    </div>
  );
}

function Header({
  step,
  isBusy,
  onClose,
  messages,
}: {
  step: string | null;
  isBusy: boolean;
  onClose: () => void;
  messages?: UIMessage[];
}) {
  const newSession = useChatStore((s) => s.newSession);
  const hasSession = useChatStore((s) => s.activeSessionId !== null);
  const selectedModelId = useChatStore((s) => s.selectedModelId);

  return (
    <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border px-3">
      <div className="flex min-w-0 items-center gap-2">
        <span className="text-[13px] font-semibold text-foreground">Agent</span>
        {messages !== undefined && !isAcpModelId(selectedModelId) ? (
          <ContextIndicator messages={messages} />
        ) : null}
        {isBusy ? (
          <span className="flex min-w-0 items-center gap-1.5 text-[12px] text-muted-foreground">
            <Spinner className="size-3.5 shrink-0" />
            <span className="max-w-28 truncate">{step ?? "Thinking..."}</span>
          </span>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        {hasSession ? <SessionPicker /> : null}
        {hasSession ? (
          <Button
            type="button"
            size="icon"
            variant="ghost"
            onClick={() => newSession()}
            className="size-7 rounded-md text-muted-foreground hover:bg-accent/60 hover:text-foreground"
            aria-label="New chat"
            title="New chat"
          >
            <HugeiconsIcon icon={Add01Icon} size={15} strokeWidth={1.75} />
          </Button>
        ) : null}
        <Button
          type="button"
          size="icon"
          variant="ghost"
          onClick={onClose}
          className="size-7 rounded-md text-muted-foreground hover:bg-accent/60 hover:text-foreground"
          aria-label="Close"
          title="Close"
        >
          <HugeiconsIcon icon={Cancel01Icon} size={15} strokeWidth={1.75} />
        </Button>
      </div>
    </div>
  );
}

function estimateTokens(messages: UIMessage[]): number {
  let chars = 0;
  for (const m of messages) {
    for (const p of m.parts) {
      if (p.type === "text") {
        chars += (p as { text?: string }).text?.length ?? 0;
      } else if (p.type === "reasoning") {
        chars += (p as { text?: string }).text?.length ?? 0;
      } else if (typeof p.type === "string" && p.type.startsWith("tool-")) {
        const tp = p as unknown as { input?: unknown; output?: unknown };
        if (tp.input) chars += JSON.stringify(tp.input).length;
        if (tp.output) chars += JSON.stringify(tp.output).length;
      }
    }
  }
  return Math.ceil(chars / 4);
}

function formatTokens(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`;
  return `${(n / 1_000_000).toFixed(2)}M`;
}

function ContextIndicator({ messages }: { messages: UIMessage[] }) {
  const selectedModelId = useChatStore((s) => s.selectedModelId);
  const tokens = useChatStore((s) => s.agentMeta.tokens);
  const lastInput = useChatStore((s) => s.agentMeta.lastInputTokens);
  const lastCached = useChatStore((s) => s.agentMeta.lastCachedTokens);
  const estimated = useMemo(() => estimateTokens(messages), [messages]);
  const used = lastInput > 0 ? lastInput : estimated;
  const reported = tokens.inputTokens + tokens.outputTokens;
  const endpoints = usePreferencesStore((s) => s.customEndpoints);
  const catalog = useEndpointCatalog((s) => s.entries);
  const endpointId = endpointIdForSelection(selectedModelId);
  const endpoint = endpoints.find((e) => e.id === endpointId);
  const selectedModelIdForEndpoint = modelIdForSelection(selectedModelId);
  const catalogModel = catalog[endpointId]?.models.find(
    (m) => m.id === selectedModelIdForEndpoint,
  );
  const max = getModelContextLimit(
    selectedModelId,
    endpoints,
    catalogModel?.contextLimit,
  );
  const modelLabel =
    selectedModelIdForEndpoint || endpoint?.name || "No model selected";
  const cost = computeCost(catalogModel?.pricing ?? null, tokens);
  const cacheRate =
    tokens.inputTokens > 0
      ? Math.round((tokens.cachedInputTokens / tokens.inputTokens) * 100)
      : 0;

  return (
    <Context usedTokens={used} maxTokens={max}>
      <ContextTrigger className="h-7 gap-1 rounded-md px-1.5 text-[11px] hover:bg-accent/60" />
      <ContextContent className="w-64 rounded-lg border border-border bg-popover text-[12px] shadow-lg ring-0">
        <ContextContentHeader />
        <ContextContentBody className="space-y-1 text-[12px]">
          <div className="flex items-center justify-between gap-2 text-muted-foreground">
            <span>Model</span>
            <span className="truncate font-mono text-[11px] text-foreground">
              {modelLabel}
            </span>
          </div>
          <div className="flex items-center justify-between text-muted-foreground">
            <span>{lastInput > 0 ? "Last request" : "Estimated context"}</span>
            <span className="font-mono text-[11px] text-foreground">
              {formatTokens(used)}
            </span>
          </div>
          {lastCached > 0 && (
            <div className="flex items-center justify-between text-muted-foreground">
              <span>Of which cached</span>
              <span className="font-mono text-[11px] text-foreground">
                {formatTokens(lastCached)}
              </span>
            </div>
          )}
          {reported > 0 && (
            <>
              <div className="pt-1 flex items-center justify-between text-muted-foreground">
                <span>Session input</span>
                <span className="font-mono text-[11px] text-foreground">
                  {formatTokens(tokens.inputTokens)}
                </span>
              </div>
              <div className="flex items-center justify-between text-muted-foreground">
                <span>Session output</span>
                <span className="font-mono text-[11px] text-foreground">
                  {formatTokens(tokens.outputTokens)}
                </span>
              </div>
              {tokens.cachedInputTokens > 0 && (
                <div className="flex items-center justify-between text-muted-foreground">
                  <span>Cache hit</span>
                  <span className="font-mono text-[11px] text-foreground">
                    {cacheRate}%
                  </span>
                </div>
              )}
              {cost != null && (
                <div className="flex items-center justify-between text-muted-foreground">
                  <span>Session cost</span>
                  <span className="font-mono text-[11px] text-foreground">
                    ${cost.toFixed(cost < 0.01 ? 4 : cost < 1 ? 3 : 2)}
                  </span>
                </div>
              )}
            </>
          )}
          <div className="flex items-center justify-between text-muted-foreground">
            <span>Window</span>
            <span className="font-mono text-[11px] text-foreground">
              {formatTokens(max)}
            </span>
          </div>
        </ContextContentBody>
        <ContextContentFooter className="bg-muted/50">
          <span className="text-[11px] text-muted-foreground">
            {lastInput > 0
              ? "Last request reflects current context size; session totals are cumulative."
              : "Token count is approximate (chars / 4)."}
          </span>
        </ContextContentFooter>
      </ContextContent>
    </Context>
  );
}

function SessionPicker() {
  const sessions = useChatStore((s) => s.sessions);
  const activeId = useChatStore((s) => s.activeSessionId);
  const switchSession = useChatStore((s) => s.switchSession);
  const newSession = useChatStore((s) => s.newSession);
  const deleteSession = useChatStore((s) => s.deleteSession);

  const active = sessions.find((s) => s.id === activeId) ?? null;
  if (!active) return null;

  const sorted = [...sessions].sort((a, b) => b.updatedAt - a.updatedAt);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className={cn(
            "flex h-7 min-w-0 max-w-44 items-center gap-1 rounded-md px-2",
            "text-[12px] text-muted-foreground transition-colors",
            "hover:bg-accent/60 hover:text-foreground",
            "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
          )}
          title="Switch session"
        >
          <span className="truncate">{active.title || "New chat"}</span>
          <HugeiconsIcon
            icon={ArrowDown01Icon}
            size={13}
            strokeWidth={1.75}
            className="shrink-0 text-muted-foreground"
          />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="min-w-56 rounded-lg border border-border bg-popover p-1 shadow-lg ring-0"
      >
        <DropdownMenuItem
          onSelect={() => newSession()}
          className="h-7 gap-2 rounded-md px-2 py-0 text-[13px] font-normal focus:bg-accent/60"
        >
          <HugeiconsIcon
            icon={Add01Icon}
            size={14}
            strokeWidth={1.75}
            className="text-muted-foreground"
          />
          New session
        </DropdownMenuItem>
        {sorted.length > 0 ? (
          <DropdownMenuSeparator className="my-1 bg-border" />
        ) : null}
        {sorted.map((s) => (
          <SessionRow
            key={s.id}
            session={s}
            active={s.id === activeId}
            onSelect={() => switchSession(s.id)}
            onDelete={() => deleteSession(s.id)}
          />
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function SessionRow({
  session,
  active,
  onSelect,
  onDelete,
}: {
  session: SessionMeta;
  active: boolean;
  onSelect: () => void;
  onDelete: () => void;
}) {
  return (
    <DropdownMenuItem
      onSelect={(e) => {
        const target = e.target as HTMLElement | null;
        if (target?.closest("[data-session-delete]")) {
          e.preventDefault();
          return;
        }
        onSelect();
      }}
      className={cn(
        "group flex h-7 items-center justify-between gap-2 rounded-md px-2 py-0 text-[13px] font-normal focus:bg-accent/60",
        active && "bg-accent",
      )}
    >
      <span className="min-w-0 flex-1 truncate">
        {session.title || "New chat"}
      </span>
      <button
        type="button"
        data-session-delete
        onClick={(e) => {
          e.stopPropagation();
          onDelete();
        }}
        title="Delete session"
        aria-label="Delete session"
        className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground opacity-0 transition-opacity hover:bg-destructive/10 hover:text-destructive group-hover:opacity-100"
      >
        <HugeiconsIcon icon={Delete02Icon} size={13} strokeWidth={1.75} />
      </button>
    </DropdownMenuItem>
  );
}

function EmptyState({ onPick }: { onPick: (text: string) => void }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center px-6 py-8">
      <div className="flex w-full max-w-[20rem] flex-col items-center text-center">
        <p className="text-[14px] font-medium text-muted-foreground">
          Ask Terax anything
        </p>
        <p className="mt-1 text-[12px] text-muted-foreground/80">
          Sees your active terminal and workspace.
        </p>
        <div className="mt-5 flex w-full flex-col gap-0.5">
          {SUGGESTIONS.map((s) => (
            <button
              key={s.label}
              type="button"
              onClick={() => onPick(s.text)}
              title={s.hint}
              className={cn(
                "group flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[13px]",
                "text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground",
                "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
              )}
            >
              <HugeiconsIcon
                icon={s.icon}
                size={14}
                strokeWidth={1.75}
                className="shrink-0 text-muted-foreground group-hover:text-foreground"
              />
              <span className="min-w-0 flex-1 truncate text-foreground/90 group-hover:text-foreground">
                {s.label}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
