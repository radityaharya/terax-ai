import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  type AcpPermissionOption,
  type PendingAcpPermission,
  selectAcpPermission,
  useAcpPermissionsStore,
} from "@/modules/acp/permissions";
import {
  Cancel01Icon,
  Delete02Icon,
  Edit02Icon,
  File01Icon,
  FileEditIcon,
  FilePlusIcon,
  FolderAddIcon,
  GlobalSearchIcon,
  TerminalIcon,
  Tick02Icon,
  ToolsIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import type { ToolUIPart } from "ai";
import { memo } from "react";

type Props = {
  part: Extract<ToolUIPart, { state: "approval-requested" }>;
  toolName: string;
  onRespond: (approved: boolean) => void;
};

const TOOL_META: Record<string, { label: string; icon: typeof FilePlusIcon }> =
  {
    write_file: { label: "Write file", icon: FilePlusIcon },
    edit: { label: "Edit file", icon: FileEditIcon },
    multi_edit: { label: "Edit file (batch)", icon: Edit02Icon },
    create_directory: { label: "Create directory", icon: FolderAddIcon },
    bash_run: { label: "Run shell command", icon: TerminalIcon },
    bash_background: { label: "Spawn background process", icon: TerminalIcon },
  };

const ACP_KIND_ICON: Record<string, typeof ToolsIcon> = {
  read: File01Icon,
  edit: FileEditIcon,
  delete: Delete02Icon,
  move: FileEditIcon,
  search: GlobalSearchIcon,
  execute: TerminalIcon,
  fetch: GlobalSearchIcon,
};

function AiToolApprovalImpl({ part, toolName, onRespond }: Props) {
  const approvalId = part.approval.id;
  const acpPerm = useAcpPermissionsStore((s) => s.pending[approvalId]);

  if (acpPerm) {
    return <AcpPermissionCard permission={acpPerm} />;
  }

  const meta = TOOL_META[toolName];
  const label = meta?.label ?? toolName;
  const Icon = meta?.icon ?? ToolsIcon;
  const input = part.input as Record<string, unknown>;

  return (
    <div className="rounded-lg border border-border bg-card shadow-sm">
      <div className="flex items-center gap-2 border-b border-border/60 px-3 py-2">
        <span className="size-1.5 shrink-0 rounded-full bg-amber-500 terax-attention-pulse" />
        <HugeiconsIcon
          icon={Icon}
          size={13}
          strokeWidth={1.75}
          className="shrink-0 text-muted-foreground"
        />
        <span className="text-[12px] font-medium text-foreground">
          {label}
        </span>
        <span className="ml-auto text-[10px] text-muted-foreground">
          needs approval
        </span>
      </div>

      <div className="px-3 py-2.5">
        <PreviewBlock toolName={toolName} input={input} />
      </div>

      <div className="flex items-center justify-end gap-1.5 border-t border-border/60 px-3 py-2">
        <Button
          size="sm"
          variant="ghost"
          onClick={() => onRespond(false)}
          className="h-7 gap-1.5 rounded-md text-[11px]"
        >
          <HugeiconsIcon icon={Cancel01Icon} size={12} strokeWidth={2} />
          Deny
        </Button>
        <Button
          size="sm"
          variant="default"
          onClick={() => onRespond(true)}
          className="h-7 gap-1.5 rounded-md text-[11px]"
        >
          <HugeiconsIcon icon={Tick02Icon} size={12} strokeWidth={2} />
          Approve
        </Button>
      </div>
    </div>
  );
}

function optionVariant(
  kind: AcpPermissionOption["kind"],
): "default" | "secondary" | "ghost" {
  if (kind === "allow_once") return "default";
  if (kind === "allow_always") return "secondary";
  return "ghost";
}

function AcpPermissionCard({
  permission,
}: {
  permission: PendingAcpPermission;
}) {
  const Icon = (permission.kind && ACP_KIND_ICON[permission.kind]) || ToolsIcon;
  const hasLocations = (permission.locations?.length ?? 0) > 0;
  const hasRawInput =
    permission.rawInput !== undefined && permission.rawInput !== null;

  return (
    <div className="rounded-lg border border-border bg-card shadow-sm">
      <div className="flex items-center gap-2 border-b border-border/60 px-3 py-2">
        <span className="size-1.5 shrink-0 rounded-full bg-amber-500 terax-attention-pulse" />
        <HugeiconsIcon
          icon={Icon}
          size={13}
          strokeWidth={1.75}
          className="shrink-0 text-muted-foreground"
        />
        <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-foreground">
          {permission.title}
        </span>
        <span className="shrink-0 text-[10px] text-muted-foreground">
          needs approval
        </span>
      </div>

      {hasLocations || hasRawInput ? (
        <div className="space-y-1.5 px-3 py-2.5">
          {hasLocations ? (
            <div className="space-y-0.5 font-mono text-[11px] text-muted-foreground">
              {permission.locations?.map((loc, idx) => (
                <div key={`${loc.path}-${loc.line ?? idx}`} className="truncate">
                  {loc.line != null ? `${loc.path}:${loc.line}` : loc.path}
                </div>
              ))}
            </div>
          ) : null}
          {hasRawInput ? (
            <pre className="max-h-40 overflow-auto rounded-md bg-muted/60 p-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap">
              {typeof permission.rawInput === "string"
                ? permission.rawInput
                : JSON.stringify(permission.rawInput, null, 2)}
            </pre>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-end gap-1.5 border-t border-border/60 px-3 py-2">
        {permission.options.map((opt) => {
          const isReject =
            opt.kind === "reject_once" || opt.kind === "reject_always";
          return (
            <Button
              key={opt.optionId}
              size="sm"
              variant={optionVariant(opt.kind)}
              onClick={() =>
                selectAcpPermission(permission.approvalId, opt.optionId)
              }
              className="h-7 gap-1.5 rounded-md text-[11px]"
            >
              <HugeiconsIcon
                icon={isReject ? Cancel01Icon : Tick02Icon}
                size={12}
                strokeWidth={2}
              />
              {opt.name}
            </Button>
          );
        })}
      </div>
    </div>
  );
}

export const AiToolApproval = memo(AiToolApprovalImpl, (a, b) => {
  return (
    a.toolName === b.toolName &&
    a.part.approval.id === b.part.approval.id &&
    a.onRespond === b.onRespond
  );
});

function PreviewBlock({
  toolName,
  input,
}: {
  toolName: string;
  input: Record<string, unknown>;
}) {
  if (toolName === "bash_run" || toolName === "bash_background") {
    const cwd = typeof input.cwd === "string" ? input.cwd : null;
    return (
      <div className="space-y-1.5">
        {cwd && (
          <div className="font-mono text-[10.5px] text-muted-foreground">
            {cwd}
          </div>
        )}
        <pre
          className={cn(
            "max-h-40 overflow-auto rounded-md bg-muted/60 p-2 font-mono text-[11px] leading-relaxed",
          )}
        >
          {String(input.command ?? "")}
        </pre>
      </div>
    );
  }
  if (toolName === "write_file") {
    const content = typeof input.content === "string" ? input.content : "";
    const lines = content ? content.split("\n").length : 0;
    return (
      <div className="space-y-0.5 font-mono text-[11px]">
        <div className="text-muted-foreground">{String(input.path ?? "")}</div>
        <div className="text-[10.5px] text-muted-foreground/80">
          {lines} line{lines === 1 ? "" : "s"} · review in the diff tab
        </div>
      </div>
    );
  }
  if (toolName === "edit") {
    const oldStr = typeof input.old_string === "string" ? input.old_string : "";
    const newStr = typeof input.new_string === "string" ? input.new_string : "";
    const removed = oldStr ? oldStr.split("\n").length : 0;
    const added = newStr ? newStr.split("\n").length : 0;
    return (
      <div className="space-y-0.5 font-mono text-[11px]">
        <div className="text-muted-foreground">
          {String(input.path ?? "")}
          {input.replace_all ? " · replace all" : ""}
        </div>
        <div className="text-[10.5px] text-muted-foreground/80">
          -{removed} / +{added} line{added === 1 && removed === 1 ? "" : "s"} ·
          review in the diff tab
        </div>
      </div>
    );
  }
  if (toolName === "multi_edit") {
    const edits = Array.isArray(input.edits)
      ? (input.edits as Array<{ old_string?: string; new_string?: string }>)
      : [];
    return (
      <div className="space-y-0.5 font-mono text-[11px]">
        <div className="text-muted-foreground">{String(input.path ?? "")}</div>
        <div className="text-[10.5px] text-muted-foreground/80">
          {edits.length} edit{edits.length === 1 ? "" : "s"} · review in the
          diff tab
        </div>
      </div>
    );
  }
  if (toolName === "create_directory") {
    return (
      <div className="font-mono text-[11px] text-muted-foreground">
        {String(input.path ?? "")}
      </div>
    );
  }
  return (
    <pre className="overflow-auto rounded-md bg-muted/60 p-2 font-mono text-[11px] leading-relaxed">
      {JSON.stringify(input, null, 2)}
    </pre>
  );
}
