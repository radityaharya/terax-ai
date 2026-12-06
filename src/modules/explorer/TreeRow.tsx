import { cn } from "@/lib/utils";
import { isPrimaryModifierPressed } from "@/lib/platform";
import {
  ArrowRight01Icon,
  Folder01Icon,
  FolderOpenIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { memo } from "react";
import { InlineInput } from "./InlineInput";
import { explorerGitTextClass } from "./lib/gitStatusColor";
import type { GitStatusCode } from "./lib/gitStatusUtils";
import { FileIcon } from "./FileIcon";

export type SelectModifiers = { shift: boolean; mod: boolean };

export type RowActions = {
  toggle: (path: string) => void;
  beginRename: (path: string) => void;
  commitRename: (newName: string) => void | Promise<void>;
  cancelRename: () => void;
};

export type EntryRowProps = {
  path: string;
  name: string;
  isDir: boolean;
  isExpanded: boolean;
  depth: number;
  actions: RowActions;
  renameInProgress: boolean;
  isSelected: boolean;
  isRenaming: boolean;
  isDropTarget?: boolean;
  /** True when more than one row is selected: rename doesn't generalize to
   * a batch, so double-click-to-rename is disabled while it's active. */
  multiSelectActive?: boolean;
  onOpenFile: (path: string, pin?: boolean) => void;
  onSelectPath: (path: string, modifiers: SelectModifiers) => void;
  gitStatusCode?: GitStatusCode | null;
  gitignored?: boolean;
};

function EntryRowImpl(props: EntryRowProps) {
  const {
    path,
    name,
    isDir,
    isExpanded,
    depth,
    actions,
    renameInProgress,
    isSelected,
    isRenaming,
    isDropTarget = false,
    multiSelectActive = false,
    onOpenFile,
    onSelectPath,
    gitStatusCode,
    gitignored = false,
  } = props;

  const paddingLeft = 8 + depth * 12;

  if (isRenaming) {
    return (
      <div
        className="flex h-7 w-full min-w-0 items-center gap-1.5 rounded-md pr-2 text-[13px]"
        style={{ paddingLeft }}
      >
        <span className="size-3.5 shrink-0" />
        {isDir ? (
          <HugeiconsIcon
            icon={isExpanded ? FolderOpenIcon : Folder01Icon}
            size={15}
            strokeWidth={1.75}
            className="shrink-0 text-muted-foreground"
          />
        ) : (
          <FileIcon name={name} className="size-4 shrink-0" />
        )}
        <InlineInput
          initial={name}
          onCommit={actions.commitRename}
          onCancel={actions.cancelRename}
        />
      </div>
    );
  }

  const handleClick = (e: React.MouseEvent) => {
    if (renameInProgress) return;
    const shift = e.shiftKey;
    const mod = isPrimaryModifierPressed(e);
    if (shift || mod) {
      e.preventDefault();
      onSelectPath(path, { shift, mod });
      return;
    }
    onSelectPath(path, { shift: false, mod: false });
    if (isDir) actions.toggle(path);
    else onOpenFile(path);
  };

  return (
    <button
      type="button"
      data-fs-path={path}
      onClick={handleClick}
      onDoubleClick={() =>
        !isDir && !multiSelectActive && actions.beginRename(path)
      }
      className={cn(
        "group flex h-7 w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-md pr-2 text-left text-[13px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/40",
        isSelected
          ? "bg-accent text-foreground"
          : gitignored
            ? "text-muted-foreground/70 hover:bg-accent/60"
            : "text-foreground/90 hover:bg-accent/60",
        isDropTarget && "bg-accent ring-1 ring-inset ring-ring/60",
      )}
      style={{ paddingLeft }}
    >
      <span className="flex size-3.5 shrink-0 items-center justify-center text-muted-foreground">
        {isDir ? (
          <HugeiconsIcon
            icon={ArrowRight01Icon}
            size={12}
            strokeWidth={2}
            className={cn("transition-transform", isExpanded && "rotate-90")}
          />
        ) : null}
      </span>
      {isDir ? (
        <HugeiconsIcon
          icon={isExpanded ? FolderOpenIcon : Folder01Icon}
          size={15}
          strokeWidth={1.75}
          className="shrink-0 text-muted-foreground"
        />
      ) : (
        <FileIcon name={name} className="size-4 shrink-0" />
      )}
      <span
        className={cn(
          "min-w-0 flex-1 truncate",
          !isSelected &&
            !gitignored &&
            gitStatusCode &&
            explorerGitTextClass(gitStatusCode),
        )}
      >
        {name}
      </span>
    </button>
  );
}

export const EntryRow = memo(EntryRowImpl);

export type PendingRowProps = {
  depth: number;
  kind: "file" | "dir";
  onCommit: (name: string) => void | Promise<void>;
  onCancel: () => void;
};

export function PendingRow({
  depth,
  kind,
  onCommit,
  onCancel,
}: PendingRowProps) {
  return (
    <div
      className="flex h-7 w-full min-w-0 items-center gap-1.5 rounded-md pr-2 text-[13px]"
      style={{ paddingLeft: 8 + depth * 12 }}
    >
      <span className="size-3.5 shrink-0" />
      {kind === "dir" ? (
        <HugeiconsIcon
          icon={Folder01Icon}
          size={15}
          strokeWidth={1.75}
          className="shrink-0 text-muted-foreground"
        />
      ) : (
        <FileIcon name="untitled" className="size-4 shrink-0 opacity-70" />
      )}
      <InlineInput
        initial=""
        placeholder={kind === "dir" ? "New folder" : "New file"}
        onCommit={onCommit}
        onCancel={onCancel}
      />
    </div>
  );
}

export function StatusRow({
  depth,
  message,
  tone,
}: {
  depth: number;
  message: string;
  tone: "muted" | "error";
}) {
  return (
    <div
      className={cn(
        "h-7 truncate pr-2 text-xs leading-7",
        tone === "error" ? "text-destructive" : "text-muted-foreground",
      )}
      style={{ paddingLeft: 8 + depth * 12 + 18 }}
    >
      {message}
    </div>
  );
}
