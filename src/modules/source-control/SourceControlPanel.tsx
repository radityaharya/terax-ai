import {
  PanelEmpty,
  PanelHeader,
  PanelIconButton,
  PanelLoading,
  PanelNotice,
} from "@/components/panel";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { IS_MAC } from "@/lib/platform";
import { cn } from "@/lib/utils";
import { type GitBranchEntry, native } from "@/modules/ai/lib/native";
import { FileIcon } from "@/modules/explorer/FileIcon";
import {
  copyToClipboard,
  revealInFinder,
} from "@/modules/explorer/lib/contextActions";
import {
  COMPACT_CONTENT,
  COMPACT_ITEM,
} from "@/modules/explorer/lib/menuItemClass";
import { joinPath } from "@/modules/explorer/lib/useFileTree";
import {
  AiContentGenerator02Icon,
  Alert02Icon,
  ArrowDown01Icon,
  ArrowRight01Icon,
  ArrowTurnBackwardIcon,
  ArrowUp01Icon,
  CheckmarkCircle01Icon,
  CloudUploadIcon,
  Download01Icon,
  Folder01Icon,
  FolderCloudIcon,
  FolderGitTwoIcon,
  GitBranchIcon,
  GitCommitIcon,
  MinusSignIcon,
  MoreHorizontalIcon,
  PlusSignIcon,
  Refresh01Icon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { toast } from "sonner";
import {
  repositoryTargetIsPending,
  type SourceControlRepositoryTarget,
} from "./repositoryTarget";
import type { SourceControlSummary } from "./useSourceControl";
import {
  useSourceControlPanel,
  type SourceControlEntry,
} from "./useSourceControlPanel";

type Props = {
  open: boolean;
  sourceControl: SourceControlSummary;
  onOpenGitGraph?: () => void;
  onOpenDiff: (input: {
    path: string;
    repoRoot: string;
    mode: "+" | "-";
    originalPath: string | null;
    title?: string;
  }) => void;
  onOpenFile?: (absolutePath: string) => void;
  onNavigateToPath?: (path: string) => void;
  repositoryTarget: SourceControlRepositoryTarget;
  onFollowRepositoryContext: () => void;
};

const ROW_HEIGHTS = {
  section: 28,
  entry: 30,
} as const;

type RowDescriptor =
  | {
      kind: "section";
      key: string;
      section: "staged" | "unstaged";
      label: string;
      count: number;
      collapsed: boolean;
    }
  | {
      kind: "entry";
      key: string;
      entry: SourceControlEntry;
    };

function basename(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : path;
}

function dirname(path: string): string {
  const normalized = path.replace(/\\/g, "/");
  const index = normalized.lastIndexOf("/");
  if (index <= 0) return "";
  return normalized.slice(0, index);
}

function entryPathLabel(entry: SourceControlEntry): string {
  if (entry.originalPath) return `${entry.originalPath} -> ${entry.path}`;
  return dirname(entry.path);
}

function upstreamLabel(upstream: string | null | undefined): string {
  if (!upstream) return "No upstream";
  return upstream;
}

function statusLetterClass(code: string): string {
  switch (code.toUpperCase()) {
    case "M":
      return "text-amber-600 dark:text-amber-400";
    case "A":
      return "text-emerald-600 dark:text-emerald-400";
    case "D":
      return "text-rose-600 dark:text-rose-400";
    case "R":
      return "text-sky-600 dark:text-sky-400";
    case "U":
      return "text-muted-foreground";
    default:
      return "text-muted-foreground";
  }
}

function BranchDropdown({
  repoRoot,
  repoLabel,
  displayRepoRoot,
  ahead,
  behind,
  isDetached,
  repositoryTarget,
  onFollowRepositoryContext,
  onNavigateToPath,
  onRefresh,
}: {
  repoRoot: string | null;
  repoLabel: string;
  displayRepoRoot: string | null;
  ahead: number;
  behind: number;
  isDetached: boolean;
  repositoryTarget: SourceControlRepositoryTarget;
  onFollowRepositoryContext: () => void;
  onNavigateToPath?: (path: string) => void;
  onRefresh: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [branches, setBranches] = useState<GitBranchEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checkingOut, setCheckingOut] = useState(false);
  const requestRef = useRef(0);
  const checkoutInFlight = useRef(false);

  const loadBranches = useCallback(async () => {
    const id = ++requestRef.current;
    if (!repoRoot) {
      setBranches([]);
      setError(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const result = await native.gitListBranches(repoRoot);
      if (id !== requestRef.current) return;
      setBranches(result.branches);
    } catch (e) {
      if (id !== requestRef.current) return;
      setError(String(e));
      setBranches([]);
    } finally {
      if (id === requestRef.current) {
        setLoading(false);
      }
    }
  }, [repoRoot]);

  useEffect(() => {
    if (open) {
      void loadBranches();
    }
  }, [open, loadBranches]);

  const handleCheckout = useCallback(
    async (branch: string) => {
      if (!repoRoot || checkoutInFlight.current) return;
      checkoutInFlight.current = true;
      setCheckingOut(true);
      try {
        await native.gitCheckoutBranch(repoRoot, branch);
        setBranches([]);
        setOpen(false);
        onRefresh();
      } catch (e) {
        toast.error(String(e));
      } finally {
        checkoutInFlight.current = false;
        setCheckingOut(false);
      }
    },
    [repoRoot, onRefresh],
  );

  const localBranches = useMemo(
    () => branches.filter((b) => b.kind === "local"),
    [branches],
  );
  const worktrees = useMemo(
    () => branches.filter((b) => b.kind === "worktree"),
    [branches],
  );

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          disabled={checkingOut}
          title={displayRepoRoot ? `${displayRepoRoot} (${repoLabel})` : repoLabel}
          className="-ml-1.5 inline-flex h-7 min-w-0 max-w-full cursor-pointer items-center gap-1.5 rounded-md px-1.5 text-[13px] font-semibold text-foreground outline-none transition-colors hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring/40 disabled:cursor-default disabled:opacity-60"
        >
          <HugeiconsIcon
            icon={GitBranchIcon}
            size={14}
            strokeWidth={1.85}
            className="shrink-0 text-muted-foreground"
          />
          <span className="min-w-0 truncate">{repoLabel}</span>
          {ahead > 0 ? (
            <span className="inline-flex shrink-0 items-center text-[11px] font-normal text-muted-foreground tabular-nums">
              <HugeiconsIcon icon={ArrowUp01Icon} size={10} strokeWidth={2.2} />
              {ahead}
            </span>
          ) : null}
          {behind > 0 ? (
            <span className="inline-flex shrink-0 items-center text-[11px] font-normal text-muted-foreground tabular-nums">
              <HugeiconsIcon
                icon={ArrowDown01Icon}
                size={10}
                strokeWidth={2.2}
              />
              {behind}
            </span>
          ) : null}
          {isDetached ? (
            <span className="shrink-0 text-[11px] text-muted-foreground/80">
              (detached)
            </span>
          ) : null}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-60 rounded-lg p-1">
        {displayRepoRoot ? (
          <>
            <DropdownMenuLabel className="px-2 py-1 text-xs font-medium text-muted-foreground">
              Repository
            </DropdownMenuLabel>
            <div
              className="truncate px-2 pb-1.5 text-[11px] text-muted-foreground"
              title={displayRepoRoot}
            >
              {displayRepoRoot}
            </div>
            {repositoryTarget.mode === "fixed" ? (
              <DropdownMenuItem
                onSelect={() => {
                  onFollowRepositoryContext();
                  setOpen(false);
                }}
                className={COMPACT_ITEM}
              >
                Follow active context
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuSeparator />
          </>
        ) : null}
        {loading ? (
          <div className="flex items-center gap-2 px-2.5 py-3 text-xs text-muted-foreground">
            <Spinner className="size-3" />
            Loading branches...
          </div>
        ) : error ? (
          <div className="px-2.5 py-2 text-xs leading-snug text-destructive">
            {error}
          </div>
        ) : (
          <>
            {localBranches.length > 0 && (
              <>
                <DropdownMenuLabel className="px-2 py-1 text-xs font-medium text-muted-foreground">
                  Local branches
                </DropdownMenuLabel>
                <DropdownMenuGroup>
                  {localBranches.map((b) => (
                    <DropdownMenuItem
                      key={b.name}
                      onSelect={() => void handleCheckout(b.name)}
                      className={cn(COMPACT_ITEM, "flex cursor-pointer items-center")}
                    >
                      {b.isHead ? (
                        <HugeiconsIcon
                          icon={Tick02Icon}
                          size={14}
                          strokeWidth={1.9}
                          className="shrink-0"
                        />
                      ) : (
                        <span className="w-3.5 shrink-0" />
                      )}
                      <span className="min-w-0 flex-1 truncate">{b.name}</span>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
              </>
            )}
            {worktrees.length > 0 && (
              <>
                {localBranches.length > 0 && <DropdownMenuSeparator />}
                <DropdownMenuLabel className="px-2 py-1 text-xs font-medium text-muted-foreground">
                  Worktrees
                </DropdownMenuLabel>
                <DropdownMenuGroup>
                  {worktrees.map((b) => (
                    <DropdownMenuItem
                      key={b.worktreePath ?? b.name}
                      onSelect={() => {
                        if (b.worktreePath && onNavigateToPath) {
                          onNavigateToPath(b.worktreePath);
                        }
                      }}
                      className={cn(COMPACT_ITEM, "flex cursor-pointer items-center")}
                    >
                      <HugeiconsIcon
                        icon={Folder01Icon}
                        size={14}
                        strokeWidth={1.75}
                        className="shrink-0 text-muted-foreground"
                      />
                      <div className="flex min-w-0 flex-col">
                        <span className="truncate">{b.name}</span>
                        {b.worktreePath && (
                          <span className="truncate text-[11px] text-muted-foreground">
                            {b.worktreePath}
                          </span>
                        )}
                      </div>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
              </>
            )}
            {branches.length === 0 && (
              <div className="px-2.5 py-2 text-xs text-muted-foreground">
                No branches found.
              </div>
            )}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export const SourceControlPanel = memo(function SourceControlPanel({
  open,
  sourceControl,
  onOpenGitGraph,
  onOpenDiff,
  onOpenFile,
  onNavigateToPath,
  repositoryTarget,
  onFollowRepositoryContext,
}: Props) {
  const scm = useSourceControlPanel(open, sourceControl, onOpenDiff);
  const refreshAnimationRef = useRef<number | null>(null);
  const [refreshAnimating, setRefreshAnimating] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [focusedRowKey, setFocusedRowKey] = useState<string | null>(null);
  const [stagedCollapsed, setStagedCollapsed] = useState(false);
  const [unstagedCollapsed, setUnstagedCollapsed] = useState(false);

  useEffect(() => {
    return () => {
      if (refreshAnimationRef.current) {
        window.clearTimeout(refreshAnimationRef.current);
      }
    };
  }, []);

  const fixedTargetPending = repositoryTargetIsPending({
    target: repositoryTarget,
    loadedContextPath: sourceControl.contextPath,
    loadedRepoRoot: sourceControl.repo?.repoRoot ?? null,
    isLoading: sourceControl.isLoading,
  });
  const panelState = fixedTargetPending ? "loading" : scm.panelState;
  const isRefreshing = panelState === "loading";
  const repoLabel = useMemo(() => {
    if (fixedTargetPending) return "Loading...";
    if (!scm.status) return "";
    return scm.status.isDetached ? "detached" : scm.status.branch;
  }, [fixedTargetPending, scm.status]);

  const commitShortcut = IS_MAC ? "⌘↩" : "Ctrl+Enter";
  const generateShortcut = IS_MAC ? "⌘G" : "Ctrl+G";
  const canCommit =
    scm.stagedEntries.length > 0 &&
    scm.commitMessage.trim().length > 0 &&
    !fixedTargetPending &&
    !scm.actionBusy;
  const commitDisabledReason = scm.actionBusy
    ? "Wait for the current Git action to finish."
    : scm.stagedEntries.length === 0
      ? "Stage changes to enable commit."
      : scm.commitMessage.trim().length === 0
        ? "Enter a commit message to enable commit."
        : null;
  const commitHint = canCommit
    ? `Commit with ${commitShortcut}.`
    : (commitDisabledReason ?? `Commit with ${commitShortcut}.`);
  const stagedCount = scm.stagedEntries.length;
  const pushStatusLabel = upstreamLabel(scm.status?.upstream);
  const hasUpstream = !!scm.status?.upstream;
  const isDiverged =
    !!scm.status && scm.status.ahead > 0 && scm.status.behind > 0;

  const canPull =
    hasUpstream &&
    !!scm.status &&
    scm.status.behind > 0 &&
    !isDiverged &&
    !fixedTargetPending &&
    !scm.actionBusy &&
    !sourceControl.busyAction;
  const canFetch =
    hasUpstream &&
    !fixedTargetPending &&
    !scm.actionBusy &&
    !sourceControl.busyAction;
  const canPush = scm.canPush && !fixedTargetPending && !scm.actionBusy;

  const feedback = useMemo(() => {
    if (scm.actionError)
      return { tone: "error", message: scm.actionError } as const;
    if (scm.remoteError)
      return { tone: "error", message: scm.remoteError } as const;
    if (scm.actionMessage)
      return { tone: "success", message: scm.actionMessage } as const;
    return null;
  }, [scm.actionError, scm.actionMessage, scm.remoteError]);

  const [visibleFeedback, setVisibleFeedback] = useState(feedback);
  useEffect(() => {
    setVisibleFeedback(feedback);
    if (!feedback || feedback.tone === "error") return;
    const timer = window.setTimeout(() => {
      setVisibleFeedback((curr) => (curr === feedback ? null : curr));
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  const handleCommitShortcut = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      event.key === "Enter" &&
      (event.metaKey || event.ctrlKey) &&
      canCommit
    ) {
      event.preventDefault();
      void scm.commit();
      return;
    }
    if (
      event.key.toLowerCase() === "g" &&
      (event.metaKey || event.ctrlKey) &&
      scm.canGenerateCommitMessage
    ) {
      event.preventDefault();
      void scm.generateCommitMessage();
    }
  };

  const handleRefresh = useCallback(() => {
    setRefreshAnimating(true);
    if (refreshAnimationRef.current) {
      window.clearTimeout(refreshAnimationRef.current);
    }
    void scm.refresh().finally(() => {
      refreshAnimationRef.current = window.setTimeout(() => {
        setRefreshAnimating(false);
        refreshAnimationRef.current = null;
      }, 450);
    });
  }, [scm]);

  const handleFetch = useCallback(() => {
    void sourceControl.runRemoteAction("fetch");
  }, [sourceControl]);

  const handlePull = useCallback(() => {
    void sourceControl.runRemoteAction("pull");
  }, [sourceControl]);

  const rows = useMemo<RowDescriptor[]>(() => {
    const result: RowDescriptor[] = [];
    if (scm.stagedEntries.length > 0) {
      result.push({
        kind: "section",
        key: "section-staged",
        section: "staged",
        label: "Staged changes",
        count: scm.stagedEntries.length,
        collapsed: stagedCollapsed,
      });
      if (!stagedCollapsed) {
        for (const entry of scm.stagedEntries) {
          result.push({ kind: "entry", key: entry.key, entry });
        }
      }
    }
    if (scm.unstagedEntries.length > 0) {
      result.push({
        kind: "section",
        key: "section-unstaged",
        section: "unstaged",
        label: "Changes",
        count: scm.unstagedEntries.length,
        collapsed: unstagedCollapsed,
      });
      if (!unstagedCollapsed) {
        for (const entry of scm.unstagedEntries) {
          result.push({ kind: "entry", key: entry.key, entry });
        }
      }
    }
    return result;
  }, [scm.stagedEntries, scm.unstagedEntries, stagedCollapsed, unstagedCollapsed]);

  const rowKeyToIndex = useMemo(() => {
    const map = new Map<string, number>();
    rows.forEach((row, index) => map.set(row.key, index));
    return map;
  }, [rows]);

  useEffect(() => {
    if (!focusedRowKey) return;
    if (!rowKeyToIndex.has(focusedRowKey)) {
      setFocusedRowKey(null);
    }
  }, [focusedRowKey, rowKeyToIndex]);

  const focusableIndices = useMemo(() => {
    const out: number[] = [];
    rows.forEach((row, index) => {
      if (row.kind === "entry") out.push(index);
    });
    return out;
  }, [rows]);

  const estimateSize = useCallback(
    (index: number) => {
      const row = rows[index];
      if (!row) return ROW_HEIGHTS.entry;
      return row.kind === "section" ? ROW_HEIGHTS.section : ROW_HEIGHTS.entry;
    },
    [rows],
  );

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize,
    overscan: 12,
    getItemKey: (index) => rows[index]?.key ?? index,
  });

  const moveFocus = useCallback(
    (direction: 1 | -1) => {
      if (focusableIndices.length === 0) return;
      const currentIndex =
        focusedRowKey === null ? -1 : (rowKeyToIndex.get(focusedRowKey) ?? -1);
      let pos = focusableIndices.findIndex((i) => i === currentIndex);
      if (pos === -1) pos = direction > 0 ? -1 : focusableIndices.length;
      let nextPos = pos + direction;
      if (nextPos < 0) nextPos = 0;
      if (nextPos > focusableIndices.length - 1)
        nextPos = focusableIndices.length - 1;
      const targetRowIndex = focusableIndices[nextPos];
      const target = rows[targetRowIndex];
      if (!target) return;
      setFocusedRowKey(target.key);
      virtualizer.scrollToIndex(targetRowIndex, { align: "auto" });
    },
    [focusableIndices, focusedRowKey, rowKeyToIndex, rows, virtualizer],
  );

  const focusedEntry = useCallback((): SourceControlEntry | null => {
    if (!focusedRowKey) return null;
    const index = rowKeyToIndex.get(focusedRowKey);
    if (index === undefined) return null;
    const row = rows[index];
    return row && row.kind === "entry" ? row.entry : null;
  }, [focusedRowKey, rowKeyToIndex, rows]);

  const handlePanelKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "TEXTAREA" ||
          target.tagName === "INPUT" ||
          target.closest("button"))
      ) {
        return;
      }
      const meta = event.metaKey || event.ctrlKey;
      if (meta && (event.key === "r" || event.key === "R")) {
        event.preventDefault();
        handleRefresh();
        return;
      }
      switch (event.key) {
        case "ArrowDown":
          event.preventDefault();
          moveFocus(1);
          break;
        case "ArrowUp":
          event.preventDefault();
          moveFocus(-1);
          break;
        case "Enter": {
          const entry = focusedEntry();
          if (entry) {
            event.preventDefault();
            void scm.selectEntry(entry);
          }
          break;
        }
        case " ":
        case "s":
        case "S": {
          if (meta) break;
          const entry = focusedEntry();
          if (entry) {
            event.preventDefault();
            if (entry.mode === "+") void scm.unstageEntry(entry);
            else void scm.stageEntry(entry);
          }
          break;
        }
        case "d":
        case "D": {
          if (meta) break;
          const entry = focusedEntry();
          if (entry && entry.mode === "-") {
            event.preventDefault();
            scm.requestDiscardEntry(entry);
          }
          break;
        }
      }
    },
    [focusedEntry, handleRefresh, moveFocus, scm],
  );

  if (!open) return null;

  const fetchBusy = sourceControl.busyAction === "fetch";
  const pullBusy = sourceControl.busyAction === "pull";
  const displayRepoRoot =
    repositoryTarget.mode === "fixed"
      ? repositoryTarget.repoRoot
      : (scm.repo?.repoRoot ?? null);

  return (
    <TooltipProvider delayDuration={600} skipDelayDuration={250}>
      <aside className="flex h-full min-h-0 min-w-0 flex-col [contain:layout_style]">
        <PanelHeader
          title={
            panelState === "ready" && scm.status ? (
              <BranchDropdown
                repoRoot={fixedTargetPending ? null : (scm.repo?.repoRoot ?? null)}
                repoLabel={repoLabel}
                displayRepoRoot={displayRepoRoot}
                ahead={scm.status.ahead}
                behind={scm.status.behind}
                isDetached={scm.status.isDetached}
                repositoryTarget={repositoryTarget}
                onFollowRepositoryContext={onFollowRepositoryContext}
                onNavigateToPath={onNavigateToPath}
                onRefresh={handleRefresh}
              />
            ) : (
              "Source control"
            )
          }
          actions={
            <>
              <PanelIconButton
                label="Refresh source control"
                disabled={isRefreshing || !!scm.actionBusy}
                onClick={handleRefresh}
              >
                {isRefreshing ? (
                  <Spinner className="size-3.5" />
                ) : (
                  <HugeiconsIcon
                    icon={Refresh01Icon}
                    size={15}
                    strokeWidth={1.75}
                    className={cn(refreshAnimating && "animate-spin")}
                  />
                )}
              </PanelIconButton>
              {panelState === "ready" ? (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <PanelIconButton label="More source control actions">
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
                    {onOpenGitGraph ? (
                      <DropdownMenuItem
                        className={COMPACT_ITEM}
                        onSelect={() => onOpenGitGraph()}
                      >
                        <HugeiconsIcon
                          icon={GitCommitIcon}
                          size={14}
                          strokeWidth={1.75}
                          className="text-muted-foreground"
                        />
                        Commit graph
                      </DropdownMenuItem>
                    ) : null}
                    <DropdownMenuItem
                      className={COMPACT_ITEM}
                      disabled={!canFetch}
                      onSelect={handleFetch}
                    >
                      <HugeiconsIcon
                        icon={FolderCloudIcon}
                        size={14}
                        strokeWidth={1.75}
                        className="text-muted-foreground"
                      />
                      {fetchBusy ? "Fetching..." : "Fetch"}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      className={COMPACT_ITEM}
                      disabled={!canPull}
                      onSelect={handlePull}
                    >
                      <HugeiconsIcon
                        icon={Download01Icon}
                        size={14}
                        strokeWidth={1.75}
                        className="text-muted-foreground"
                      />
                      {pullBusy
                        ? "Pulling..."
                        : (scm.status?.behind ?? 0) > 0
                          ? `Pull (${scm.status?.behind})`
                          : "Pull"}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      className={COMPACT_ITEM}
                      disabled={!canPush}
                      onSelect={() => void scm.push()}
                    >
                      <HugeiconsIcon
                        icon={CloudUploadIcon}
                        size={14}
                        strokeWidth={1.75}
                        className="text-muted-foreground"
                      />
                      {scm.actionBusy === "push"
                        ? "Pushing..."
                        : (scm.status?.ahead ?? 0) > 0
                          ? `Push (${scm.status?.ahead})`
                          : "Push"}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      className={COMPACT_ITEM}
                      disabled={
                        scm.unstagedEntries.length === 0 || !!scm.actionBusy
                      }
                      onSelect={() => void scm.stageAllEntries()}
                    >
                      <HugeiconsIcon
                        icon={PlusSignIcon}
                        size={14}
                        strokeWidth={1.75}
                        className="text-muted-foreground"
                      />
                      Stage all changes
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      className={COMPACT_ITEM}
                      disabled={
                        scm.stagedEntries.length === 0 || !!scm.actionBusy
                      }
                      onSelect={() => void scm.unstageAllEntries()}
                    >
                      <HugeiconsIcon
                        icon={MinusSignIcon}
                        size={14}
                        strokeWidth={1.75}
                        className="text-muted-foreground"
                      />
                      Unstage all changes
                    </DropdownMenuItem>
                    {scm.unstagedEntries.length > 0 ? (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          className={COMPACT_ITEM}
                          variant="destructive"
                          disabled={!!scm.actionBusy}
                          onSelect={() => scm.requestDiscardAll()}
                        >
                          <HugeiconsIcon
                            icon={ArrowTurnBackwardIcon}
                            size={14}
                            strokeWidth={1.75}
                          />
                          Discard all unstaged
                        </DropdownMenuItem>
                      </>
                    ) : null}
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null}
            </>
          }
        />

        {panelState === "loading" ? (
          <PanelLoading label="Loading repository..." />
        ) : null}

        {panelState === "no-repo" ? (
          <PanelEmpty
            icon={
              <HugeiconsIcon
                icon={FolderGitTwoIcon}
                size={16}
                strokeWidth={1.75}
              />
            }
            title="No repository"
            description="The active workspace is not inside a Git repository."
          />
        ) : null}

        {panelState === "error" ? (
          <PanelEmpty
            icon={
              <HugeiconsIcon icon={Alert02Icon} size={16} strokeWidth={1.75} />
            }
            title="Source control error"
            description={scm.statusError ?? "Unknown source control error"}
            action={
              <Button
                variant="secondary"
                size="sm"
                className="h-8 rounded-md text-xs"
                onClick={() => void scm.refresh()}
              >
                Retry
              </Button>
            }
          />
        ) : null}

        {panelState === "ready" && scm.status ? (
          <>
            <div className="shrink-0 space-y-2 border-b border-border px-3 py-2.5">
              <div className="relative rounded-md border border-border bg-background transition-colors focus-within:border-ring/60">
                <Textarea
                  value={scm.commitMessage}
                  onChange={(event) => scm.setCommitMessage(event.target.value)}
                  onKeyDown={handleCommitShortcut}
                  placeholder="Commit message"
                  rows={3}
                  className="min-h-[68px] resize-none rounded-md border-0 bg-transparent px-2.5 pb-6 pt-2 text-[13px] leading-snug shadow-none placeholder:text-muted-foreground focus-visible:ring-0"
                />
                <div className="pointer-events-none absolute inset-x-2.5 bottom-1.5 flex items-center justify-between text-[11px] tabular-nums text-muted-foreground">
                  {scm.commitMessage.length > 0 ? (
                    <span>{scm.commitMessage.length} chars</span>
                  ) : (
                    <span>{commitShortcut} to commit</span>
                  )}
                </div>
                <div className="absolute right-1 top-1">
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <PanelIconButton
                        size="row"
                        label={`${scm.generateCommitMessageHint} (${generateShortcut})`}
                        disabled={!scm.canGenerateCommitMessage}
                        onClick={() => void scm.generateCommitMessage()}
                      >
                        {scm.actionBusy === "generate-message" ? (
                          <Spinner className="size-3" />
                        ) : (
                          <HugeiconsIcon
                            icon={AiContentGenerator02Icon}
                            size={14}
                            strokeWidth={1.75}
                          />
                        )}
                      </PanelIconButton>
                    </TooltipTrigger>
                    <TooltipContent side="left" className="text-[11px]">
                      {`${scm.generateCommitMessageHint} (${generateShortcut})`}
                    </TooltipContent>
                  </Tooltip>
                </div>
              </div>

              <div className="flex min-w-0 items-center justify-between gap-2 text-[11px] text-muted-foreground">
                <span className="truncate font-medium text-foreground/85">
                  {stagedCount === 0
                    ? "Nothing staged"
                    : `${stagedCount} ${stagedCount === 1 ? "file" : "files"} staged`}
                </span>
                <span className="shrink-0 truncate">{pushStatusLabel}</span>
              </div>

              <div className="flex items-center gap-1.5">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="flex flex-1">
                      <Button
                        size="sm"
                        className="h-8 flex-1 cursor-pointer rounded-md text-[13px] font-medium disabled:cursor-not-allowed"
                        disabled={!canCommit}
                        onClick={() => void scm.commit()}
                      >
                        {scm.actionBusy === "commit" ? "Committing..." : "Commit"}
                      </Button>
                    </span>
                  </TooltipTrigger>
                  <TooltipContent side="bottom" className="text-[11px]">
                    {commitHint}
                  </TooltipContent>
                </Tooltip>

                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      size="icon-sm"
                      variant="secondary"
                      aria-label="Sync and remote actions"
                      title="Push, pull, and fetch"
                      disabled={fixedTargetPending || !!scm.actionBusy}
                      className="size-8 shrink-0 cursor-pointer rounded-md border border-border"
                    >
                      <HugeiconsIcon
                        icon={ArrowDown01Icon}
                        size={14}
                        strokeWidth={1.9}
                      />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    align="end"
                    className="min-w-48 rounded-lg p-1"
                  >
                    <DropdownMenuItem
                      className={COMPACT_ITEM}
                      disabled={!canPush}
                      onSelect={() => void scm.push()}
                    >
                      <HugeiconsIcon
                        icon={CloudUploadIcon}
                        size={14}
                        strokeWidth={1.75}
                        className="text-muted-foreground"
                      />
                      <span className="flex-1">
                        {scm.actionBusy === "push" ? "Pushing..." : "Push"}
                      </span>
                      {scm.status.ahead > 0 ? (
                        <span className="text-[11px] tabular-nums text-muted-foreground">
                          {scm.status.ahead}
                        </span>
                      ) : null}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      className={COMPACT_ITEM}
                      disabled={!canPull}
                      onSelect={handlePull}
                    >
                      <HugeiconsIcon
                        icon={Download01Icon}
                        size={14}
                        strokeWidth={1.75}
                        className="text-muted-foreground"
                      />
                      <span className="flex-1">
                        {pullBusy ? "Pulling..." : "Pull"}
                      </span>
                      {scm.status.behind > 0 ? (
                        <span className="text-[11px] tabular-nums text-muted-foreground">
                          {scm.status.behind}
                        </span>
                      ) : null}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      className={COMPACT_ITEM}
                      disabled={!canFetch}
                      onSelect={handleFetch}
                    >
                      <HugeiconsIcon
                        icon={FolderCloudIcon}
                        size={14}
                        strokeWidth={1.75}
                        className="text-muted-foreground"
                      />
                      {fetchBusy ? "Fetching..." : "Fetch"}
                    </DropdownMenuItem>
                    {onOpenGitGraph ? (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          className={COMPACT_ITEM}
                          onSelect={() => onOpenGitGraph()}
                        >
                          <HugeiconsIcon
                            icon={GitCommitIcon}
                            size={14}
                            strokeWidth={1.75}
                            className="text-muted-foreground"
                          />
                          Commit graph
                        </DropdownMenuItem>
                      </>
                    ) : null}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>

              {isDiverged ? (
                <PanelNotice
                  tone="warning"
                  message="Diverged from upstream. Resolve in terminal."
                />
              ) : null}

              {visibleFeedback ? (
                <PanelNotice
                  tone={visibleFeedback.tone}
                  message={visibleFeedback.message}
                  onDismiss={() => setVisibleFeedback(null)}
                />
              ) : null}
            </div>

            {scm.allClean ? (
              <PanelEmpty
                icon={
                  <HugeiconsIcon
                    icon={CheckmarkCircle01Icon}
                    size={16}
                    strokeWidth={1.75}
                  />
                }
                title="Working tree clean"
                description={
                  <>
                    No changes on{" "}
                    <span className="font-mono text-foreground/85">
                      {repoLabel}
                    </span>
                    .
                  </>
                }
              />
            ) : (
              <div
                ref={containerRef}
                tabIndex={0}
                role="listbox"
                aria-label="Changed files"
                aria-activedescendant={
                  focusedRowKey ? `scm-row-${focusedRowKey}` : undefined
                }
                onKeyDown={handlePanelKeyDown}
                className="relative min-h-0 flex-1 outline-none focus-visible:ring-1 focus-visible:ring-ring/30"
              >
                <div
                  ref={scrollRef}
                  className="h-full overflow-y-auto overflow-x-hidden px-2 py-1.5 [scrollbar-gutter:stable]"
                >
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
                          style={{
                            position: "absolute",
                            top: 0,
                            left: 0,
                            width: "100%",
                            height: virtualRow.size,
                            transform: `translateY(${virtualRow.start}px)`,
                          }}
                        >
                          <RowRenderer
                            row={row}
                            focused={focusedRowKey === row.key}
                            selected={scm.selected}
                            actionBusy={scm.actionBusy}
                            repoRoot={scm.repo?.repoRoot ?? null}
                            onFocusRow={setFocusedRowKey}
                            onToggleSection={(section) => {
                              if (section === "staged")
                                setStagedCollapsed((v) => !v);
                              else setUnstagedCollapsed((v) => !v);
                            }}
                            onStageAll={scm.stageAllEntries}
                            onUnstageAll={scm.unstageAllEntries}
                            onDiscardAll={scm.requestDiscardAll}
                            onSelectEntry={scm.selectEntry}
                            onStageEntry={scm.stageEntry}
                            onUnstageEntry={scm.unstageEntry}
                            onDiscardEntry={scm.requestDiscardEntry}
                            onOpenFile={onOpenFile}
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </>
        ) : null}
      </aside>

      <AlertDialog
        open={scm.pendingDiscard !== null}
        onOpenChange={(o) => {
          if (!o) scm.cancelPendingDiscard();
        }}
      >
        <AlertDialogContent className="rounded-xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Discard changes?</AlertDialogTitle>
            <AlertDialogDescription>
              {scm.pendingDiscard?.scope === "all"
                ? `This will discard ${scm.pendingDiscard.label} and cannot be undone.`
                : scm.pendingDiscard
                  ? `Discard changes in "${scm.pendingDiscard.label}"? This cannot be undone.`
                  : null}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              className="h-8 rounded-md text-xs"
              onClick={() => scm.cancelPendingDiscard()}
            >
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              className="h-8 rounded-md text-xs"
              onClick={() => void scm.confirmPendingDiscard()}
            >
              Discard
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </TooltipProvider>
  );
});

type RowRendererProps = {
  row: RowDescriptor;
  focused: boolean;
  selected: { path: string; mode: "+" | "-" } | null;
  actionBusy: string | null;
  repoRoot: string | null;
  onFocusRow: (key: string | null) => void;
  onToggleSection: (section: "staged" | "unstaged") => void;
  onStageAll: () => Promise<void>;
  onUnstageAll: () => Promise<void>;
  onDiscardAll: () => void;
  onSelectEntry: (entry: SourceControlEntry) => Promise<void>;
  onStageEntry: (entry: SourceControlEntry) => Promise<void>;
  onUnstageEntry: (entry: SourceControlEntry) => Promise<void>;
  onDiscardEntry: (entry: SourceControlEntry) => void;
  onOpenFile?: (absolutePath: string) => void;
};

const RowRenderer = memo(function RowRenderer(props: RowRendererProps) {
  const { row } = props;
  if (row.kind === "section") {
    return <SectionHeaderRow {...props} row={row} />;
  }
  return <EntryRow {...props} row={row} />;
});

function SectionHeaderRow({
  row,
  actionBusy,
  onToggleSection,
  onStageAll,
  onUnstageAll,
  onDiscardAll,
}: RowRendererProps & {
  row: Extract<RowDescriptor, { kind: "section" }>;
}) {
  const open = !row.collapsed;
  const disabled = actionBusy !== null;

  return (
    <div className="group/section flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium text-muted-foreground">
      <button
        type="button"
        onClick={() => onToggleSection(row.section)}
        aria-expanded={open}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-1 text-left outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40"
      >
        <span className="truncate">{row.label}</span>
        <HugeiconsIcon
          icon={open ? ArrowDown01Icon : ArrowRight01Icon}
          size={12}
          strokeWidth={2}
          className={cn(
            "shrink-0 transition-opacity group-hover/section:opacity-100 group-focus-within/section:opacity-100",
            open ? "opacity-0" : "opacity-100",
          )}
        />
      </button>
      <span className="hidden shrink-0 items-center gap-0.5 group-hover/section:flex group-focus-within/section:flex">
        {row.section === "staged" ? (
          <PanelIconButton
            size="row"
            label="Unstage all changes"
            disabled={disabled}
            onClick={() => void onUnstageAll()}
          >
            <HugeiconsIcon icon={MinusSignIcon} size={13} strokeWidth={2} />
          </PanelIconButton>
        ) : (
          <>
            <PanelIconButton
              size="row"
              label="Discard all unstaged changes"
              disabled={disabled}
              danger
              onClick={onDiscardAll}
            >
              <HugeiconsIcon
                icon={ArrowTurnBackwardIcon}
                size={13}
                strokeWidth={1.85}
              />
            </PanelIconButton>
            <PanelIconButton
              size="row"
              label="Stage all changes"
              disabled={disabled}
              onClick={() => void onStageAll()}
            >
              <HugeiconsIcon icon={PlusSignIcon} size={13} strokeWidth={2} />
            </PanelIconButton>
          </>
        )}
      </span>
      <span className="shrink-0 pl-1 font-normal tabular-nums text-muted-foreground/80">
        {row.count}
      </span>
    </div>
  );
}

const EntryRow = memo(function EntryRow({
  row,
  focused,
  selected,
  actionBusy,
  repoRoot,
  onFocusRow,
  onSelectEntry,
  onStageEntry,
  onUnstageEntry,
  onDiscardEntry,
  onOpenFile,
}: RowRendererProps & {
  row: Extract<RowDescriptor, { kind: "entry" }>;
}) {
  const entry = row.entry;
  const isStaged = entry.mode === "+";
  const isSelected =
    selected?.path === entry.path && selected?.mode === entry.mode;
  const fileName = basename(entry.path);
  const pathLabel = entryPathLabel(entry);
  const isStageBusy =
    actionBusy === `stage:${entry.path}` ||
    actionBusy === `unstage:${entry.path}`;
  const isDiscardBusy = actionBusy === `discard:${entry.path}`;
  const disabled = actionBusy !== null;

  const absolutePath = repoRoot
    ? joinPath(repoRoot.replace(/\\/g, "/"), entry.path.replace(/\\/g, "/"))
    : null;
  const isDeleted = entry.statusCode === "D";
  const revealLabel = IS_MAC ? "Reveal in Finder" : "Reveal in File Manager";

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          id={`scm-row-${row.key}`}
          data-focused={focused || undefined}
          data-selected={isSelected || undefined}
          role="option"
          aria-selected={isSelected}
          onMouseDown={() => onFocusRow(row.key)}
          className={cn(
            "group flex h-[30px] items-center gap-1.5 rounded-md px-2 transition-colors",
            isSelected || focused
              ? "bg-accent text-foreground"
              : "hover:bg-accent/60",
          )}
        >
          <button
            type="button"
            onClick={() => {
              onFocusRow(row.key);
              void onSelectEntry(entry);
            }}
            className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left outline-none"
          >
            <FileIcon name={fileName} className="size-4 shrink-0" />
            <div className="flex min-w-0 flex-1 items-baseline gap-1.5 leading-none">
              <span
                className={cn(
                  "truncate text-[13px] leading-tight",
                  isSelected || focused
                    ? "font-medium text-foreground"
                    : "text-foreground/90",
                  pathLabel ? "max-w-[60%] shrink-0" : "min-w-0 flex-1",
                )}
              >
                {fileName}
              </span>
              {pathLabel ? (
                <span className="min-w-0 flex-1 truncate text-xs leading-tight text-muted-foreground">
                  {pathLabel}
                </span>
              ) : null}
            </div>
          </button>

          <span className="hidden shrink-0 items-center gap-0.5 group-hover:flex group-focus-within:flex">
            {!isStaged ? (
              <PanelIconButton
                size="row"
                label={`Discard ${entry.path}`}
                disabled={disabled}
                danger
                stopPropagation
                onClick={() => onDiscardEntry(entry)}
              >
                {isDiscardBusy ? (
                  <Spinner className="size-3" />
                ) : (
                  <HugeiconsIcon
                    icon={ArrowTurnBackwardIcon}
                    size={13}
                    strokeWidth={1.85}
                  />
                )}
              </PanelIconButton>
            ) : null}
            <PanelIconButton
              size="row"
              label={
                isStaged ? `Unstage ${entry.path}` : `Stage ${entry.path}`
              }
              disabled={disabled}
              stopPropagation
              onClick={() =>
                void (isStaged ? onUnstageEntry(entry) : onStageEntry(entry))
              }
            >
              {isStageBusy ? (
                <Spinner className="size-3" />
              ) : (
                <HugeiconsIcon
                  icon={isStaged ? MinusSignIcon : PlusSignIcon}
                  size={13}
                  strokeWidth={2}
                />
              )}
            </PanelIconButton>
          </span>

          <span
            title={entry.statusLabel}
            className={cn(
              "inline-flex w-4 shrink-0 justify-center text-[11px] font-semibold tabular-nums",
              statusLetterClass(entry.statusCode),
            )}
          >
            {entry.statusCode}
          </span>
        </div>
      </ContextMenuTrigger>

      <ContextMenuContent className={COMPACT_CONTENT}>
        <ContextMenuItem
          className={COMPACT_ITEM}
          onSelect={() => {
            onFocusRow(row.key);
            void onSelectEntry(entry);
          }}
        >
          Open diff
        </ContextMenuItem>
        {!isDeleted && onOpenFile && absolutePath ? (
          <ContextMenuItem
            className={COMPACT_ITEM}
            onSelect={() => onOpenFile(absolutePath)}
          >
            Open file
          </ContextMenuItem>
        ) : null}

        <ContextMenuSeparator />

        <ContextMenuItem
          className={COMPACT_ITEM}
          disabled={disabled}
          onSelect={() =>
            void (isStaged ? onUnstageEntry(entry) : onStageEntry(entry))
          }
        >
          {isStaged ? "Unstage" : "Stage"}
        </ContextMenuItem>
        {!isStaged ? (
          <ContextMenuItem
            className={COMPACT_ITEM}
            variant="destructive"
            disabled={disabled}
            onSelect={() => onDiscardEntry(entry)}
          >
            Discard changes
          </ContextMenuItem>
        ) : null}

        <ContextMenuSeparator />

        <ContextMenuItem
          className={COMPACT_ITEM}
          onSelect={() => void copyToClipboard(entry.path.replace(/\\/g, "/"))}
        >
          Copy relative path
        </ContextMenuItem>
        {absolutePath ? (
          <ContextMenuItem
            className={COMPACT_ITEM}
            onSelect={() => void copyToClipboard(absolutePath)}
          >
            Copy absolute path
          </ContextMenuItem>
        ) : null}

        {!isDeleted && absolutePath ? (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem
              className={COMPACT_ITEM}
              onSelect={() => void revealInFinder(absolutePath)}
            >
              {revealLabel}
            </ContextMenuItem>
          </>
        ) : null}
      </ContextMenuContent>
    </ContextMenu>
  );
});
