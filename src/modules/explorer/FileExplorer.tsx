import {
  PanelEmpty,
  PanelHeader,
  PanelIconButton,
  PanelLoading,
  PanelNotice,
} from "@/components/panel";
import { Button } from "@/components/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  FileAddIcon,
  Folder01Icon,
  FolderAddIcon,
  MoreHorizontalIcon,
  PinIcon,
  Refresh01Icon,
  Search01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { IS_MAC } from "@/lib/platform";
import { cn } from "@/lib/utils";
import { ExplorerSearch, type ExplorerSearchHandle } from "./ExplorerSearch";
import {
  EntryRow,
  PendingRow,
  StatusRow,
  type RowActions,
  type SelectModifiers,
} from "./TreeRow";
import { InlineInput } from "./InlineInput";
import {
  copyToClipboard,
  relativePath,
  revealInFinder,
} from "./lib/contextActions";
import { FileIcon } from "./FileIcon";
import {
  isPasteShortcut,
  pasteClipboardFiles,
  pasteTargetDir,
  parentDir as parentOf,
} from "./lib/clipboardPaste";
import { useWorkspaceEnvStore } from "@/modules/workspace";
import { COMPACT_CONTENT, COMPACT_ITEM } from "./lib/menuItemClass";
import { useExplorerDnd } from "./lib/useExplorerDnd";
import { useExplorerFileDrop } from "./lib/useExplorerFileDrop";
import { useFileTree } from "./lib/useFileTree";
import { useGitStatus } from "./lib/useGitStatus";
import type { GitStatusCode } from "./lib/gitStatusUtils";
import { useGlobalShortcuts } from "@/modules/shortcuts";
import { usePreferencesStore } from "@/modules/settings/preferences";
import type { GitStatusSnapshot } from "@/modules/ai/lib/native";
import type { TerminalPathDropTarget } from "@/modules/terminal";

export type FileExplorerHandle = {
  focus: () => void;
  isFocused: () => boolean;
  focusSearch: () => void;
};

type Props = {
  rootPath: string | null;
  /**
   * When set, the explorer ignores `rootPath` and shows this root instead.
   * Driven by the explorer pin (hybrid follow + pin model).
   */
  pinnedRoot?: string | null;
  /** Host chip shown next to the root when following/pinned to a remote. */
  hostLabel?: string | null;
  pinned?: boolean;
  onTogglePin?: () => void;
  activeFilePath?: string | null;
  onOpenFile: (path: string, pin?: boolean) => void;
  onPathRenamed?: (from: string, to: string) => void;
  onPathsDeleted?: (paths: string[]) => void;
  canReplacePath?: (path: string) => boolean;
  onRevealInTerminal?: (path: string) => void;
  onOpenInSourceControl?: (path: string) => void;
  onOpenGitHistory?: (path: string) => void;
  onAttachToAgent?: (path: string) => void;
  pathDropTarget?: TerminalPathDropTarget;
  gitStatus?: GitStatusSnapshot | null;
  /**
   * The explorer is on screen (default true). It stays mounted when the sidebar
   * collapses to keep its tree and selection, but while hidden it holds no fs
   * watchers or drop listener and does no reloads; showing it resyncs once.
   */
  visible?: boolean;
};

type Row =
  | {
      kind: "entry";
      key: string;
      path: string;
      name: string;
      isDir: boolean;
      isExpanded: boolean;
      depth: number;
      gitignored: boolean;
      gitStatusCode: GitStatusCode | null;
    }
  | {
      kind: "rename";
      key: string;
      path: string;
      name: string;
      isDir: boolean;
      depth: number;
      gitignored: boolean;
      gitStatusCode: GitStatusCode | null;
    }
  | { kind: "pending"; key: string; depth: number; pendingKind: "file" | "dir" }
  | {
      kind: "status";
      key: string;
      depth: number;
      tone: "muted" | "error";
      message: string;
    };

const ROW_HEIGHT = 28;
const PASTE_HINT = IS_MAC ? "⌘V" : "Ctrl+V";
const OVERSCAN = 8;

function basename(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : path;
}

