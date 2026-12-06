import { ToolInput, ToolOutput, type ToolPart } from "@/components/ai-elements/tool";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import {
  ArrowRight01Icon,
  CheckListIcon,
  Edit02Icon,
  EyeIcon,
  File01Icon,
  FileEditIcon,
  FilePlusIcon,
  Folder01Icon,
  FolderAddIcon,
  FolderOpenIcon,
  GlobalSearchIcon,
  RobotIcon,
  SparklesIcon,
  TerminalIcon,
  ToolsIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { memo } from "react";

const TOOL_META: Record<string, { label: string; icon: typeof File01Icon }> = {
  read_file: { label: "Read", icon: File01Icon },
  list_directory: { label: "List", icon: FolderOpenIcon },
  write_file: { label: "Write", icon: FilePlusIcon },
  create_directory: { label: "Create dir", icon: FolderAddIcon },
  edit: { label: "Edit", icon: FileEditIcon },
  multi_edit: { label: "Edit", icon: Edit02Icon },
  bash_run: { label: "Run", icon: TerminalIcon },
  bash_background: { label: "Spawn", icon: TerminalIcon },
  bash_logs: { label: "Logs", icon: TerminalIcon },
  bash_list: { label: "Jobs", icon: TerminalIcon },
  bash_kill: { label: "Kill", icon: TerminalIcon },
  grep: { label: "Search", icon: GlobalSearchIcon },
  glob: { label: "Glob", icon: Folder01Icon },
  suggest_command: { label: "Suggest", icon: SparklesIcon },
  open_preview: { label: "Preview", icon: EyeIcon },
  run_subagent: { label: "Subagent", icon: RobotIcon },
  todo_write: { label: "Todos", icon: CheckListIcon },
};

const STATUS_DOT: Record<ToolPart["state"], string> = {
  "approval-requested": "bg-amber-500",
  "approval-responded": "bg-muted-foreground/60",
  "input-streaming": "bg-muted-foreground/40",
  "input-available": "bg-amber-500",
  "output-available": "bg-emerald-500/70",
  "output-denied": "bg-amber-500",
  "output-error": "bg-destructive",
};

const STATUS_LABEL: Record<ToolPart["state"], string> = {
  "approval-requested": "awaiting approval",
  "approval-responded": "responded",
  "input-streaming": "preparing",
  "input-available": "running",
  "output-available": "done",
  "output-denied": "denied",
  "output-error": "error",
};

// Tools whose input carries large streaming content; skip rendering input body
// to avoid per-token re-renders while the AI diff tab shows file changes.
const HEAVY_CONTENT_TOOLS = new Set([
  "write_file",
  "edit",
  "multi_edit",
  "run_subagent",
  "todo_write",
]);

function deriveSummary(toolName: string, input: unknown): string | null {
  if (!input || typeof input !== "object") return null;
  const i = input as Record<string, unknown>;
  const str = (k: string) =>
    typeof i[k] === "string" ? (i[k] as string) : null;

  switch (toolName) {
    case "read_file":
    case "write_file":
    case "edit":
    case "multi_edit":
    case "create_directory":
    case "list_directory":
      return str("path");
    case "bash_run":
    case "bash_background":
      return str("command");
    case "bash_logs":
    case "bash_kill":
      return str("id");
    case "grep":
      return str("pattern") ?? str("query");
    case "glob":
      return str("pattern");
    case "suggest_command":
      return str("intent") ?? str("description");
    case "open_preview":
      return str("path") ?? str("url");
    case "run_subagent":
      return str("agent") ?? str("task");
    case "todo_write": {
      const items = Array.isArray(i.todos) ? i.todos : null;
      return items
        ? `${items.length} item${items.length === 1 ? "" : "s"}`
        : null;
    }
    default:
      return null;
  }
}

export type AiToolRowProps = {
  toolName: string;
  state: ToolPart["state"];
  input?: unknown;
  output?: unknown;
  errorText?: string;
  defaultOpen?: boolean;
};

function AiToolRowImpl({
  toolName,
  state,
  input,
  output,
  errorText,
  defaultOpen,
}: AiToolRowProps) {
  const meta = TOOL_META[toolName];
  const Icon = meta?.icon ?? ToolsIcon;
  const label = meta?.label ?? toolName;
  const summary = deriveSummary(toolName, input);
  const isError = state === "output-error";
  const isDenied = state === "output-denied";
  const isRunning = state === "input-streaming" || state === "input-available";
  const isHeavy = HEAVY_CONTENT_TOOLS.has(toolName);
  const showInputBody = !isHeavy && Boolean(input);
  const showOutputBody = !isHeavy && output !== undefined;
  const hasDetails = showInputBody || showOutputBody || Boolean(errorText);

  return (
    <Collapsible
      defaultOpen={defaultOpen ?? isError}
      className="group/tool not-prose w-full"
    >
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
        <span className="shrink-0 text-[13px] font-medium text-foreground">
          {label}
        </span>
        {summary ? (
          <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-muted-foreground">
            {summary}
          </span>
        ) : (
          <span className="flex-1" />
        )}
        <ToolStatusBadge
          state={state}
          isRunning={isRunning}
          isError={isError}
          isDenied={isDenied}
        />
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
            {showInputBody ? (
              <ToolInput toolName={toolName} input={input} />
            ) : null}
            {showOutputBody || errorText ? (
              <ToolOutput
                toolName={toolName}
                output={showOutputBody ? output : undefined}
                errorText={errorText}
              />
            ) : null}
          </div>
        </CollapsibleContent>
      ) : null}
    </Collapsible>
  );
}

function ToolStatusBadge({
  state,
  isRunning,
  isError,
  isDenied,
}: {
  state: ToolPart["state"];
  isRunning: boolean;
  isError: boolean;
  isDenied: boolean;
}) {
  if (isRunning) {
    return (
      <span
        className="flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground"
        title={STATUS_LABEL[state]}
      >
        <Spinner className="size-3" />
      </span>
    );
  }
  if (isError) {
    return (
      <span className="flex shrink-0 items-center gap-1.5 text-[11px] font-medium text-destructive">
        <span className="size-1.5 rounded-full bg-destructive" />
        Failed
      </span>
    );
  }
  if (isDenied) {
    return (
      <span className="flex shrink-0 items-center gap-1.5 text-[11px] text-muted-foreground">
        <span className="size-1.5 rounded-full bg-amber-500" />
        Denied
      </span>
    );
  }
  return (
    <span
      className={cn("size-1.5 shrink-0 rounded-full", STATUS_DOT[state])}
      title={STATUS_LABEL[state]}
    />
  );
}

export const AiToolRow = memo(AiToolRowImpl, (a, b) => {
  if (a.toolName !== b.toolName || a.state !== b.state) return false;
  if (a.errorText !== b.errorText) return false;
  if (a.output !== b.output) return false;
  if (a.defaultOpen !== b.defaultOpen) return false;
  if (HEAVY_CONTENT_TOOLS.has(a.toolName)) {
    return (
      deriveSummary(a.toolName, a.input) === deriveSummary(b.toolName, b.input)
    );
  }
  return a.input === b.input;
});
