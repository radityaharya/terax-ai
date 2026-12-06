import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/components/ui/resizable";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { consumeLaunchFiles, getLaunchDir } from "@/lib/launchDir";
import { IS_MAC } from "@/lib/platform";
import { quoteShellArg } from "@/lib/shellQuote";
import { usePresence } from "@/lib/usePresence";
import { useZoom } from "@/lib/useZoom";
import { isMarkdownPath } from "@/lib/utils";
import {
  type AgentLaunchRequest,
  AgentNotificationsBridge,
  findAgentLauncher,
  nextAttentionTarget,
  validateAgentLaunchCommand,
} from "@/modules/agents";
import {
  AGENT_MAX_SIZE,
  AGENT_MIN_WIDTH,
  AgentPanel,
  AgentRunBridge,
  LocalAgentNotificationsBridge,
  SelectionAskAi,
  useAgentPanel,
  useAiBootstrap,
  useAiLiveBridge,
  useChatStore,
  useSelectionAskAi,
} from "@/modules/ai";
import { AiComposerProvider } from "@/modules/ai/lib/composer";
import { native } from "@/modules/ai/lib/native";
import { CommandPalette, createCommandItems } from "@/modules/command-palette";
import { useControlBridge } from "@/modules/control";
import { DockerNotifications, DockerPanel } from "@/modules/docker";
import { ZellijPanel } from "@/modules/zellij";
import {
  type EditorPaneHandle,
  NewEditorDialog,
  useApplyEditorFontSize,
  useEditorFileSync,
} from "@/modules/editor";
import {
  activePin,
  FileExplorer,
  type FileExplorerHandle,
  scopeMemoryRoot,
  useExplorerPinStore,
} from "@/modules/explorer";
import type { GitHistorySearchHandle } from "@/modules/git-history";
import {
  Header,
  type SearchInlineHandle,
  type SearchTarget,
} from "@/modules/header";
import {
  HostEditorDialog,
  HostKeyDialog,
  HostsPanel,
  probeHost,
  refreshHosts,
  SshAuthDialog,
  type SshHost,
  useHostStore,
} from "@/modules/hosts";
import { setLspNavigator } from "@/modules/lsp";
import type { PreviewPaneHandle } from "@/modules/preview";
import { openSettingsWindow } from "@/modules/settings/openSettingsWindow";
import { SettingsDialogHost } from "@/modules/settings/SettingsDialogHost";
import { usePreferencesStore } from "@/modules/settings/preferences";
import { setShowHidden } from "@/modules/settings/store";
import {
  type ShortcutHandlers,
  type ShortcutId,
  shouldDisablePaneSwapShortcut,
  useGlobalShortcuts,
} from "@/modules/shortcuts";
import {
  ActivityBar,
  SIDEBAR_DECK_MAX_WIDTH,
  SIDEBAR_DECK_MIN_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  SidebarDeck,
  useSidebarDeckPanel,
  useSidebarPanel,
} from "@/modules/sidebar";
import {
  SourceControlPanel,
  useRepositoryTargeting,
  useSourceControlContext,
} from "@/modules/source-control";
import {
  SpaceSwitcher,
  useSpacePersistence,
  useSpaces,
  useSpacesBoot,
} from "@/modules/spaces";
import { StatusBar } from "@/modules/statusbar";
import {
  type CloseTabsPlan,
  TabSwitcherHud,
  tabEnv,
  useTabSwitcher,
  useTabs,
  useWindowTitle,
  useWorkspaceCwd,
} from "@/modules/tabs";
import { DEFAULT_SPACE_ID } from "@/modules/tabs/lib/useTabs";
import { planLeafExit } from "@/modules/tabs/lib/planLeafExit";
import {
  clearFocusedTerminal,
  disposeSession,
  findLeafCwd,
  hasLeaf,
  isTerminalSurfaceTarget,
  leafIds,
  navigateFocusedBlocks,
  type PaneBounds,
  ptyIdForLeaf,
  type TerminalPaneHandle,
  useAgentActivityStore,
  useTerminalFileDrop,
  whenSessionReady,
  writeToSession,
} from "@/modules/terminal";
import { focusLeafInput } from "@/modules/terminal/lib/terminalSessionApi";
import type { TerminalSearchController } from "@/modules/terminal/search/TerminalSearchController";
import { bindTerminalWindowFocus } from "@/modules/terminal/ghostty/renderScheduling";
import { subscribeWindowPresentation } from "@/modules/terminal/ghostty/windowPresentation";
import {
  LivePageResizeBridge,
  ThemeProvider,
  useThemeFileEditing,
  WindowActivityBridge,
  WindowVibrancyBridge,
} from "@/modules/theme";
import { UpdaterDialog } from "@/modules/updater";
import {
  LOCAL_WORKSPACE,
  useWorkspaceEnvStore,
  type WorkspaceEnv,
  workspaceScopeKey,
} from "@/modules/workspace";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { CloseDialogs } from "./components/CloseDialogs";
import { WorkspaceInputBar } from "./components/WorkspaceInputBar";
import { WorkspaceSurface } from "./components/WorkspaceSurface";
import {
  hasOpenPathTab,
  renamedPath,
  spacesEmptiedByTabs,
} from "./hooks/tabCloseGuards";
import { useAppCloseGuard } from "./hooks/useAppCloseGuard";
import { useTabCloseGuards } from "./hooks/useTabCloseGuards";
import { useWorkspaceSwitcher } from "./hooks/useWorkspaceSwitcher";

// Real-application benchmark driver (scripts/app-lab). `__TERAX_BENCH__` is the literal `false`
// in a normal build, so this is `null` and neither the import nor its chunk is emitted.
const BenchBridge = __TERAX_BENCH__
  ? lazy(() => import("@/bench/BenchBridge"))
  : null;