function buildRows(
  rootPath: string,
  tree: ReturnType<typeof useFileTree>,
  lookup: (path: string) => GitStatusCode | null,
): { rows: Row[]; entryIndexByPath: Map<string, number> } {
  const rows: Row[] = [];
  const entryIndexByPath = new Map<string, number>();

  const walk = (parent: string, depth: number, parentIgnored: boolean) => {
    const node = tree.nodes[parent];
    if (!node || node.status !== "loaded") return;
    for (const entry of node.entries) {
      const path = tree.joinPath(parent, entry.name);
      const isDir = entry.kind === "dir";
      const expanded = isDir && tree.expanded.has(path);
      const isRenaming = tree.renaming === path;
      const gitignored = parentIgnored || entry.gitignored;
      const gitStatusCode = gitignored ? null : lookup(path);
      if (isRenaming) {
        rows.push({
          kind: "rename",
          key: `rename:${path}`,
          path,
          name: entry.name,
          isDir,
          depth,
          gitignored,
          gitStatusCode,
        });
      } else {
        entryIndexByPath.set(path, rows.length);
        rows.push({
          kind: "entry",
          key: path,
          path,
          name: entry.name,
          isDir,
          isExpanded: expanded,
          depth,
          gitignored,
          gitStatusCode,
        });
      }
      if (isDir && expanded) {
        const child = tree.nodes[path];
        if (tree.pendingCreate?.parentPath === path) {
          rows.push({
            kind: "pending",
            key: `pending:${path}`,
            depth: depth + 1,
            pendingKind: tree.pendingCreate.kind,
          });
        }
        if (child?.status === "loading") {
          rows.push({
            kind: "status",
            key: `loading:${path}`,
            depth: depth + 1,
            tone: "muted",
            message: "Loading…",
          });
        } else if (child?.status === "error") {
          rows.push({
            kind: "status",
            key: `error:${path}`,
            depth: depth + 1,
            tone: "error",
            message: child.message,
          });
        } else if (child?.status === "loaded") {
          walk(path, depth + 1, gitignored);
        }
      }
    }
  };

  walk(rootPath, 0, false);
  return { rows, entryIndexByPath };
}