export default function App() {
  const {
    tabs,
    activeId,
    setActiveId,
    allocId,
    booted,
    replaceTabs,
    moveTabToSpace,
    reorderTab,
    reorderTabByGap,
    newTabInSpace,
    removeTabsForSpace,
    markBooted,
    setActiveSpaceForNewTabs,
    newTab,
    newTabWithEnv,
    newBlockTab,
    newAgentTab,
    newAgentGroupTab,
    newPrivateTab,
    openFileTab,
    pinTab,
    newPreviewTab,
    newMarkdownTab,
    setMarkdownView,
    setOverrideLanguage,
    openAiDiffTab,
    closeAiDiffTab,
    openGitDiffTab,
    openCommitHistoryTab,
    openCommitFileDiffTab,
    openDockerLogsTab,
    newDockerExecTab,
    newZellijAttachTab,
    closeTab,
    closeTabs,
    updateTab,
    selectByIndex,
    setLeafCwd,
    focusPane,
    focusNextPaneInTab,
    swapActivePaneInDirection,
    splitActivePane,
    closeActivePane,
    closePaneByLeaf,
    resetWorkspace,
  } = useTabs(getLaunchDir() ? { cwd: getLaunchDir() } : undefined);

  // Mirror `tabs` into a ref so callbacks scheduled with `setTimeout`
  // (e.g. cdInNewTab) read the latest pane state instead of a stale closure.
  const tabsRef = useRef(tabs);
  const activeIdRef = useRef(activeId);
  // Wired into DockerPanel so container rows can open logs/exec tabs
  // without prop-drilling through the sidebar ternary.
  const openDockerLogsTabRef = useRef(openDockerLogsTab);
  openDockerLogsTabRef.current = openDockerLogsTab;
  const newDockerExecTabRef = useRef(newDockerExecTab);
  newDockerExecTabRef.current = newDockerExecTab;
  const newZellijAttachTabRef = useRef(newZellijAttachTab);
  newZellijAttachTabRef.current = newZellijAttachTab;

  const activeTerminalTab = useMemo(() => {
    const t = tabs.find((x) => x.id === activeId);
    return t && t.kind === "terminal" ? t : null;
  }, [tabs, activeId]);
  const activeLeafId = activeTerminalTab?.activeLeafId ?? null;

  const searchAddons = useRef<Map<number, TerminalSearchController>>(new Map());
  const [activeSearchAddon, setActiveSearchAddon] =
    useState<TerminalSearchController | null>(null);
  const searchInlineRef = useRef<SearchInlineHandle | null>(null);
  const terminalRefs = useRef<Map<number, TerminalPaneHandle>>(new Map());
  const editorRefs = useRef<Map<number, EditorPaneHandle>>(new Map());
  const previewRefs = useRef<Map<number, PreviewPaneHandle>>(new Map());
  const [activeEditorHandle, setActiveEditorHandle] =
    useState<EditorPaneHandle | null>(null);
  const [gitHistoryHandle, setGitHistoryHandle] =
    useState<GitHistorySearchHandle | null>(null);
  const { zoomIn, zoomOut, zoomReset } = useZoom();
  useApplyEditorFontSize();
  const terminalPathDropTarget = useTerminalFileDrop();
  const explorerRef = useRef<FileExplorerHandle>(null);

  // Drives session disposal off the pane tree, not React lifecycles —
  // split/unsplit re-mount components but the leaf is still live.
  const liveLeavesRef = useRef<Set<number>>(new Set());

  const clearWorkspaceState = useCallback(() => {
    for (const id of liveLeavesRef.current) disposeSession(id);
    searchAddons.current.clear();
    terminalRefs.current.clear();
    editorRefs.current.clear();
    previewRefs.current.clear();
    setActiveSearchAddon(null);
    setActiveEditorHandle(null);
  }, []);

  const workspaceEnv = useWorkspaceEnvStore((s) => s.env);
  const setWorkspaceEnv = useWorkspaceEnvStore((s) => s.setEnv);
  const { home, launchCwd, launchCwdResolved, adoptWorkspaceEnv } =
    useWorkspaceSwitcher({
      tabsRef,
      workspaceEnv,
      setWorkspaceEnv,
      resetWorkspace,
      clearWorkspaceState,
    });

  const activeSpaceId = useSpaces((s) => s.activeId);
  const spacesHydrated = useSpaces((s) => s.hydrated);
  const activeSpaceIdRef = useRef(activeSpaceId);
  useLayoutEffect(() => {
    tabsRef.current = tabs;
    activeIdRef.current = activeId;
    activeSpaceIdRef.current = activeSpaceId;
  }, [tabs, activeId, activeSpaceId]);
  const sourceControlSpaceId = activeSpaceId ?? DEFAULT_SPACE_ID;

  // Per-tab model: the status-bar env picker never tears anything down.
  // SSH picks open a tab on that host (same as Hosts panel); local/WSL
  // picks open a tab in that env. Nothing existing is closed or reset.
  // Defined before handleConnectHost would create a use-before-declare, so
  // the connect goes through a ref updated below.
  const handleConnectHostRef = useRef<(host: SshHost) => Promise<boolean>>(() =>
    Promise.resolve(false),
  );
  const handleWorkspaceChange = useCallback(
    async (env: WorkspaceEnv) => {
      if (env.kind === "ssh") {
        const host = useHostStore
          .getState()
          .hosts.find((h) => h.id === env.hostId);
        if (host) {
          await handleConnectHostRef.current(host);
          return;
        }
      }
      if (env.kind === "local") {
        newTab(home ?? undefined, LOCAL_WORKSPACE);
        return;
      }
      newTab(undefined, env);
    },
    [home, newTab],
  );

  useSpacesBoot({
    ready: launchCwdResolved,
    launchCwd,
    home,
    allocId,
    replaceTabs,
    markBooted,
    setActiveSpaceForNewTabs,
    adoptWorkspaceEnv,
  });

  useSpacePersistence({
    tabs,
    activeId,
    activeSpaceId: activeSpaceId ?? DEFAULT_SPACE_ID,
    enabled: spacesHydrated,
  });

  const prevSpaceRef = useRef(activeSpaceId);
  useEffect(() => {
    if (!spacesHydrated || !activeSpaceId) return;
    setActiveSpaceForNewTabs(activeSpaceId);
    const prev = prevSpaceRef.current;
    prevSpaceRef.current = activeSpaceId;
    if (prev === null || prev === activeSpaceId) return;
    const inSpace = tabsRef.current.filter((t) => t.spaceId === activeSpaceId);
    if (inSpace.length === 0) return;
    // Keep the active tab if it already belongs to the newly active space (a
    // cross-space jump set it explicitly); else fall to the space's last tab.
    // The active-tab effect below mirrors the tab's env to global.
    if (inSpace.some((t) => t.id === activeId)) return;
    setActiveId(inSpace[inSpace.length - 1].id);
  }, [
    activeSpaceId,
    activeId,
    spacesHydrated,
    setActiveSpaceForNewTabs,
    setActiveId,
  ]);

  // Per-tab hosts: the global workspace env mirrors the ACTIVE TAB's env.
  // Switching tabs between hosts swaps explorer/git/terminal routing without
  // touching other tabs; background tabs keep their own env + live sessions.
  //
  // useLayoutEffect (not useEffect) is load-bearing here: on a tab switch,
  // FileExplorer/useFileTree re-fires its own effect off the new rootPath
  // in the SAME commit. Ordinary effects run children-before-parents, so a
  // plain useEffect here could still point sshHostId()/currentWorkspaceEnv()
  // at the PREVIOUS host when that child fetch goes out — the request lands
  // on the wrong agent and gets rejected as "outside the authorized
  // workspace". Layout effects across the whole tree all run before any
  // passive effects, so this guarantees the store is re-pointed at the new
  // tab's host first (setWorkspaceEnv inside adoptWorkspaceEnv is
  // synchronous; only the home-resolution after it is async).
  useLayoutEffect(() => {
    if (!spacesHydrated || !booted) return;
    const tab = tabsRef.current.find((t) => t.id === activeId);
    if (!tab) return;
    const env = tabEnv(tab);
    void adoptWorkspaceEnv(env);
    // The Hosts sidebar dot only ever reflects `connections[hostId]`,
    // which HostsPanel's probeHost() flow sets — but tabs restored at
    // boot (or opened via the new-tab host picker) never go through that
    // flow, so a genuinely live, streaming SSH tab shows a permanently
    // gray "Unknown" dot. This is the choke point for every path that
    // makes an SSH tab active; mark that host online here too, unless a
    // probe is already resolving it (checking) or it needs attention
    // (auth/host-key) — those states must win over "it's just active".
    if (env.kind === "ssh") {
      const current = useHostStore.getState().connections[env.hostId];
      const settled =
        current?.state === "checking" ||
        current?.state === "needs-auth" ||
        current?.state === "host-key" ||
        current?.state === "online";
      if (!settled) {
        // Home is cosmetic here (HostsPanel shows it as the row detail
        // line); leave it blank rather than probing — a real probeHost()
        // call will fill it in properly if the user opens Hosts.
        useHostStore.getState().setConnection(env.hostId, {
          state: "online",
          home: "",
        });
      }
    }
  }, [activeId, tabs, spacesHydrated, booted, adoptWorkspaceEnv]);

  const [switcherOpen, setSwitcherOpen] = useState(false);

  const spaceTabs = useMemo(
    () => tabs.filter((t) => t.spaceId === (activeSpaceId ?? DEFAULT_SPACE_ID)),
    [tabs, activeSpaceId],
  );

  const {
    sidebarRef,
    sidebarWidthRef,
    sidebarView,
    sidebarCollapsed,
    initialSidebarCollapsed,
    persistSidebarCollapsed,
    toggleSidebar,
    cycleSidebarView,
    openSidebarView,
    persistSidebarWidth,
    toggleExplorerFocus,
  } = useSidebarPanel(explorerRef);

  // Real resizable third pane for sidebar detail surfaces (Docker
  // inspect/logs/exec today; any sidebar view can push a card). Sits
  // between the sidebar list and the workspace, never covers either.
  const {
    deckRef,
    card: sidebarDeckCard,
    closeDeck: closeSidebarDeck,
    persistDeckWidth,
  } = useSidebarDeckPanel();

  const [newEditorOpen, setNewEditorOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [paletteInitialMode, setPaletteInitialMode] = useState<
    "commands" | "content"
  >("commands");
  const openCommandPalette = useCallback(
    (mode: "commands" | "content" = "commands") => {
      setPaletteInitialMode(mode);
      setCommandPaletteOpen(true);
    },
    [],
  );
  const focusInput = useChatStore((s) => s.focusInput);
  const openPanel = useChatStore((s) => s.openPanel);
  const {
    panelRef: agentRef,
    widthRef: agentWidthRef,
    initialOpen: initialAgentOpen,
    panelOpen,
    onResize: onAgentResize,
    persistWidth: persistAgentWidth,
  } = useAgentPanel();
  const setLive = useChatStore((s) => s.setLive);
  const respondToApproval = useChatStore((s) => s.respondToApproval);

  const { hasComposer } = useAiBootstrap();

  const activeTab = tabs.find((t) => t.id === activeId);
  const isTerminalTab = activeTab?.kind === "terminal";
  const isBlockTab = activeTerminalTab?.blocks === true;
  const isEditorTab = activeTab?.kind === "editor";
  const isGitHistoryTab = activeTab?.kind === "git-history";

  useEditorFileSync({ tabs, tabsRef, editorRefs });
  useThemeFileEditing({ tabsRef, openFileTab });

  const activeSpace = useSpaces((s) =>
    activeSpaceId
      ? (s.spaces.find((sp) => sp.id === activeSpaceId) ?? null)
      : null,
  );
  const { explorerRoot, inheritedCwdForNewTab } = useWorkspaceCwd(
    activeTab,
    tabs,
    launchCwd ?? home,
    workspaceEnv,
    activeSpace?.root ?? null,
  );

  // Explorer memory (Tabby-style): per scope-key (local | wsl:<d> |
  // ssh:<host>) the explorer remembers the last directory it showed and
  // keeps showing it until the FOCUSED pane cds somewhere else. Switching
  // tabs never moves the tree — only a cd in the focused leaf, an explicit
  // reveal, or unpin does. A pin locks the tree to one directory.
  const explorerPin = useExplorerPinStore((s) => s.pin);
  const toggleExplorerPin = useExplorerPinStore((s) => s.togglePin);
  const explorerMemory = useExplorerPinStore((s) => s.memory);
  const rememberExplorerRoot = useExplorerPinStore((s) => s.remember);
  const activeTabHostId =
    activeTab && tabEnv(activeTab).kind === "ssh"
      ? (tabEnv(activeTab) as { hostId: string }).hostId
      : null;
  const activeScopeKey = workspaceScopeKey(
    activeTab ? tabEnv(activeTab) : workspaceEnv,
  );
  const pinnedExplorerRoot = activePin(explorerPin, activeTabHostId);
  const explorerPinned = pinnedExplorerRoot !== null;
  // Followed root: the focused leaf's cwd when it belongs to the active
  // scope; otherwise the remembered root for this scope; otherwise the
  // legacy derived root (first paint / cold tabs).
  const focusedScopeMatches =
    activeTab?.kind === "terminal" &&
    workspaceScopeKey(tabEnv(activeTab)) === activeScopeKey;
  const focusedCwd =
    focusedScopeMatches && activeTab?.kind === "terminal"
      ? (findLeafCwd(activeTab.paneTree, activeTab.activeLeafId) ??
        activeTab.cwd ??
        null)
      : null;
  const followedRoot =
    focusedCwd ??
    scopeMemoryRoot(explorerMemory, activeScopeKey) ??
    explorerRoot;
  const handleToggleExplorerPin = useCallback(() => {
    const target = pinnedExplorerRoot ?? followedRoot;
    if (target) toggleExplorerPin(target, activeTabHostId);
  }, [pinnedExplorerRoot, followedRoot, toggleExplorerPin, activeTabHostId]);

  // Remember what the explorer shows per scope. Fires on focused-leaf cd
  // and on explicit reveals (both flow through followedRoot); tab switches
  // keep the old memory because focusedCwd belongs to another scope... no —
  // focusedCwd IS the new tab's cwd. Guard: only remember when the focused
  // leaf actually changed cwd (OSC 7), not on tab activation. The leaf cwd
  // map below tracks the last-seen cwd per leaf; a change means a real cd.
  const seenLeafCwds = useRef(new Map<number, string>());
  useEffect(() => {
    if (explorerPinned) return;
    if (activeTab?.kind !== "terminal") return;
    const leafId = activeTab.activeLeafId;
    const cwd =
      findLeafCwd(activeTab.paneTree, leafId) ?? activeTab.cwd ?? null;
    if (!cwd) return;
    // SSH + local paths must never cross scopes: only remember when the
    // cwd belongs to the active scope's world.
    const tabScope = workspaceScopeKey(tabEnv(activeTab));
    if (tabScope !== activeScopeKey) return;
    if (seenLeafCwds.current.get(leafId) === cwd) return;
    seenLeafCwds.current.set(leafId, cwd);
    rememberExplorerRoot(tabScope, cwd);
  }, [
    tabs,
    activeId,
    activeTab,
    activeScopeKey,
    explorerPinned,
    rememberExplorerRoot,
  ]);

  const effectiveExplorerRoot = pinnedExplorerRoot ?? followedRoot;
  useWindowTitle(activeTab, effectiveExplorerRoot);

  useEffect(() => {
    setActiveSearchAddon(
      activeLeafId !== null
        ? (searchAddons.current.get(activeLeafId) ?? null)
        : null,
    );
    setActiveEditorHandle(editorRefs.current.get(activeId) ?? null);
  }, [activeId, activeLeafId]);

  const handleSearchReady = useCallback(
    (leafId: number, addon: TerminalSearchController) => {
      searchAddons.current.set(leafId, addon);
      if (leafId === activeLeafId) setActiveSearchAddon(addon);
    },
    [activeLeafId],
  );

  const disposeTab = useCallback(
    (id: number) => {
      // Terminal-leaf-keyed maps (terminalRefs/searchAddons) are pruned by
      // the effect below as the pane tree changes; only the tab-id-keyed
      // handles need explicit cleanup here.
      editorRefs.current.delete(id);
      previewRefs.current.delete(id);
      closeTab(id);
    },
    [closeTab],
  );

  const disposeTabs = useCallback(
    (anchorId: number, plan: CloseTabsPlan) => {
      const closedIds = closeTabs(anchorId, plan);
      for (const id of closedIds) {
        editorRefs.current.delete(id);
        previewRefs.current.delete(id);
      }
    },
    [closeTabs],
  );

  const disposeDeletedTabs = useCallback(
    (ids: number[]) => {
      if (ids.length === 0) return;
      for (const spaceId of spacesEmptiedByTabs(tabsRef.current, ids)) {
        const root = useSpaces
          .getState()
          .spaces.find((s) => s.id === spaceId)?.root;
        newTabInSpace(spaceId, root ?? undefined);
      }
      for (const id of ids) disposeTab(id);
    },
    [disposeTab, newTabInSpace],
  );

  const {
    pendingCloseTab,
    pendingTerminalCloseTab,
    pendingDeleteTabs,
    pendingCloseMany,
    closeManyConfirming,
    handleClose,
    handleCloseTabsToRight,
    handleCloseOtherTabs,
    confirmClose,
    cancelClose,
    confirmTerminalClose,
    cancelTerminalClose,
    confirmDeleteClose,
    cancelDeleteClose,
    confirmCloseMany,
    cancelCloseMany,
    handlePathsDeleted,
  } = useTabCloseGuards({
    tabs,
    activeId,
    disposeTab,
    disposeDeletedTabs,
    disposeTabs,
  });

  const { pendingAppClose, confirmAppClose, cancelAppClose } =
    useAppCloseGuard(tabsRef);

  useEffect(() => {
    const live = new Set<number>();
    for (const t of tabs) {
      if (t.kind === "terminal") {
        for (const id of leafIds(t.paneTree)) live.add(id);
      }
    }
    for (const id of liveLeavesRef.current) {
      if (!live.has(id)) disposeSession(id);
    }
    liveLeavesRef.current = live;
    for (const k of [...terminalRefs.current.keys()])
      if (!live.has(k)) terminalRefs.current.delete(k);
    for (const k of [...searchAddons.current.keys()])
      if (!live.has(k)) searchAddons.current.delete(k);
  }, [tabs]);

  useEffect(() => {
    const tab = tabsRef.current.find((t) => t.id === activeId);
    if (tab?.kind !== "terminal") return;
    const ptyIds = leafIds(tab.paneTree).flatMap((leafId) => {
      const ptyId = ptyIdForLeaf(leafId);
      return ptyId === null ? [] : [ptyId];
    });
    useAgentActivityStore.getState().acknowledgeAttention(ptyIds);
  }, [activeId]);

  // Most-recently-used tab ids, most recent first, pruned to live tabs. Drives
  // the Ctrl+Tab quick switcher so it cycles by recency, not strip order.
  const mruRef = useRef<number[]>([activeId]);
  useEffect(() => {
    mruRef.current = [
      activeId,
      ...mruRef.current.filter((id) => id !== activeId),
    ];
  }, [activeId]);
  useEffect(() => {
    const live = new Set(tabs.map((t) => t.id));
    mruRef.current = mruRef.current.filter((id) => live.has(id));
  }, [tabs]);

  const getSwitcherOrder = useCallback(() => {
    const space = activeSpaceId ?? DEFAULT_SPACE_ID;
    const inSpace = tabsRef.current
      .filter((t) => t.spaceId === space)
      .map((t) => t.id);
    const present = new Set(inSpace);
    const ordered = mruRef.current.filter((id) => present.has(id));
    for (const id of inSpace) if (!ordered.includes(id)) ordered.push(id);
    return [activeId, ...ordered.filter((id) => id !== activeId)];
  }, [activeId, activeSpaceId]);

  const { state: switcherState, step: stepSwitcher } = useTabSwitcher({
    getOrder: getSwitcherOrder,
    onCommit: (id) => {
      if (tabsRef.current.some((t) => t.id === id)) setActiveId(id);
    },
  });

  const cycleSpace = useCallback((delta: 1 | -1) => {
    const { spaces, activeId: sid, setActive } = useSpaces.getState();
    if (spaces.length < 2) return;
    const idx = spaces.findIndex((s) => s.id === sid);
    const next = (idx + delta + spaces.length) % spaces.length;
    setActive(spaces[next].id);
  }, []);

  const captureActiveSelection = useCallback((): string | null => {
    const t = tabs.find((x) => x.id === activeId);
    if (!t) return null;
    if (t.kind === "terminal") {
      const lid = t.activeLeafId;
      return terminalRefs.current.get(lid)?.getSelection() ?? null;
    }
    if (t.kind === "editor") {
      return editorRefs.current.get(activeId)?.getSelection() ?? null;
    }
    return null;
  }, [tabs, activeId]);

  const togglePanelAndFocus = useCallback(() => {
    if (panelOpen) {
      useChatStore.getState().closePanel();
    } else {
      openPanel();
      focusInput(null);
    }
  }, [panelOpen, openPanel, focusInput]);

  const attachSelection = useChatStore((s) => s.attachSelection);

  const handleAttachFileToAgent = useCallback(
    (path: string) => {
      // Dispatch a window event the composer listens for. Same pattern as
      // selections — keeps file-explorer decoupled from the AI module.
      window.dispatchEvent(
        new CustomEvent<string>("terax:ai-attach-file", { detail: path }),
      );
      openPanel();
      focusInput(null);
    },
    [openPanel, focusInput],
  );

  const askFromSelection = useCallback(() => {
    const selection = captureActiveSelection();
    if (!selection || !selection.trim()) {
      focusInput(null);
      return;
    }
    const source: "terminal" | "editor" =
      activeTab?.kind === "editor" ? "editor" : "terminal";
    attachSelection(selection, source);
  }, [
    captureActiveSelection,
    focusInput,
    attachSelection,
    activeTab,
  ]);

  const { askPopup, setAskPopup, onAskFromSelection } = useSelectionAskAi({
    captureActiveSelection,
    askFromSelection,
  });
  const askPresence = usePresence(Boolean(askPopup), 120);

  // A local path (Windows drive, backslashes) must never reach a remote
  // shell as cwd.
  function looksLikeLocalCwd(s: string): boolean {
    return s.includes("\\") || /^[A-Za-z]:/.test(s) || s.startsWith("\\\\");
  }

  // In SSH spaces a stale local inherited cwd would kill the remote
  // shell (guarded server-side, but the tab would land at home anyway).
  // Prefer the active remote cwd; fall back to the space root.
  const sshSafeCwd = useCallback((): string | undefined => {
    if (workspaceEnv.kind !== "ssh") return inheritedCwdForNewTab();
    const inherited = inheritedCwdForNewTab();
    if (inherited && !looksLikeLocalCwd(inherited)) return inherited;
    return (
      useSpaces.getState().spaces.find((s) => s.id === activeSpaceIdRef.current)
        ?.root ?? undefined
    );
  }, [workspaceEnv, inheritedCwdForNewTab]);

  const openNewTab = useCallback(() => {
    newTab(sshSafeCwd());
  }, [newTab, sshSafeCwd]);

  const openNewPrivateTab = useCallback(() => {
    newPrivateTab(inheritedCwdForNewTab());
  }, [newPrivateTab, inheritedCwdForNewTab]);

  const openNewBlockTab = useCallback(() => {
    newBlockTab(inheritedCwdForNewTab());
  }, [newBlockTab, inheritedCwdForNewTab]);

  const launchAgentGroup = useCallback(
    (request: AgentLaunchRequest) => {
      const command = validateAgentLaunchCommand(request.command);
      if (!command.ok) return;
      const launcher = findAgentLauncher(request.agent);
      const title =
        request.instances === 1
          ? launcher.label
          : `${launcher.label} × ${request.instances}`;
      const { leafIds: agentLeafIds } = newAgentGroupTab(
        inheritedCwdForNewTab(),
        title,
        request.instances,
      );
      const hooksReady = launcher.supportsHooks
        ? invoke("agent_enable_hooks", {
            agent: request.agent,
          }).catch((error) => {
            console.warn(
              `[terax] could not enable ${request.agent} notifications:`,
              error,
            );
          })
        : Promise.resolve();

      for (const leafId of agentLeafIds) {
        void (async () => {
          await Promise.all([whenSessionReady(leafId), hooksReady]);
          if (!writeToSession(leafId, `${command.command}\r`)) {
            console.error(
              `[terax] agent terminal ${leafId} closed before launch`,
            );
          }
        })();
      }
    },
    [inheritedCwdForNewTab, newAgentGroupTab],
  );

  const sendCd = useCallback(
    (path: string) => {
      if (activeLeafId === null) return;
      const term = terminalRefs.current.get(activeLeafId);
      if (!term) return;
      term.write(`cd ${quoteShellArg(path)}\r`);
      term.focus();
    },
    [activeLeafId],
  );

  const cdInNewTab = useCallback(
    (path: string) => {
      const tabId = newTab(path);
      setTimeout(() => {
        const tab = tabsRef.current.find((x) => x.id === tabId);
        if (!tab || tab.kind !== "terminal") return;
        const t = terminalRefs.current.get(tab.activeLeafId);
        if (!t) return;
        t.write(`cd ${quoteShellArg(path)}\r`);
        t.focus();
      }, 80);
    },
    [newTab],
  );

  const handleOpenFile = useCallback(
    (path: string, pin?: boolean) => {
      // Markdown opens in its rendered view by default; a per-tab toggle flips
      // it to the raw editor. Other files default to preview (pin=false);
      // explicit actions like context-menu "Open" pass pin=true to persist.
      if (isMarkdownPath(path)) newMarkdownTab(path);
      else openFileTab(path, pin ?? false);
    },
    [openFileTab, newMarkdownTab],
  );

  const openLaunchFiles = useCallback(
    (paths: string[]) => {
      for (const path of paths) handleOpenFile(path, true);
    },
    [handleOpenFile],
  );

  // Warm start: the backend emits once the window already exists. Attach on
  // mount so an "Open With" that lands mid-restore isn't dropped — the backend
  // also seeds the drain-once state, so the boot drain below is the safety net.
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let disposed = false;
    (async () => {
      const off = await listen<string[]>("terax:open-file", (e) => {
        openLaunchFiles(e.payload);
      });
      if (disposed) off();
      else unlisten = off;
    })();
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [openLaunchFiles]);

  // Cold start: files arrive as CLI args (Linux/Windows) or the macOS open-files
  // event, and get_launch_files drains them once. Wait for `booted` — the spaces
  // restore ends in replaceTabs(), which overwrites the whole tab list and would
  // discard a launch tab opened before it, making the file flash open and vanish.
  // Booting first also lands the tab in the restored active space, and lets
  // openFileTab dedupe against a session that already had the file open.
  useEffect(() => {
    if (!booted) return;
    void (async () => {
      openLaunchFiles(await consumeLaunchFiles());
    })();
  }, [booted, openLaunchFiles]);

  const handleExplorerPathRenamed = useCallback(
    (from: string, to: string) => {
      for (const tab of tabsRef.current) {
        if (tab.kind !== "editor" && tab.kind !== "markdown") continue;
        const path = renamedPath(tab.path, from, to);
        if (path === null) continue;
        const i = path.lastIndexOf("/");
        updateTab(tab.id, {
          path,
          title: i === -1 ? path : path.slice(i + 1),
        });
      }
    },
    [updateTab],
  );

  const canReplaceExplorerPath = useCallback(
    (path: string) => !hasOpenPathTab(tabsRef.current, path),
    [],
  );

  const activeSpaceRoot = useSpaces(
    (s) => s.spaces.find((sp) => sp.id === activeSpaceId)?.root ?? null,
  );
  const activeTerminalLeafCwd =
    activeTab?.kind === "terminal"
      ? (findLeafCwd(activeTab.paneTree, activeTab.activeLeafId) ??
        activeTab.cwd ??
        // SSH tabs without shell integration never report OSC 7: show the
        // space root instead of "no directory".
        (workspaceEnv.kind === "ssh" ? activeSpaceRoot : null) ??
        null)
      : null;

  const activeFilePath = (() => {
    if (activeTab?.kind === "editor") return activeTab.path;
    if (activeTab?.kind === "git-diff") {
      if (/^([A-Za-z]:|\/|\\)/.test(activeTab.path)) return activeTab.path;
      const root = activeTab.repoRoot.replace(/[\\/]+$/, "");
      const rel = activeTab.path.replace(/^[\\/]+/, "");
      return `${root}/${rel}`;
    }
    if (activeTab?.kind === "git-commit-file") {
      const root = activeTab.repoRoot.replace(/[\\/]+$/, "");
      const rel = activeTab.path.replace(/^[\\/]+/, "");
      return `${root}/${rel}`;
    }
    return null;
  })();
  const explorerActiveFilePath =
    activeTab?.kind === "editor" || activeTab?.kind === "markdown"
      ? activeTab.path
      : null;
  const isRepositoryContextCurrent = useCallback(
    (spaceId: string, workspaceKey: string) => {
      const currentSpaceId = useSpaces.getState().activeId ?? DEFAULT_SPACE_ID;
      const currentWorkspaceKey = workspaceScopeKey(
        useWorkspaceEnvStore.getState().env,
      );
      return spaceId === currentSpaceId && workspaceKey === currentWorkspaceKey;
    },
    [],
  );
  const openSourceControl = useCallback(() => {
    openSidebarView("source-control");
  }, [openSidebarView]);
  const toggleHiddenFiles = useCallback(() => {
    openSidebarView("explorer");
    void setShowHidden(!usePreferencesStore.getState().showHidden);
  }, [openSidebarView]);
  const {
    repositoryTarget: sourceControlRepositoryTarget,
    openInSourceControl: handleOpenRepositoryInSourceControl,
    openGitHistory: handleOpenGitHistoryForPath,
    followActiveContext: handleFollowRepositoryContext,
  } = useRepositoryTargeting({
    spaceId: sourceControlSpaceId,
    workspaceKey: workspaceScopeKey(workspaceEnv),
    isContextCurrent: isRepositoryContextCurrent,
    openSourceControl,
    openCommitHistoryTab,
  });
  const explorerGitDecorations = usePreferencesStore(
    (s) => s.explorerGitDecorations,
  );
  const { sourceControl, toggleSourceControl, openGitGraphFromContext } =
    useSourceControlContext({
      activeTab,
      tabs,
      activeTerminalLeafCwd,
      // Pinned explorer locks the git context too — badge, panel and target
      // all operate on the pin while it is set.
      explorerRoot: effectiveExplorerRoot,
      launchCwd,
      launchCwdResolved,
      home,
      sidebarView,
      sidebarCollapsed,
      explorerGitDecorations,
      repositoryTarget: sourceControlRepositoryTarget,
      cycleSidebarView,
      openCommitHistoryTab,
    });

  const openPreviewTab = useCallback(
    (url: string) => {
      const id = newPreviewTab(url);
      // Focus the address bar if the URL is empty so the user can type.
      if (!url) {
        setTimeout(() => previewRefs.current.get(id)?.focusAddressBar(), 0);
      }
      return id;
    },
    [newPreviewTab],
  );

  const splitActivePaneInActiveTab = useCallback(
    (dir: "row" | "col") => {
      const t = tabsRef.current.find((x) => x.id === activeId);
      if (!t || t.kind !== "terminal") return;
      splitActivePane(activeId, dir);
    },
    [activeId, splitActivePane],
  );

  const livePaneBounds = useCallback((tabId: number): PaneBounds[] => {
    const tab = document.querySelector<HTMLElement>(
      `[data-terminal-tab="${tabId}"]`,
    );
    if (!tab) return [];
    return [...tab.querySelectorAll<HTMLElement>("[data-pane-leaf]")].flatMap(
      (element) => {
        const id = Number(element.dataset.paneLeaf);
        if (!Number.isFinite(id)) return [];
        const { left, right, top, bottom } = element.getBoundingClientRect();
        return [{ id, left, right, top, bottom }];
      },
    );
  }, []);

  const swapActivePane = useCallback(
    (direction: "left" | "right" | "up" | "down") => {
      swapActivePaneInDirection(activeId, direction, livePaneBounds(activeId));
    },
    [activeId, livePaneBounds, swapActivePaneInDirection],
  );

  const handleCloseTabOrPane = useCallback(() => {
    const t = tabsRef.current.find((x) => x.id === activeId);
    if (t?.kind === "terminal" && leafIds(t.paneTree).length > 1) {
      closeActivePane(activeId);
      return;
    }
    void handleClose(activeId);
  }, [activeId, closeActivePane, handleClose]);

  const [zenMode, setZenMode] = useState(false);

  // Focus an agent's tab, switching to its space first so the header and tab
  // strip don't end up showing a different space than the focused pane.
  const activateAgentTarget = useCallback(
    (tabId: number, leafId: number) => {
      const space = tabsRef.current.find((t) => t.id === tabId)?.spaceId;
      if (space && space !== useSpaces.getState().activeId) {
        useSpaces.getState().setActive(space);
      }
      setActiveId(tabId);
      focusPane(tabId, leafId);
    },
    [setActiveId, focusPane],
  );

  const shortcutHandlers = useMemo<ShortcutHandlers>(
    () => ({
      "commandPalette.open": () => openCommandPalette("commands"),
      "commandPalette.content": () => openCommandPalette("content"),
      "tab.new": openNewTab,
      "tab.newBlock": openNewBlockTab,
      "tab.newPrivate": openNewPrivateTab,
      "tab.newPreview": () => openPreviewTab(""),
      "tab.newEditor": () => setNewEditorOpen(true),
      "tab.close": handleCloseTabOrPane,
      "tab.next": () => stepSwitcher(1),
      "tab.prev": () => stepSwitcher(-1),
      "tab.selectByIndex": (e) =>
        selectByIndex(
          parseInt(e.key, 10) - 1,
          activeSpaceId ?? DEFAULT_SPACE_ID,
        ),
      "space.next": () => cycleSpace(1),
      "space.prev": () => cycleSpace(-1),
      "space.overview": () => setSwitcherOpen(true),
      "pane.splitRight": () => splitActivePaneInActiveTab("row"),
      "pane.splitDown": () => splitActivePaneInActiveTab("col"),
      "pane.focusNext": () => focusNextPaneInTab(activeId, 1),
      "pane.focusPrev": () => focusNextPaneInTab(activeId, -1),
      "pane.swapLeft": () => swapActivePane("left"),
      "pane.swapRight": () => swapActivePane("right"),
      "pane.swapUp": () => swapActivePane("up"),
      "pane.swapDown": () => swapActivePane("down"),
      "pane.source": toggleSourceControl,
      "terminal.clear": () => {
        clearFocusedTerminal();
      },
      "terminal.toggleInput": () => {
        const inAgent = document.activeElement?.closest("[data-agent-panel]");
        if (inAgent) {
          if (activeLeafId != null) focusLeafInput(activeLeafId);
        } else {
          openPanel();
          focusInput(null);
        }
      },
      "blocks.prev": () => navigateFocusedBlocks(-1),
      "blocks.next": () => navigateFocusedBlocks(1),
      "search.focus": () => {
        const editor = editorRefs.current.get(activeId);
        if (editor) editor.openSearch();
        else searchInlineRef.current?.focus();
      },
      "ai.toggle": togglePanelAndFocus,
      "ai.toggleMini": togglePanelAndFocus,
      "ai.askSelection": onAskFromSelection,
      "agent.focusAttention": () => {
        const t = nextAttentionTarget();
        if (t) activateAgentTarget(t.tabId, t.leafId);
      },
      "settings.open": () => void openSettingsWindow(),
      "sidebar.toggle": toggleSidebar,
      "explorer.focus": toggleExplorerFocus,
      "explorer.toggleHidden": toggleHiddenFiles,
      "view.zoomIn": zoomIn,
      "view.zoomOut": zoomOut,
      "view.zoomReset": zoomReset,
      "view.zenMode": () => setZenMode((v) => !v),
      "editor.undo": () => editorRefs.current.get(activeId)?.undo(),
      "editor.redo": () => editorRefs.current.get(activeId)?.redo(),
      "editor.save": () => {
        void editorRefs.current.get(activeId)?.save();
      },
      "editor.aiComplete": () =>
        editorRefs.current.get(activeId)?.triggerAiComplete(),
      "editor.codeComplete": () =>
        editorRefs.current.get(activeId)?.triggerCodeComplete(),
    }),
    [
      activeId,
      activeLeafId,
      openPanel,
      focusInput,
      openCommandPalette,
      stepSwitcher,
      cycleSpace,
      handleCloseTabOrPane,
      openNewTab,
      openNewBlockTab,
      openNewPrivateTab,
      openPreviewTab,
      activeSpaceId,
      selectByIndex,
      splitActivePaneInActiveTab,
      focusNextPaneInTab,
      swapActivePane,
      toggleSourceControl,
      togglePanelAndFocus,
      onAskFromSelection,
      toggleSidebar,
      toggleExplorerFocus,
      toggleHiddenFiles,
      zoomIn,
      zoomOut,
      zoomReset,
      activateAgentTarget,
    ],
  );

  const shortcutsDisabled = useCallback(
    (id: ShortcutId, e: KeyboardEvent) => {
      const terminalPaneCount =
        activeTab?.kind === "terminal"
          ? leafIds(activeTab.paneTree).length
          : null;
      if (shouldDisablePaneSwapShortcut(id, terminalPaneCount)) return true;
      if (
        id === "editor.undo" ||
        id === "editor.redo" ||
        id === "editor.save" ||
        id === "editor.aiComplete" ||
        id === "editor.codeComplete"
      ) {
        return activeTab?.kind !== "editor";
      }
      if (id === "ai.askSelection") {
        const target =
          (e.target as HTMLElement | null) ?? document.activeElement;
        const inTerminal = isTerminalSurfaceTarget(target);
        if (!inTerminal) return false;
        const sel = captureActiveSelection();
        return !sel?.trim();
      }
      if (id === "terminal.clear") {
        // Only intercept ⌘K while a terminal is focused; elsewhere let the key
        // fall through (we never preventDefault when disabled).
        const target =
          (e.target as HTMLElement | null) ?? document.activeElement;
        return !isTerminalSurfaceTarget(target);
      }
      if (
        id === "terminal.toggleInput" ||
        id === "blocks.prev" ||
        id === "blocks.next"
      ) {
        return !(activeTab?.kind === "terminal" && activeTab.blocks === true);
      }
      if (id === "sidebar.toggle") {
        // Ctrl+B is also Claude Code's "run in background" key. While a terminal
        // is focused, let Ctrl+B reach the shell/Claude instead of toggling the
        // sidebar. Ctrl+Shift+B (second binding) still toggles it from anywhere.
        const target =
          (e.target as HTMLElement | null) ?? document.activeElement;
        const inTerminal = isTerminalSurfaceTarget(target);
        // Only defer the plain (no-shift) Ctrl/⌘+B binding; the Shift variant
        // is the always-on toggle and is never claimed by the terminal.
        return inTerminal && !e.shiftKey;
      }
      return false;
    },
    [activeTab, captureActiveSelection],
  );

  useGlobalShortcuts(shortcutHandlers, { isDisabled: shortcutsDisabled });

  const registerTerminalHandle = useCallback(
    (leafId: number, h: TerminalPaneHandle | null) => {
      if (h) terminalRefs.current.set(leafId, h);
      else terminalRefs.current.delete(leafId);
    },
    [],
  );

  const registerEditorHandle = useCallback(
    (id: number, h: EditorPaneHandle | null) => {
      if (h) {
        editorRefs.current.set(id, h);
        const pending = pendingEditorNavigation.current.get(id);
        if (pending != null) {
          pendingEditorNavigation.current.delete(id);
          if (pending.line === undefined) h.focus();
          else h.gotoLine(pending.line, { focus: pending.focus });
        }
      } else {
        editorRefs.current.delete(id);
      }
      if (id === activeId) setActiveEditorHandle(h);
    },
    [activeId],
  );

  const registerPreviewHandle = useCallback(
    (id: number, h: PreviewPaneHandle | null) => {
      if (h) previewRefs.current.set(id, h);
      else previewRefs.current.delete(id);
    },
    [],
  );

  const handlePreviewUrl = useCallback(
    (id: number, url: string) => updateTab(id, { url }),
    [updateTab],
  );

  const authorizedCwds = useRef(new Set<string>());
  const handleTerminalCwd = useCallback(
    (leafId: number, cwd: string) => {
      // docker exec tabs report container-internal paths (e.g. /app):
      // record them on the leaf for display, but never let them drive the
      // explorer root or the auth registry — they belong to the container
      // filesystem, not the host workspace.
      const tab = tabsRef.current.find(
        (t) => t.kind === "terminal" && hasLeaf(t.paneTree, leafId),
      );
      if (tab?.kind === "terminal" && tab.dockerExec) {
        setLeafCwd(leafId, cwd);
        return;
      }
      setLeafCwd(leafId, cwd);
      // SSH cwds are remote paths: they authorize on the remote agent, never
      // in the local registry. Authorizing them locally would canonicalize a
      // remote path against the local FS.
      if (workspaceEnv.kind === "ssh") return;
      if (cwd && !authorizedCwds.current.has(cwd)) {
        authorizedCwds.current.add(cwd);
        native.workspaceAuthorize(cwd).catch(() => {
          authorizedCwds.current.delete(cwd);
        });
      }
    },
    [setLeafCwd, workspaceEnv],
  );

  const handleFocusLeaf = useCallback(
    (tabId: number, leafId: number) => focusPane(tabId, leafId),
    [focusPane],
  );

  const onActivateAgent = activateAgentTarget;

  const onActivateLocalAgent = useCallback(() => {
    openPanel();
    focusInput(null);
  }, [openPanel, focusInput]);

  const handleLeafExit = useCallback(
    (leafId: number, code: number) => {
      const all = tabsRef.current;
      const tab = all.find(
        (t) => t.kind === "terminal" && hasLeaf(t.paneTree, leafId),
      );
      if (!tab || tab.kind !== "terminal") return;
      // Remote tabs (SSH, docker exec, zellij attach) stay open and show a
      // "Connection lost — Reconnect" overlay instead of closing; a clean
      // zellij detach (exit 0) is treated as an intentional exit.
      if (
        planLeafExit(
          {
            env: tabEnv(tab),
            dockerExec: tab.dockerExec,
            zellijAttach: tab.zellijAttach,
          },
          code,
        ) === "reconnect"
      )
        return;
      // Last pane of the last tab.
      if (leafIds(tab.paneTree).length === 1 && all.length === 1) {
        if (tab.zellijAttach) {
          // Detaching shouldn't quit the app: drop to a normal shell tab.
          openNewTab();
          closePaneByLeaf(leafId);
        } else {
          // Quit instead of respawning a shell.
          void getCurrentWindow().close();
        }
      } else {
        closePaneByLeaf(leafId);
      }
    },
    [closePaneByLeaf, openNewTab],
  );

  const handleEditorDirty = useCallback(
    (id: number, dirty: boolean) => updateTab(id, { dirty }),
    [updateTab],
  );

  const handleRenameTab = useCallback(
    (id: number, title: string) => updateTab(id, { customTitle: title.trim() }),
    [updateTab],
  );

  const searchTarget = useMemo<SearchTarget>(() => {
    if (isTerminalTab && activeLeafId !== null && activeSearchAddon)
      return {
        kind: "terminal",
        addon: activeSearchAddon,
        focus: () => terminalRefs.current.get(activeLeafId)?.focus(),
      };
    if (isEditorTab && activeEditorHandle)
      return {
        kind: "editor",
        handle: activeEditorHandle,
        focus: () => activeEditorHandle.focus(),
      };
    if (isGitHistoryTab && gitHistoryHandle)
      return {
        kind: "git-history",
        handle: gitHistoryHandle,
        focus: () => {},
      };
    return null;
  }, [
    isTerminalTab,
    isEditorTab,
    isGitHistoryTab,
    activeLeafId,
    activeSearchAddon,
    activeEditorHandle,
    gitHistoryHandle,
  ]);

  const activeCwd = activeTerminalLeafCwd;

  const handleNewSpace = useCallback(() => {
    const { spaces, create, setActive } = useSpaces.getState();
    // Spaces are pure tab groups: no env. The new tab inherits the
    // active tab's env via useTabs, so a space spawned from an SSH tab
    // starts on that host.
    const meta = create({
      name: `Space ${spaces.length + 1}`,
      root: activeCwd ?? home ?? null,
    });
    setActiveSpaceForNewTabs(meta.id);
    newTab(activeCwd ?? undefined);
    setActive(meta.id);
    return meta.id;
  }, [activeCwd, home, newTab, setActiveSpaceForNewTabs]);

  const [hostEditor, setHostEditor] = useState<{
    open: boolean;
    host: SshHost | null;
  }>({ open: false, host: null });
  const [hostKeyPrompt, setHostKeyPrompt] = useState<SshHost | null>(null);
  const [sshAuthPrompt, setSshAuthPrompt] = useState<{
    host: SshHost;
    next: string;
    message: string;
  } | null>(null);

  // Per-tab hosts (Tabby-style): connecting opens a NEW terminal tab on the
  // host in the current space, every time. Tabs are cheap and independent —
  // a second shell on the same host is a normal thing to want, and the tab
  // strip is how you get back to an existing one, so nothing here looks for
  // an existing tab to focus. Existing tabs keep their own env + sessions;
  // the active-tab effect mirrors the new tab's env to global, which swings
  // explorer/git/terminal routing to the remote. Returns true when a tab was
  // opened (callers use this to skip redundant focus work).
  const handleConnectHost = useCallback(
    async (host: SshHost): Promise<boolean> => {
      const env: WorkspaceEnv = { kind: "ssh", hostId: host.id };
      // probeHost already resolved home into the connection status; reuse it
      // instead of a duplicate ssh_home_for handshake per host click.
      const known = useHostStore.getState().connections[host.id];
      const home = known?.state === "online" && known.home ? known.home : null;
      newTabWithEnv(env, home ?? undefined, host.alias);
      return true;
    },
    [newTabWithEnv],
  );
  handleConnectHostRef.current = handleConnectHost;
  // Stable alias for menu callbacks (NewTabMenu) so the Header JSX above
  // doesn't re-render on every handleConnectHost identity change.
  const handleConnectHostRefForMenu = useCallback(
    (host: SshHost) => handleConnectHostRef.current(host),
    [],
  );

  const handleDeleteSpace = useCallback(
    (id: string) => {
      const nextSpaceId = useSpaces.getState().remove(id);
      if (!nextSpaceId) return;
      const root = useSpaces
        .getState()
        .spaces.find((s) => s.id === nextSpaceId)?.root;
      removeTabsForSpace(id, nextSpaceId, root ?? undefined);
    },
    [removeTabsForSpace],
  );

  const handleMoveTab = useCallback(
    (tabId: number, targetSpaceId: string) => {
      if (moveTabToSpace(tabId, targetSpaceId)) {
        useSpaces.getState().setActive(targetSpaceId);
      }
    },
    [moveTabToSpace],
  );

  const handleReorderTab = useCallback(
    (tabId: number, targetTabId: number, edge: "top" | "bottom") => {
      if (reorderTab(tabId, targetTabId, edge)) {
        const target = tabsRef.current.find((x) => x.id === targetTabId);
        if (target) useSpaces.getState().setActive(target.spaceId);
      }
    },
    [reorderTab],
  );

  const handleNewTabInSpace = useCallback(
    (spaceId: string) => {
      const root = useSpaces
        .getState()
        .spaces.find((s) => s.id === spaceId)?.root;
      newTabInSpace(spaceId, root ?? undefined);
    },
    [newTabInSpace],
  );

  const jumpToTab = useCallback(
    (tabId: number) => {
      const t = tabsRef.current.find((x) => x.id === tabId);
      if (!t) return;
      setActiveId(tabId);
      useSpaces.getState().setActive(t.spaceId);
      setSwitcherOpen(false);
    },
    [setActiveId],
  );

  const spaceSwitcher = (
    <SpaceSwitcher
      open={switcherOpen}
      onOpenChange={setSwitcherOpen}
      tabs={tabs}
      onNewSpace={() => void handleNewSpace()}
      onDeleteSpace={handleDeleteSpace}
      onNewTabInSpace={handleNewTabInSpace}
      onJumpTab={jumpToTab}
      onCloseTab={handleClose}
      onMoveTabToSpace={handleMoveTab}
      onReorderTab={handleReorderTab}
      onReorderSpaces={(ids) => useSpaces.getState().reorder(ids)}
    />
  );

  const commandPaletteItems = useMemo(
    () =>
      commandPaletteOpen
        ? createCommandItems({
            tabs,
            activeId,
            searchTarget,
            explorerRoot: effectiveExplorerRoot,
            home,
            openNewTab,
            openNewBlock: openNewBlockTab,
            openNewPrivate: openNewPrivateTab,
            openNewEditor: () => setNewEditorOpen(true),
            openNewPreview: () => openPreviewTab(""),
            openGitGraph: openGitGraphFromContext,
            openHostsPanel: () => openSidebarView("hosts"),
            openDockerPanel: () => openSidebarView("docker"),
            openZellijPanel: () => openSidebarView("zellij"),
            toggleSourceControl,
            closeActiveTabOrPane: handleCloseTabOrPane,
            splitPaneRight: () => splitActivePaneInActiveTab("row"),
            splitPaneDown: () => splitActivePaneInActiveTab("col"),
            focusSearch: () => searchInlineRef.current?.focus(),
            focusExplorerSearch: () => explorerRef.current?.focusSearch(),
            toggleSidebar,
            toggleHiddenFiles,
            toggleAi: togglePanelAndFocus,
            askAiSelection: askFromSelection,
            openSettings: () => void openSettingsWindow(),
            openKeyboardShortcuts: () => void openSettingsWindow("shortcuts"),
            spaces: useSpaces.getState().spaces,
            activeSpaceId,
            openSpacesOverview: () => setSwitcherOpen(true),
            newSpace: () => void handleNewSpace(),
            switchSpace: (id) => useSpaces.getState().setActive(id),
          })
        : [],
    [
      commandPaletteOpen,
      tabs,
      activeId,
      searchTarget,
      explorerRoot,
      effectiveExplorerRoot,
      home,
      openNewTab,
      openNewBlockTab,
      openNewPrivateTab,
      openPreviewTab,
      openGitGraphFromContext,
      toggleSourceControl,
      handleCloseTabOrPane,
      splitActivePaneInActiveTab,
      toggleSidebar,
      toggleHiddenFiles,
      togglePanelAndFocus,
      askFromSelection,
      activeSpaceId,
      handleNewSpace,
    ],
  );

  const pendingEditorNavigation = useRef<
    Map<number, { line?: number; focus: boolean }>
  >(new Map());
  const openContentHit = useCallback(
    (path: string, line: number) => {
      const id = openFileTab(path, true);
      if (id == null) return;
      const h = editorRefs.current.get(id);
      if (h) h.gotoLine(line);
      else pendingEditorNavigation.current.set(id, { line, focus: true });
    },
    [openFileTab],
  );

  const openControlFile = useCallback(
    ({
      path,
      line,
      focus,
      spaceId,
    }: {
      path: string;
      line?: number;
      focus: boolean;
      spaceId: string;
    }) => {
      if (focus && useSpaces.getState().activeId !== spaceId) {
        useSpaces.getState().setActive(spaceId);
      }
      const id = openFileTab(path, true, {
        spaceId,
        activate: focus,
      });
      const editor = editorRefs.current.get(id);
      if (line !== undefined) {
        if (editor) editor.gotoLine(line, { focus });
        else pendingEditorNavigation.current.set(id, { line, focus });
      } else if (focus) {
        if (editor) editor.focus();
        else pendingEditorNavigation.current.set(id, { focus: true });
      }
      return id;
    },
    [openFileTab],
  );

  const openControlTerminal = useCallback(
    async ({
      host,
      cwd,
      title,
    }: {
      host?: string;
      cwd?: string;
      title?: string;
    }) => {
      let env: WorkspaceEnv = LOCAL_WORKSPACE;
      let resolvedCwd = cwd;
      let resolvedTitle = title;
      if (host) {
        let hosts = useHostStore.getState().hosts;
        if (hosts.length === 0) hosts = await refreshHosts();
        const needle = host.toLowerCase();
        const matched = hosts.find(
          (h) => h.id === host || h.alias.toLowerCase() === needle,
        );
        if (!matched) {
          return {
            error: {
              code: "host_not_found",
              message: `unknown SSH host '${host}'`,
            },
          };
        }
        env = { kind: "ssh", hostId: matched.id };
        const known = useHostStore.getState().connections[matched.id];
        if (!resolvedCwd && known?.state === "online" && known.home) {
          resolvedCwd = known.home;
        }
        resolvedTitle ??= matched.alias;
      } else if (!resolvedCwd) {
        resolvedCwd = home ?? undefined;
      }
      if (title) {
        const { tabId, leafIds: createdLeafIds } = newAgentGroupTab(
          resolvedCwd,
          title,
          1,
          env,
        );
        return { tabId, leafId: createdLeafIds[0] };
      }
      const tabId = newTabWithEnv(env, resolvedCwd, resolvedTitle);
      return { tabId, leafId: null };
    },
    [home, newAgentGroupTab, newTabWithEnv],
  );

  useControlBridge({
    ready: spacesHydrated && launchCwdResolved,
    tabsRef,
    activeTabIdRef: activeIdRef,
    activeSpaceIdRef,
    onOpen: openControlFile,
    onOpenTerminal: openControlTerminal,
    onFocusTerminal: activateAgentTarget,
  });

  useEffect(() => {
    setLspNavigator({ openFile: openContentHit });
    return () => setLspNavigator(null);
  }, [openContentHit]);

  const insertHistoryCommand = useMemo(
    () =>
      isTerminalTab && activeLeafId !== null
        ? (cmd: string) => {
            writeToSession(activeLeafId, cmd);
            terminalRefs.current.get(activeLeafId)?.focus();
          }
        : null,
    [isTerminalTab, activeLeafId],
  );

  useAiLiveBridge({
    setLive,
    activeId,
    tabs,
    explorerRoot: effectiveExplorerRoot,
    launchCwd,
    home,
    openPreviewTab,
    newAgentTab,
    terminalRefs,
  });

  const shell = (
    <ThemeProvider>
      <TooltipProvider>
        {BenchBridge && (
          <Suspense fallback={null}>
            <BenchBridge
              tabs={tabs}
              activeId={activeId}
              booted={booted}
              setActiveId={setActiveId}
              newTab={newTab}
              newBlockTab={newBlockTab}
              newAgentGroupTab={newAgentGroupTab}
              splitActivePane={splitActivePane}
              closeTab={closeTab}
              readBuffer={(leafId, maxLines) =>
                terminalRefs.current.get(leafId)?.getBuffer(maxLines) ?? null
              }
            />
          </Suspense>
        )}
        <div className="relative flex h-screen flex-col overflow-hidden bg-frame text-foreground">
          {!zenMode && (
            <Header
              tabs={spaceTabs}
              activeId={activeId}
              onSelect={setActiveId}
              onNew={openNewTab}
              onNewBlock={openNewBlockTab}
              onNewPrivate={openNewPrivateTab}
              onNewPreview={() => openPreviewTab("")}
              onNewEditor={() => setNewEditorOpen(true)}
              onNewGitGraph={openGitGraphFromContext}
              onNewSshHost={(host) => void handleConnectHostRefForMenu(host)}
              onNewDockerExec={(host) => {
                // Jump to the Docker panel on that host; the row's exec
                // button picks the container. Keeps one menu, one flow.
                void handleConnectHostRefForMenu(host).then(() =>
                  openSidebarView("docker"),
                );
              }}
              onNewZellijHost={(host) => {
                // Connect (so the panel reads that host), then list sessions.
                void handleConnectHostRefForMenu(host).then(() =>
                  openSidebarView("zellij"),
                );
              }}
              onLaunchAgents={launchAgentGroup}
              onClose={handleClose}
              onCloseTabsToRight={handleCloseTabsToRight}
              onCloseOtherTabs={handleCloseOtherTabs}
              onPin={pinTab}
              onRename={handleRenameTab}
              onReorder={reorderTabByGap}
              onToggleSidebar={toggleSidebar}
              onOpenCommandPalette={() => openCommandPalette("commands")}
              onActivateAgent={onActivateAgent}
              onActivateLocalAgent={onActivateLocalAgent}
              spaceSwitcher={spaceSwitcher}
              searchTarget={searchTarget}
              searchRef={searchInlineRef}
              onOverrideLanguage={setOverrideLanguage}
            />
          )}

          <main className="zoom-content flex min-h-0 flex-1">
            <ActivityBar
              activeView={sidebarView}
              onSelectView={cycleSidebarView}
              changedCount={sourceControl.changedCount}
              onOpenSettings={() => void openSettingsWindow()}
            />
            <ResizablePanelGroup
              orientation="horizontal"
              className="min-h-0 flex-1"
              onLayoutChanged={(_, { isUserInteraction }) => {
                const width = sidebarRef.current?.getSize().inPixels ?? 0;
                persistSidebarWidth(width, isUserInteraction);
                // Only remember a deck width while a card is actually open:
                // a card-less deck must never carry a "last width" that
                // could reopen it blank (see the onResize guard below).
                if (sidebarDeckCard) {
                  const deckWidth = deckRef.current?.getSize().inPixels ?? 0;
                  persistDeckWidth(deckWidth, isUserInteraction);
                }
                persistAgentWidth(
                  agentRef.current?.getSize().inPixels ?? 0,
                  isUserInteraction,
                );
              }}
            >
              <ResizablePanel
                id="sidebar"
                panelRef={sidebarRef}
                defaultSize={
                  initialSidebarCollapsed
                    ? "0px"
                    : `${sidebarWidthRef.current}px`
                }
                minSize={`${SIDEBAR_MIN_WIDTH}px`}
                maxSize={`${SIDEBAR_MAX_WIDTH}px`}
                collapsible
                collapsedSize={0}
                onResize={(size) => {
                  persistSidebarCollapsed(size.inPixels <= 0);
                }}
              >
                <div className="flex h-full min-h-0 flex-col bg-sidebar text-sidebar-foreground">
                    <div
                      key={sidebarView}
                      className="min-h-0 flex-1 terax-panel-in"
                    >
                      {sidebarView === "hosts" ? (
                        <HostsPanel
                          onConnect={(host) => void handleConnectHost(host)}
                          onEdit={(host) => setHostEditor({ open: true, host })}
                          onShowHostKey={(host) => setHostKeyPrompt(host)}
                          onShowAuth={(host, next, message) =>
                            setSshAuthPrompt({ host, next, message })
                          }
                        />
                      ) : sidebarView === "docker" ? (
                        <DockerPanel
                          hostId={activeTabHostId}
                          hostAlias={
                            useHostStore
                              .getState()
                              .hosts.find(
                                (h: SshHost) => h.id === activeTabHostId,
                              )?.alias ?? activeTabHostId
                          }
                          cwd={effectiveExplorerRoot}
                          openLogsTabRef={openDockerLogsTabRef}
                          openExecTabRef={newDockerExecTabRef}
                          booted={booted}
                        />
                      ) : sidebarView === "zellij" ? (
                        <ZellijPanel
                          hostId={activeTabHostId}
                          hostAlias={
                            activeTabHostId
                              ? (useHostStore
                                  .getState()
                                  .hosts.find(
                                    (h: SshHost) => h.id === activeTabHostId,
                                  )?.alias ?? activeTabHostId)
                              : null
                          }
                          onAttach={(hostId, session) =>
                            newZellijAttachTabRef.current({ hostId, session })
                          }
                        />
                      ) : sidebarView === "explorer" ? (
                        <FileExplorer
                          ref={explorerRef}
                          rootPath={effectiveExplorerRoot}
                          pinnedRoot={pinnedExplorerRoot}
                          hostLabel={
                            workspaceEnv.kind === "ssh"
                              ? (useHostStore
                                  .getState()
                                  .hosts.find(
                                    (h: SshHost) => h.id === activeTabHostId,
                                  )?.alias ?? activeTabHostId)
                              : null
                          }
                          pinned={explorerPinned}
                          onTogglePin={handleToggleExplorerPin}
                          gitStatus={
                            explorerGitDecorations ? sourceControl.status : null
                          }
                          activeFilePath={explorerActiveFilePath}
                          onOpenFile={handleOpenFile}
                          onPathRenamed={handleExplorerPathRenamed}
                          onPathsDeleted={handlePathsDeleted}
                          canReplacePath={canReplaceExplorerPath}
                          onRevealInTerminal={cdInNewTab}
                          onOpenInSourceControl={
                            handleOpenRepositoryInSourceControl
                          }
                          onOpenGitHistory={handleOpenGitHistoryForPath}
                          onAttachToAgent={handleAttachFileToAgent}
                          pathDropTarget={terminalPathDropTarget}
                          visible={!sidebarCollapsed}
                        />
                      ) : (
                        <SourceControlPanel
                          open
                          sourceControl={sourceControl}
                          onOpenDiff={openGitDiffTab}
                          onOpenGitGraph={openGitGraphFromContext}
                          onOpenFile={handleOpenFile}
                          onNavigateToPath={cdInNewTab}
                          repositoryTarget={sourceControlRepositoryTarget}
                          onFollowRepositoryContext={
                            handleFollowRepositoryContext
                          }
                        />
                      )}
                    </div>
                </div>
              </ResizablePanel>
              {sidebarDeckCard ? <ResizableHandle /> : null}
              <ResizablePanel
                id="sidebar-deck"
                panelRef={deckRef}
                defaultSize="0px"
                minSize={`${SIDEBAR_DECK_MIN_WIDTH}px`}
                maxSize={`${SIDEBAR_DECK_MAX_WIDTH}px`}
                collapsible
                collapsedSize={0}
                onResize={(size) => {
                  // A user drag to 0 acts like the close button: clear the
                  // card too, so state stays in sync with the panel. Width
                  // persistence happens on the group's onLayoutChanged.
                  if (size.inPixels <= 0 && sidebarDeckCard) closeSidebarDeck();
                  // Guard rail: if this panel is ever open with NO card
                  // (e.g. a drag-open before any card existed, or a stale
                  // width restored on mount), it renders nothing and has
                  // no close button — force it shut instead of leaving an
                  // unclosable blank pane.
                  else if (size.inPixels > 0 && !sidebarDeckCard) {
                    deckRef.current?.collapse();
                  }
                }}
              >
                {sidebarDeckCard ? (
                  <div className="flex h-full min-h-0 flex-col bg-background">
                    <SidebarDeck
                      card={sidebarDeckCard}
                      onClose={closeSidebarDeck}
                    />
                  </div>
                ) : null}
              </ResizablePanel>
              <ResizableHandle
                className={
                  sidebarCollapsed && !sidebarDeckCard
                    ? "bg-transparent"
                    : undefined
                }
              />
              <ResizablePanel id="workspace" defaultSize="78%" minSize="30%">
                <div className="h-full min-h-0 bg-background">
                  <div className="flex h-full min-h-0 flex-col">
                    <div className="relative min-h-0 flex-1">
                      <WorkspaceSurface
                        tabs={tabs}
                        activeId={activeId}
                        activeTab={activeTab}
                        registerTerminalHandle={registerTerminalHandle}
                        onSearchReady={handleSearchReady}
                        onCwd={handleTerminalCwd}
                        onExit={handleLeafExit}
                        onFocusLeaf={handleFocusLeaf}
                        registerEditorHandle={registerEditorHandle}
                        onEditorDirtyChange={handleEditorDirty}
                        onEditorCloseTab={disposeTab}
                        registerPreviewHandle={registerPreviewHandle}
                        onPreviewUrlChange={handlePreviewUrl}
                        onAiDiffAccept={(id) => respondToApproval(id, true)}
                        onAiDiffReject={(id) => respondToApproval(id, false)}
                        onOpenCommitFile={openCommitFileDiffTab}
                        onGitHistorySearchHandle={setGitHistoryHandle}
                        onSetMarkdownView={setMarkdownView}
                      />
                    </div>

                    <WorkspaceInputBar
                      isBlockTab={isBlockTab}
                      isTerminalTab={isTerminalTab}
                      activeLeafId={activeLeafId}
                      cwd={activeCwd}
                      home={home}
                    />
                  </div>
                </div>
              </ResizablePanel>
              <ResizableHandle
                className={panelOpen ? undefined : "bg-transparent"}
              />
              <ResizablePanel
                id="agent"
                panelRef={agentRef}
                defaultSize={initialAgentOpen ? `${agentWidthRef.current}px` : "0px"}
                minSize={`${AGENT_MIN_WIDTH}px`}
                maxSize={AGENT_MAX_SIZE}
                collapsible
                collapsedSize={0}
                onResize={(size) => onAgentResize(size.inPixels)}
              >
                <div className="h-full min-h-0 border-l-0 bg-background">
                  {panelOpen ? (
                    <AgentPanel
                      hasComposer={hasComposer}
                      onConnect={() => void openSettingsWindow("models")}
                    />
                  ) : null}
                </div>
              </ResizablePanel>
            </ResizablePanelGroup>
          </main>

          {!zenMode && (
            <StatusBar
              cwd={activeCwd}
              filePath={activeFilePath}
              home={home}
              onCd={sendCd}
              onWorkspaceChange={handleWorkspaceChange}
              onManageHosts={() => openSidebarView("hosts")}
              onToggleAgent={togglePanelAndFocus}
              privateActive={
                activeTab?.kind === "terminal" && activeTab.private === true
              }
            />
          )}

          <WindowVibrancyBridge />
          {IS_MAC ? <LivePageResizeBridge /> : null}
          <WindowActivityBridge
            bindFocus={bindTerminalWindowFocus}
            subscribePresentation={subscribeWindowPresentation}
          />

          <AgentNotificationsBridge
            tabs={tabs}
            activeId={activeId}
            onActivate={onActivateAgent}
          />
          <DockerNotifications
            hostId={activeTabHostId}
            onOpenLogs={({ kind, id, title }) => {
              if (kind === "container") {
                openDockerLogsTab({
                  targetKind: kind,
                  targetId: id,
                  title: `${title} logs`,
                });
              }
            }}
          />
          <Toaster position="bottom-right" />
          <SettingsDialogHost />

          {hasComposer ? (
            <>
              <AgentRunBridge
                openAiDiffTab={openAiDiffTab}
                closeAiDiffTab={closeAiDiffTab}
              />
              <LocalAgentNotificationsBridge />
            </>
          ) : null}

          {askPresence.mounted ? (
            <SelectionAskAi
              state={askPresence.state}
              x={askPopup?.x ?? 0}
              y={askPopup?.y ?? 0}
              onAsk={onAskFromSelection}
              onDismiss={() => setAskPopup(null)}
            />
          ) : null}

          {switcherState && (
            <TabSwitcherHud tabs={spaceTabs} state={switcherState} />
          )}

          <CommandPalette
            open={commandPaletteOpen}
            onOpenChange={setCommandPaletteOpen}
            initialMode={paletteInitialMode}
            commandItems={commandPaletteItems}
            workspaceRoot={effectiveExplorerRoot}
            onOpenContentHit={openContentHit}
            insertCommand={insertHistoryCommand}
          />

          <NewEditorDialog
            open={newEditorOpen}
            onOpenChange={setNewEditorOpen}
            rootPath={effectiveExplorerRoot ?? home}
            onCreated={(path) => openFileTab(path)}
          />

          {hostEditor.open && (
            <HostEditorDialog
              host={hostEditor.host}
              onOpenChange={(open) => setHostEditor((s) => ({ ...s, open }))}
              onSaved={(host) => void handleConnectHost(host)}
            />
          )}
          {hostKeyPrompt && (
            <HostKeyDialog
              host={hostKeyPrompt}
              onOpenChange={(open) => {
                if (!open) setHostKeyPrompt(null);
              }}
              onAccept={() => {
                const host = hostKeyPrompt;
                setHostKeyPrompt(null);
                void probeHost(host).then((status) => {
                  if (status.state === "online") void handleConnectHost(host);
                  else if (status.state === "needs-auth")
                    setSshAuthPrompt({
                      host,
                      next: status.next,
                      message: status.message,
                    });
                });
              }}
            />
          )}
          {sshAuthPrompt && (
            <SshAuthDialog
              host={sshAuthPrompt.host}
              next={sshAuthPrompt.next}
              message={sshAuthPrompt.message}
              onOpenChange={(open) => {
                if (!open) setSshAuthPrompt(null);
              }}
              onChoice={() => {
                // Complete auth natively in a terminal tab: handleConnectHost
                // opens (or jumps to) a tab on the host; the spawn itself
                // drives the interactive auth over the new channel.
                const pending = sshAuthPrompt;
                setSshAuthPrompt(null);
                if (pending) void handleConnectHost(pending.host);
              }}
            />
          )}

          <UpdaterDialog />

          <CloseDialogs
            tabs={tabs}
            pendingCloseTab={pendingCloseTab}
            onCancelClose={cancelClose}
            onConfirmClose={confirmClose}
            pendingTerminalCloseTab={pendingTerminalCloseTab}
            onCancelTerminalClose={cancelTerminalClose}
            onConfirmTerminalClose={confirmTerminalClose}
            pendingDeleteTabs={pendingDeleteTabs}
            onCancelDeleteClose={cancelDeleteClose}
            onConfirmDeleteClose={confirmDeleteClose}
            pendingCloseMany={pendingCloseMany}
            closeManyConfirming={closeManyConfirming}
            onCancelCloseMany={cancelCloseMany}
            onConfirmCloseMany={confirmCloseMany}
            pendingAppClose={pendingAppClose}
            onCancelAppClose={cancelAppClose}
            onConfirmAppClose={confirmAppClose}
          />
        </div>
      </TooltipProvider>
    </ThemeProvider>
  );

  return <AiComposerProvider>{shell}</AiComposerProvider>;
}