export const FileExplorer = memo(
  forwardRef<FileExplorerHandle, Props>(function FileExplorer(
    {
      rootPath,
      pinnedRoot,
      hostLabel,
      pinned,
      onTogglePin,
      activeFilePath,
      onOpenFile,
      onPathRenamed,
      onPathsDeleted,
      canReplacePath,
      onRevealInTerminal,
      onOpenInSourceControl,
      onOpenGitHistory,
      onAttachToAgent,
      pathDropTarget,
      gitStatus,
      visible = true,
    },
    ref,
  ) {
    // Pinned root wins over the followed (active-tab) root.
    const effectiveRoot = pinned ?? false ? (pinnedRoot ?? rootPath) : rootPath;
    const tree = useFileTree(effectiveRoot, {
      onPathRenamed,
      onPathsDeleted,
      canReplacePath,
      active: visible,
    });
    const gitDecorations = usePreferencesStore((s) => s.explorerGitDecorations);
    const { lookup: lookupGitStatus } = useGitStatus(
      effectiveRoot,
      gitDecorations ? gitStatus : null,
      gitDecorations,
    );
    const [selectedPaths, setSelectedPaths] = useState<Set<string>>(
      () => new Set(),
    );
    const [anchorPath, setAnchorPath] = useState<string | null>(null);
    const workspace = useWorkspaceEnvStore((s) => s.env);
    const pasteBusyRef = useRef(false);
    const pasteScopeRef = useRef({ rootPath: effectiveRoot, workspace });
    const [pastedSelection, setPastedSelection] = useState<{
      scope: typeof pasteScopeRef.current;
      paths: string[];
    } | null>(null);
    useLayoutEffect(() => {
      pasteScopeRef.current = { rootPath: effectiveRoot, workspace };
      return () => {
        pasteScopeRef.current = { rootPath: null, workspace };
      };
    }, [effectiveRoot, workspace]);
    const selectedPathsRef = useRef(selectedPaths);
    useLayoutEffect(() => {
      selectedPathsRef.current = selectedPaths;
    }, [selectedPaths]);
    const anchorPathRef = useRef(anchorPath);
    useLayoutEffect(() => {
      anchorPathRef.current = anchorPath;
    }, [anchorPath]);
    const [isSearchOpen, setIsSearchOpen] = useState(false);
    const [isSearchActive, setIsSearchActive] = useState(false);
    const searchRef = useRef<ExplorerSearchHandle>(null);
    const containerRef = useRef<HTMLDivElement>(null);
    const scrollRef = useRef<HTMLDivElement>(null);

    const { rows, entryIndexByPath } = useMemo(() => {
      if (!effectiveRoot)
        return {
          rows: [] as Row[],
          entryIndexByPath: new Map<string, number>(),
        };
      return buildRows(effectiveRoot, tree, lookupGitStatus);
      // `tree` is intentionally omitted: its identity changes every render, but
      // the listed fields are the only inputs buildRows actually reads.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [
      effectiveRoot,
      tree.nodes,
      tree.expanded,
      tree.renaming,
      tree.pendingCreate,
      lookupGitStatus,
    ]);

    const rowActions = useMemo<RowActions>(
      () => ({
        toggle: tree.toggle,
        beginRename: tree.beginRename,
        commitRename: tree.commitRename,
        cancelRename: tree.cancelRename,
      }),
      [tree.toggle, tree.beginRename, tree.commitRename, tree.cancelRename],
    );
    const renameInProgress =
      tree.renaming !== null || tree.pendingCreate !== null;

    const [menuTarget, setMenuTarget] = useState<{
      path: string;
      name: string;
      isDir: boolean;
    } | null>(null);
    const [deleteConfirm, setDeleteConfirm] = useState(false);
    const [menuIsBatch, setMenuIsBatch] = useState(false);
    // Bumped on every right-click so the menu content remounts and the popper
    // re-anchors to the new cursor (floating-ui won't reposition on an anchor
    // change alone, only on scroll/resize).
    const [menuNonce, setMenuNonce] = useState(0);

    const entryPaths = useMemo<string[]>(() => {
      const out: string[] = [];
      for (const row of rows) if (row.kind === "entry") out.push(row.path);
      return out;
    }, [rows]);
    const entryPathsRef = useRef(entryPaths);
    useLayoutEffect(() => {
      entryPathsRef.current = entryPaths;
    }, [entryPaths]);

    const collapseSelectionTo = useCallback((path: string) => {
      setSelectedPaths(new Set([path]));
      setAnchorPath(path);
    }, []);

    const getSelectedPaths = useCallback(() => selectedPathsRef.current, []);

    // Stable identity (reads fresh state off refs) so the memoized EntryRow
    // doesn't re-render on every selection change.
    const handleEntrySelect = useCallback(
      (path: string, modifiers: SelectModifiers) => {
        if (modifiers.shift) {
          const paths = entryPathsRef.current;
          const anchor = anchorPathRef.current ?? path;
          const anchorIdx = paths.indexOf(anchor);
          const idx = paths.indexOf(path);
          if (anchorIdx === -1 || idx === -1) {
            collapseSelectionTo(path);
            return;
          }
          const [lo, hi] =
            anchorIdx <= idx ? [anchorIdx, idx] : [idx, anchorIdx];
          setSelectedPaths(new Set(paths.slice(lo, hi + 1)));
          if (anchorPathRef.current === null) setAnchorPath(anchor);
          return;
        }
        if (modifiers.mod) {
          setSelectedPaths((curr) => {
            const next = new Set(curr);
            if (next.has(path)) next.delete(path);
            else next.add(path);
            return next;
          });
          setAnchorPath(path);
          return;
        }
        collapseSelectionTo(path);
      },
      [collapseSelectionTo],
    );

    const isDirAt = useCallback(
      (path: string): boolean | undefined => {
        const idx = entryIndexByPath.get(path);
        const row = idx !== undefined ? rows[idx] : undefined;
        return row?.kind === "entry" ? row.isDir : undefined;
      },
      [entryIndexByPath, rows],
    );
    const dnd = useExplorerDnd({
      rootPath: effectiveRoot ?? "",
      isDir: isDirAt,
      onMove: tree.movePaths,
      getSelectedPaths,
      collapseSelectionTo,
      pathDropTarget,
    });

    const fileDrop = useExplorerFileDrop({
      rootPath: effectiveRoot,
      enabled: visible,
      isDir: isDirAt,
      onCopied: tree.refresh,
    });

    const dropTargetDir = dnd.dropTargetDir ?? fileDrop.externalTargetDir;
    const rootIsDropTarget =
      dropTargetDir != null && dropTargetDir === effectiveRoot;
    useEffect(() => {
      if (!dropTargetDir || dropTargetDir === effectiveRoot) return;
      if (tree.expanded.has(dropTargetDir)) return;
      const id = window.setTimeout(() => tree.expand(dropTargetDir), 700);
      return () => window.clearTimeout(id);
    }, [dropTargetDir, effectiveRoot, tree.expanded, tree.expand]);

    const pasteInto = useCallback(
      async (destDir: string) => {
        if (!effectiveRoot || pasteBusyRef.current) return;
        pasteBusyRef.current = true;
        const scope = pasteScopeRef.current;
        const isCurrent = () => pasteScopeRef.current === scope;
        try {
          const paths = await pasteClipboardFiles(destDir, {
            root: effectiveRoot,
            workspace,
            isCurrent,
            refresh: (path) => tree.refresh(path, true),
          });
          if (isCurrent() && paths.length > 0)
            setPastedSelection({ scope, paths });
        } finally {
          pasteBusyRef.current = false;
        }
      },
      [effectiveRoot, workspace, tree.refresh],
    );

    useEffect(() => {
      if (pastedSelection) {
        setPastedSelection(null);
        if (pastedSelection.scope === pasteScopeRef.current) {
          const visible = pastedSelection.paths.filter((path) =>
            entryIndexByPath.has(path),
          );
          setSelectedPaths(new Set(visible));
          setAnchorPath(visible[visible.length - 1] ?? null);
          return;
        }
      }
      setSelectedPaths((curr) => {
        let changed = false;
        const next = new Set(curr);
        for (const p of curr) {
          if (!entryIndexByPath.has(p)) {
            next.delete(p);
            changed = true;
          }
        }
        return changed ? next : curr;
      });
      if (anchorPath && !entryIndexByPath.has(anchorPath)) setAnchorPath(null);
    }, [entryIndexByPath, anchorPath, pastedSelection]);

    const virtualizer = useVirtualizer({
      count: rows.length,
      getScrollElement: () => scrollRef.current,
      estimateSize: () => ROW_HEIGHT,
      overscan: OVERSCAN,
      getItemKey: (index) => rows[index]?.key ?? index,
    });

    const scrollEntryIntoView = useCallback(
      (path: string) => {
        const index = entryIndexByPath.get(path);
        if (index === undefined) return;
        virtualizer.scrollToIndex(index, { align: "auto" });
      },
      [entryIndexByPath, virtualizer],
    );

    const lastSyncedActivePathRef = useRef<string | null>(null);
    useEffect(() => {
      if (
        !activeFilePath ||
        activeFilePath === lastSyncedActivePathRef.current
      ) {
        return;
      }
      if (!entryIndexByPath.has(activeFilePath)) return;
      lastSyncedActivePathRef.current = activeFilePath;
      collapseSelectionTo(activeFilePath);
      requestAnimationFrame(() => scrollEntryIntoView(activeFilePath));
    }, [
      activeFilePath,
      entryIndexByPath,
      scrollEntryIntoView,
      collapseSelectionTo,
    ]);

    useImperativeHandle(
      ref,
      () => ({
        focus: () => {
          containerRef.current?.focus();
          if (selectedPathsRef.current.size === 0 && entryPaths.length > 0) {
            const first = entryPaths[0];
            collapseSelectionTo(first);
            requestAnimationFrame(() => scrollEntryIntoView(first));
          }
        },
        isFocused: () => {
          const c = containerRef.current;
          if (!c) return false;
          const active = document.activeElement;
          return active instanceof Node && c.contains(active);
        },
        focusSearch: () => {
          setIsSearchOpen(true);
          searchRef.current?.focus();
        },
      }),
      [entryPaths, scrollEntryIntoView, collapseSelectionTo],
    );

    useGlobalShortcuts({
      "explorer.search": () => {
        if (searchRef.current?.isFocused()) {
          setIsSearchOpen(false);
          return;
        }
        setIsSearchOpen(true);
        searchRef.current?.focus();
      },
    });

    if (!effectiveRoot) {
      return (
        <div className="flex h-full min-h-0 flex-col">
          <PanelHeader title="Files" />
          <PanelEmpty
            icon={
              <HugeiconsIcon
                icon={Folder01Icon}
                size={16}
                strokeWidth={1.75}
              />
            }
            title="No folder open"
            description="Open a terminal or workspace to browse files."
          />
        </div>
      );
    }

    const root = tree.nodes[effectiveRoot];
    const pendingAtRoot =
      tree.pendingCreate?.parentPath === effectiveRoot
        ? tree.pendingCreate
        : null;

    const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (tree.renaming || tree.pendingCreate || isSearchOpen) return;
      const target = e.target as HTMLElement;
      if (
        target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.isContentEditable
      )
        return;

      if (isPasteShortcut(e, IS_MAC)) {
        e.preventDefault();
        void pasteInto(pasteTargetDir(anchorPath, isDirAt, effectiveRoot));
        return;
      }

      if (entryPaths.length === 0) return;

      if (e.key === "Escape" && selectedPaths.size > 1) {
        e.preventDefault();
        collapseSelectionTo(anchorPath ?? entryPaths[0]);
        return;
      }

      const currentIdx = anchorPath ? entryPaths.indexOf(anchorPath) : -1;
      const move = (next: number) => {
        const clamped = Math.max(0, Math.min(entryPaths.length - 1, next));
        const path = entryPaths[clamped];
        collapseSelectionTo(path);
        requestAnimationFrame(() => scrollEntryIntoView(path));
      };

      switch (e.key) {
        case "ArrowDown":
          e.preventDefault();
          move(currentIdx < 0 ? 0 : currentIdx + 1);
          break;
        case "ArrowUp":
          e.preventDefault();
          move(currentIdx < 0 ? entryPaths.length - 1 : currentIdx - 1);
          break;
        case "ArrowRight": {
          if (currentIdx < 0) return;
          e.preventDefault();
          const path = entryPaths[currentIdx];
          const idx = entryIndexByPath.get(path);
          if (idx === undefined) break;
          const row = rows[idx];
          if (row.kind !== "entry") break;
          if (row.isDir) {
            if (!row.isExpanded) tree.toggle(row.path);
            else move(currentIdx + 1);
          }
          break;
        }
        case "ArrowLeft": {
          if (currentIdx < 0) return;
          e.preventDefault();
          const path = entryPaths[currentIdx];
          const idx = entryIndexByPath.get(path);
          if (idx === undefined) break;
          const row = rows[idx];
          if (row.kind !== "entry") break;
          if (row.isDir && row.isExpanded) {
            tree.toggle(row.path);
          } else {
            const parent = row.path.slice(0, row.path.lastIndexOf("/"));
            if (parent && parent !== effectiveRoot) collapseSelectionTo(parent);
          }
          break;
        }
        case "Enter": {
          if (currentIdx < 0) return;
          e.preventDefault();
          const path = entryPaths[currentIdx];
          const idx = entryIndexByPath.get(path);
          if (idx === undefined) break;
          const row = rows[idx];
          if (row.kind !== "entry") break;
          if (row.isDir) tree.toggle(row.path);
          else onOpenFile(row.path);
          break;
        }
      }
    };

    const renderRow = (row: Row) => {
      switch (row.kind) {
        case "entry":
        case "rename": {
          return (
            <EntryRow
              path={row.path}
              name={row.name}
              isDir={row.isDir}
              isExpanded={row.kind === "entry" ? row.isExpanded : false}
              depth={row.depth}
              actions={rowActions}
              renameInProgress={renameInProgress}
              isSelected={selectedPaths.has(row.path)}
              isRenaming={row.kind === "rename"}
              isDropTarget={dropTargetDir === row.path}
              multiSelectActive={selectedPaths.size > 1}
              onOpenFile={onOpenFile}
              onSelectPath={handleEntrySelect}
              gitStatusCode={row.gitStatusCode}
              gitignored={gitDecorations && row.gitignored}
            />
          );
        }
        case "pending":
          return (
            <PendingRow
              depth={row.depth}
              kind={row.pendingKind}
              onCommit={tree.commitCreate}
              onCancel={tree.cancelCreate}
            />
          );
        case "status":
          return (
            <StatusRow
              depth={row.depth}
              message={row.message}
              tone={row.tone}
            />
          );
      }
    };

    return (
      <div
        ref={containerRef}
        className="flex h-full min-h-0 flex-col outline-none"
        tabIndex={0}
        onKeyDown={handleKeyDown}
      >
        <PanelHeader
          title={
            <span
              className="flex min-w-0 items-center gap-1.5"
              title={effectiveRoot ?? undefined}
            >
              <span className="truncate text-[13px] font-semibold text-foreground">
                {basename(effectiveRoot ?? "")}
              </span>
              {pinned ? (
                <HugeiconsIcon
                  icon={PinIcon}
                  size={12}
                  strokeWidth={1.9}
                  className="shrink-0 text-muted-foreground"
                />
              ) : null}
            </span>
          }
          context={hostLabel ?? undefined}
          contextTooltip={hostLabel ?? undefined}
          actions={
            <>
              <PanelIconButton
                label="Search files"
                active={isSearchOpen}
                onClick={() => setIsSearchOpen((v) => !v)}
              >
                <HugeiconsIcon
                  icon={Search01Icon}
                  size={15}
                  strokeWidth={1.75}
                />
              </PanelIconButton>
              <PanelIconButton
                label="New file"
                onClick={() =>
                  effectiveRoot && tree.beginCreate(effectiveRoot, "file")
                }
              >
                <HugeiconsIcon
                  icon={FileAddIcon}
                  size={15}
                  strokeWidth={1.75}
                />
              </PanelIconButton>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <PanelIconButton label="More file actions">
                    <HugeiconsIcon
                      icon={MoreHorizontalIcon}
                      size={15}
                      strokeWidth={1.75}
                    />
                  </PanelIconButton>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="end"
                  className="min-w-48 rounded-lg p-1"
                >
                  <DropdownMenuItem
                    className={COMPACT_ITEM}
                    onSelect={() =>
                      effectiveRoot && tree.beginCreate(effectiveRoot, "dir")
                    }
                  >
                    <HugeiconsIcon
                      icon={FolderAddIcon}
                      size={14}
                      strokeWidth={1.75}
                      className="text-muted-foreground"
                    />
                    New folder
                  </DropdownMenuItem>
                  {onTogglePin ? (
                    <DropdownMenuItem
                      className={COMPACT_ITEM}
                      onSelect={onTogglePin}
                    >
                      <HugeiconsIcon
                        icon={PinIcon}
                        size={14}
                        strokeWidth={1.75}
                        className="text-muted-foreground"
                      />
                      {pinned
                        ? "Unpin folder (follow terminal)"
                        : "Pin to this folder"}
                    </DropdownMenuItem>
                  ) : null}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    className={COMPACT_ITEM}
                    onSelect={() => effectiveRoot && tree.refresh(effectiveRoot)}
                  >
                    <HugeiconsIcon
                      icon={Refresh01Icon}
                      size={14}
                      strokeWidth={1.75}
                      className="text-muted-foreground"
                    />
                    Refresh
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          }
        />

        <ExplorerSearch
          ref={searchRef}
          rootPath={effectiveRoot ?? ""}
          onOpenFile={onOpenFile}
          open={isSearchOpen}
          onRequestClose={() => setIsSearchOpen(false)}
          onActiveChange={setIsSearchActive}
          onRevealInTerminal={onRevealInTerminal}
          onOpenInSourceControl={onOpenInSourceControl}
          onOpenGitHistory={onOpenGitHistory}
          onAttachToAgent={onAttachToAgent}
        />

        {!isSearchActive ? (
          <ContextMenu
            onOpenChange={(open) => {
              if (!open) setDeleteConfirm(false);
            }}
          >
            <ContextMenuTrigger asChild>
              <div
                ref={scrollRef}
                data-explorer-drop=""
                className={cn(
                  "min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden px-1.5 py-1 [scrollbar-gutter:stable]",
                  rootIsDropTarget &&
                    "rounded-md ring-1 ring-inset ring-ring/60",
                )}
                onPointerDown={dnd.onPointerDown}
                onClickCapture={dnd.onClickCapture}
                onContextMenuCapture={(e) => {
                  const el = (e.target as HTMLElement).closest<HTMLElement>(
                    "[data-fs-path]",
                  );
                  const path = el?.getAttribute("data-fs-path") ?? null;
                  const idx =
                    path != null ? entryIndexByPath.get(path) : undefined;
                  const row = idx !== undefined ? rows[idx] : undefined;
                  if (row && row.kind === "entry") {
                    const sel = selectedPathsRef.current;
                    const isBatch = sel.has(row.path) && sel.size > 1;
                    if (!isBatch) collapseSelectionTo(row.path);
                    setMenuIsBatch(isBatch);
                    setMenuTarget({
                      path: row.path,
                      name: row.name,
                      isDir: row.isDir,
                    });
                  } else {
                    setMenuIsBatch(false);
                    setMenuTarget(null);
                  }
                  setDeleteConfirm(false);
                  setMenuNonce((n) => n + 1);
                }}
              >
                {pendingAtRoot ? (
                  <div
                    className="flex h-7 w-full min-w-0 items-center gap-1.5 rounded-md pr-2 text-[13px]"
                    style={{ paddingLeft: 8 }}
                  >
                    <span className="size-3.5 shrink-0" />
                    {pendingAtRoot.kind === "dir" ? (
                      <HugeiconsIcon
                        icon={Folder01Icon}
                        size={15}
                        strokeWidth={1.75}
                        className="shrink-0 text-muted-foreground"
                      />
                    ) : (
                      <FileIcon
                        name="untitled"
                        className="size-4 shrink-0 opacity-70"
                      />
                    )}
                    <InlineInput
                      initial=""
                      placeholder={
                        pendingAtRoot.kind === "dir" ? "New folder" : "New file"
                      }
                      onCommit={tree.commitCreate}
                      onCancel={tree.cancelCreate}
                    />
                  </div>
                ) : null}
                {root?.status === "loading" && (
                  <PanelLoading
                    variant="skeleton"
                    rows={6}
                    label="Loading folder..."
                  />
                )}
                {root?.status === "error" && (
                  <div className="p-2">
                    <PanelNotice
                      tone="error"
                      title="Could not load folder"
                      message={root.message}
                      action={
                        <Button
                          variant="secondary"
                          size="xs"
                          className="h-7 rounded-md text-xs"
                          onClick={() =>
                            effectiveRoot && tree.refresh(effectiveRoot)
                          }
                        >
                          Retry
                        </Button>
                      }
                    />
                  </div>
                )}
                {root?.status === "loaded" &&
                rows.length === 0 &&
                !pendingAtRoot ? (
                  <PanelEmpty
                    icon={
                      <HugeiconsIcon
                        icon={Folder01Icon}
                        size={16}
                        strokeWidth={1.75}
                      />
                    }
                    title="Folder is empty"
                    description="Create a new file or folder to get started."
                  />
                ) : null}
                {root?.status === "loaded" && rows.length > 0 ? (
                  <div
                    style={{
                      height: virtualizer.getTotalSize(),
                      position: "relative",
                      width: "100%",
                    }}
                  >
                    {virtualizer.getVirtualItems().map((virtualRow) => {
                      const row = rows[virtualRow.index];
                      if (!row) return null;
                      return (
                        <div
                          key={virtualRow.key}
                          data-virtual-row-index={virtualRow.index}
                          style={{
                            position: "absolute",
                            top: 0,
                            left: 0,
                            width: "100%",
                            height: virtualRow.size,
                            transform: `translateY(${virtualRow.start}px)`,
                          }}
                        >
                          {renderRow(row)}
                        </div>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            </ContextMenuTrigger>
            <ContextMenuContent
              key={menuNonce}
              className={COMPACT_CONTENT}
              onCloseAutoFocus={(e) => {
                if (tree.renaming || tree.pendingCreate) e.preventDefault();
              }}
            >
              {menuTarget && menuIsBatch ? (
                <ContextMenuItem
                  className={COMPACT_ITEM}
                  variant="destructive"
                  onSelect={(e) => {
                    if (deleteConfirm) {
                      void tree.deletePaths([...selectedPathsRef.current]);
                    } else {
                      // Keep the menu open on the first click so the user
                      // can confirm; let it close normally on the second.
                      e.preventDefault();
                      setDeleteConfirm(true);
                    }
                  }}
                >
                  {deleteConfirm
                    ? "Click again to confirm"
                    : `Delete ${selectedPaths.size} items`}
                </ContextMenuItem>
              ) : menuTarget ? (
                <>
                  {!menuTarget.isDir && (
                    <ContextMenuItem
                      className={COMPACT_ITEM}
                      onSelect={() => onOpenFile(menuTarget.path, true)}
                    >
                      Open
                    </ContextMenuItem>
                  )}
                  {menuTarget.isDir && onRevealInTerminal && (
                    <ContextMenuItem
                      className={COMPACT_ITEM}
                      onSelect={() => onRevealInTerminal(menuTarget.path)}
                    >
                      Open in Terminal
                    </ContextMenuItem>
                  )}
                  {menuTarget.isDir && onOpenInSourceControl && (
                    <ContextMenuItem
                      className={COMPACT_ITEM}
                      onSelect={() => onOpenInSourceControl(menuTarget.path)}
                    >
                      Open in Source Control
                    </ContextMenuItem>
                  )}
                  {menuTarget.isDir && onOpenGitHistory && (
                    <ContextMenuItem
                      className={COMPACT_ITEM}
                      onSelect={() => onOpenGitHistory(menuTarget.path)}
                    >
                      Open Git History
                    </ContextMenuItem>
                  )}
                  <ContextMenuItem
                    className={COMPACT_ITEM}
                    onSelect={() => void revealInFinder(menuTarget.path)}
                  >
                    Reveal in Finder
                  </ContextMenuItem>
                  <ContextMenuSeparator />
                  <ContextMenuItem
                    className={COMPACT_ITEM}
                    onSelect={() =>
                      effectiveRoot &&
                      tree.beginCreate(
                        menuTarget.isDir
                          ? menuTarget.path
                          : parentOf(menuTarget.path, effectiveRoot),
                        "file",
                      )
                    }
                  >
                    New File
                  </ContextMenuItem>
                  <ContextMenuItem
                    className={COMPACT_ITEM}
                    onSelect={() =>
                      effectiveRoot &&
                      tree.beginCreate(
                        menuTarget.isDir
                          ? menuTarget.path
                          : parentOf(menuTarget.path, effectiveRoot),
                        "dir",
                      )
                    }
                  >
                    New Folder
                  </ContextMenuItem>
                  <ContextMenuItem
                    className={COMPACT_ITEM}
                    onSelect={() =>
                      void pasteInto(
                        menuTarget.isDir
                          ? menuTarget.path
                          : parentOf(menuTarget.path, effectiveRoot),
                      )
                    }
                  >
                    Paste
                    <ContextMenuShortcut>{PASTE_HINT}</ContextMenuShortcut>
                  </ContextMenuItem>
                  <ContextMenuSeparator />
                  <ContextMenuItem
                    className={COMPACT_ITEM}
                    onSelect={() => void copyToClipboard(menuTarget.path)}
                  >
                    Copy Path
                  </ContextMenuItem>
                  <ContextMenuItem
                    className={COMPACT_ITEM}
                    onSelect={() =>
                      effectiveRoot &&
                      void copyToClipboard(
                        relativePath(effectiveRoot, menuTarget.path),
                      )
                    }
                  >
                    Copy Relative Path
                  </ContextMenuItem>
                  <ContextMenuSeparator />
                  <ContextMenuItem
                    className={COMPACT_ITEM}
                    onSelect={() => onAttachToAgent?.(menuTarget.path)}
                  >
                    Attach to Agent
                  </ContextMenuItem>
                  <ContextMenuSeparator />
                  <ContextMenuItem
                    className={COMPACT_ITEM}
                    variant="destructive"
                    onSelect={(e) => {
                      if (deleteConfirm) {
                        void tree.deletePath(menuTarget.path);
                      } else {
                        // Keep the menu open on the first click so the user
                        // can confirm; let it close normally on the second.
                        e.preventDefault();
                        setDeleteConfirm(true);
                      }
                    }}
                  >
                    {deleteConfirm ? "Click again to confirm" : "Delete"}
                  </ContextMenuItem>
                </>
              ) : (
                <>
                  {onRevealInTerminal && (
                    <ContextMenuItem
                      className={COMPACT_ITEM}
                      onSelect={() =>
                        effectiveRoot && onRevealInTerminal(effectiveRoot)
                      }
                    >
                      Open in Terminal
                    </ContextMenuItem>
                  )}
                  {onOpenInSourceControl && (
                    <ContextMenuItem
                      className={COMPACT_ITEM}
                      onSelect={() =>
                        effectiveRoot && onOpenInSourceControl(effectiveRoot)
                      }
                    >
                      Open in Source Control
                    </ContextMenuItem>
                  )}
                  {onOpenGitHistory && (
                    <ContextMenuItem
                      className={COMPACT_ITEM}
                      onSelect={() =>
                        effectiveRoot && onOpenGitHistory(effectiveRoot)
                      }
                    >
                      Open Git History
                    </ContextMenuItem>
                  )}
                  <ContextMenuItem
                    className={COMPACT_ITEM}
                    onSelect={() =>
                      effectiveRoot && void revealInFinder(effectiveRoot)
                    }
                  >
                    Reveal in Finder
                  </ContextMenuItem>
                  <ContextMenuSeparator />
                  <ContextMenuItem
                    className={COMPACT_ITEM}
                    onSelect={() =>
                      effectiveRoot && tree.beginCreate(effectiveRoot, "file")
                    }
                  >
                    New File
                  </ContextMenuItem>
                  <ContextMenuItem
                    className={COMPACT_ITEM}
                    onSelect={() =>
                      effectiveRoot && tree.beginCreate(effectiveRoot, "dir")
                    }
                  >
                    New Folder
                  </ContextMenuItem>
                  <ContextMenuItem
                    className={COMPACT_ITEM}
                    onSelect={() => void pasteInto(effectiveRoot)}
                  >
                    Paste
                    <ContextMenuShortcut>{PASTE_HINT}</ContextMenuShortcut>
                  </ContextMenuItem>
                  <ContextMenuSeparator />
                  <ContextMenuItem
                    className={COMPACT_ITEM}
                    onSelect={() =>
                      effectiveRoot && void copyToClipboard(effectiveRoot)
                    }
                  >
                    Copy Path
                  </ContextMenuItem>
                  <ContextMenuItem
                    className={COMPACT_ITEM}
                    onSelect={() =>
                      effectiveRoot && tree.refresh(effectiveRoot)
                    }
                  >
                    Refresh
                  </ContextMenuItem>
                </>
              )}
            </ContextMenuContent>
          </ContextMenu>
        ) : null}

        {dnd.dragLabel ? (
          <div
            ref={dnd.ghostRef}
            className="pointer-events-none fixed left-0 top-0 z-50 flex items-center gap-1.5 rounded-md border border-border bg-popover px-2 py-1 text-xs text-popover-foreground shadow-lg"
          >
            {dnd.dragLabel}
          </div>
        ) : null}
      </div>
    );
  }),
);
