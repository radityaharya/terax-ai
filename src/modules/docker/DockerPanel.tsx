import { DockerIcon } from "@/components/icons/DockerIcon";
import {
  PanelEmpty,
  PanelHeader,
  PanelIconButton,
  PanelLoading,
  PanelNotice,
  PanelRow,
  PanelSection,
} from "@/components/panel";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { useSidebarDeckStore } from "@/modules/sidebar";
import {
  Activity01Icon,
  ArrowDown01Icon,
  Delete02Icon,
  File02Icon,
  HardDriveIcon,
  Refresh01Icon,
  SearchIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useMemo, useState } from "react";
import { CleanupHub } from "./components/CleanupHub";
import { ComposeCard } from "./components/ComposeCard";
import { ContainerRow } from "./components/ContainerRow";
import { DetailsDrawer } from "./components/DetailsDrawer";
import { SwarmInitPrompt } from "./components/SwarmInitPrompt";
import { SwarmPanel } from "./components/SwarmPanel";
import { SwarmSecretsPanel } from "./components/SwarmSecretsPanel";
import { DockerEventsPane } from "./DockerEventsPane";
import { DockerLogsPane } from "./DockerLogsPane";
import { DockerConfirmDialog } from "./dialogs/DockerConfirmDialog";
import { ExecDialog } from "./dialogs/ExecDialog";
import { PullDialog } from "./dialogs/PullDialog";
import { RegistryDialog } from "./dialogs/RegistryDialog";
import { daemonLabel } from "./lib/capabilities";
import { composeProjectName, projectInFolder } from "./lib/compose";
import { containerId, containerName, containerState } from "./lib/container";
import { confirmDockerAction } from "./lib/dockerConfirmStore";
import { useDockerStore } from "./lib/dockerStore";
import type { DockerContainer, DockerResourceKind } from "./lib/types";

type OpenLogsTabFn = (input: {
  targetKind: "container" | "service";
  targetId: string;
  title?: string;
}) => number;

type OpenExecTabFn = (input: {
  hostId: string;
  container: string;
  containerName?: string;
  shell: string;
  attach?: boolean;
}) => number;

type Props = {
  /** Active tab's host id (null = local/WSL: v1 shows an empty state). */
  hostId: string | null;
  hostAlias?: string | null;
  /** Active explorer root (remote path when hostId is set). Drives the
   *  "in this folder" compose section — a compose file whose directory
   *  matches (or is an ancestor/descendant of) this path surfaces first. */
  cwd?: string | null;
  openLogsTabRef?: React.MutableRefObject<OpenLogsTabFn | null>;
  openExecTabRef?: React.MutableRefObject<OpenExecTabFn | null>;
  /** False while spaces/tabs are still restoring from disk. `hostId` is
   *  momentarily null during that window even when the eventual active
   *  tab is an SSH host — suppress the "host-scoped" empty state until
   *  boot resolves so it doesn't flash on every app launch. */
  booted?: boolean;
};

const SEGMENTS: {
  id: DockerResourceKind | "compose" | "swarm";
  label: string;
}[] = [
  { id: "containers", label: "Containers" },
  { id: "images", label: "Images" },
  { id: "compose", label: "Compose" },
  { id: "swarm", label: "Swarm" },
  { id: "volumes", label: "Volumes" },
  { id: "networks", label: "Networks" },
];

/** Tabs that fit a 280px sidebar; the active overflow section takes the last slot. */
const PRIMARY_SEGMENT_COUNT = 3;

type Segment = (typeof SEGMENTS)[number];

export function visibleSegments(active: Segment["id"]): Segment[] {
  const primary = SEGMENTS.slice(0, PRIMARY_SEGMENT_COUNT);
  if (primary.some((s) => s.id === active)) return primary;
  const current = SEGMENTS.find((s) => s.id === active);
  return current ? [...primary.slice(0, -1), current] : primary;
}

export function overflowSegments(active: Segment["id"]): Segment[] {
  const shown = new Set(visibleSegments(active).map((s) => s.id));
  return SEGMENTS.filter((s) => !shown.has(s.id));
}

export function DockerPanel({
  hostId,
  hostAlias,
  cwd,
  openLogsTabRef,
  openExecTabRef,
  booted = true,
}: Props) {
  const [segment, setSegment] = useState<
    DockerResourceKind | "compose" | "swarm"
  >("containers");
  // Detail surface lives in the shared sidebar deck store: App.tsx renders
  // it in a real ResizablePanel next to the list, so it never stacks or
  // covers this panel's own content.
  const setDeck = useSidebarDeckStore((s) => s.openCard);
  const closeDeck = useSidebarDeckStore((s) => s.closeCard);
  const [filter, setFilter] = useState("");
  const [pullReference, setPullReference] = useState("");
  const [activePulls, setActivePulls] = useState<string[]>([]);
  // Detail openers: each replaces the current card (single focus). The
  // bodies live below so the openers stay one-liners at the call sites.
  const openInspectDeck = (target: {
    kind: "container" | "volume" | "network";
    id: string;
    title: string;
  }) => {
    if (!hostId) return;
    const t = target;
    const h = hostId;
    setDeck({
      key: `inspect-${t.kind}-${t.id}`,
      title: t.title,
      badge: t.kind,
      body: <DetailsDrawerBody hostId={h} target={t} />,
    });
  };
  const openLogsDeck = (target: {
    kind: "container";
    id: string;
    title: string;
  }) => {
    if (!hostId) return;
    const t = target;
    const h = hostId;
    setDeck({
      key: `logs-${t.id}`,
      title: `Logs · ${t.title}`,
      body: <LogsDeckBody hostId={h} kind={t.kind} id={t.id} title={t.title} />,
    });
  };
  const openServiceLogsDeck = (target: {
    serviceId: string;
    title: string;
  }) => {
    if (!hostId) return;
    const t = target;
    const h = hostId;
    setDeck({
      key: `service-logs-${t.serviceId}`,
      title: `Logs · ${t.title}`,
      body: (
        <LogsDeckBody
          hostId={h}
          kind="service"
          id={t.serviceId}
          title={t.title}
        />
      ),
    });
  };
  const openEventsDeck = () => {
    if (!hostId) return;
    const h = hostId;
    setDeck({
      key: "events",
      title: "Events",
      body: <EventsDeckBody hostId={h} />,
    });
  };
  const openCleanupDeck = () => {
    if (!hostId) return;
    const h = hostId;
    setDeck({
      key: "cleanup",
      title: "Disk usage & cleanup",
      body: <CleanupDeckBody hostId={h} />,
    });
  };
  const openPullPromptDeck = () => {
    setDeck({
      key: "pull-prompt",
      title: "Pull image",
      narrow: true,
      body: (
        <PullPromptBody
          reference={pullReference}
          onChange={setPullReference}
          onSubmit={() => openPull(pullReference)}
          onClose={() => {
            setPullReference("");
            closeDeck();
          }}
        />
      ),
    });
  };
  const openRegistryDeck = () => {
    if (!hostId) return;
    const h = hostId;
    setDeck({
      key: "registry",
      title: "Registry login",
      narrow: true,
      body: <RegistryDeckBody hostId={h} />,
    });
  };
  const openExecDeck = (target: {
    container: string;
    containerName: string;
  }) => {
    if (!hostId) return;
    const t = target;
    const h = hostId;
    setDeck({
      key: `exec-${t.container}`,
      title: `Exec in ${t.containerName}`,
      narrow: true,
      body: (
        <ExecDeckBody
          hostId={h}
          container={t.container}
          containerName={t.containerName}
          onExec={(shell, attach) =>
            openExec(t.container, t.containerName, shell, attach)
          }
          onClose={closeDeck}
        />
      ),
    });
  };
  const openPullProgressDeck = (jobId: string) => {
    if (!hostId) return;
    const h = hostId;
    setDeck({
      key: `pull-${jobId}`,
      title: "Pull image",
      body: (
        <PullProgressDeckBody
          hostId={h}
          jobId={jobId}
          onClose={() =>
            setActivePulls((ids) => ids.filter((j) => j !== jobId))
          }
        />
      ),
    });
  };
  const startPull = useDockerStore((s) => s.startPull);
  const openLogsTab = (
    targetKind: "container" | "service",
    targetId: string,
    title: string,
  ) => {
    openLogsTabRef?.current?.({ targetKind, targetId, title });
  };
  const openExec = (
    container: string,
    containerName: string,
    shell: string,
    attach: boolean,
  ) => {
    if (!hostId) return;
    openExecTabRef?.current?.({
      hostId,
      container,
      containerName,
      shell,
      attach,
    });
    closeDeck();
  };

  const openPull = (reference: string) => {
    const ref = reference.trim();
    if (!ref || !hostId) {
      openPullPromptDeck();
      return;
    }
    const jobId = startPull(hostId, ref);
    setActivePulls((ids) => [...ids, jobId]);
    setPullReference("");
    openPullProgressDeck(jobId);
  };

  const hostState = useDockerStore((s) =>
    hostId ? (s.byHost[hostId] ?? null) : null,
  );
  const refreshAll = useDockerStore((s) => s.refreshAll);
  const refreshStats = useDockerStore((s) => s.refreshStats);
  const [statsOn, setStatsOn] = useState(false);

  useEffect(() => {
    if (hostId) void refreshAll(hostId);
  }, [hostId, refreshAll]);

  // Close any open detail card when this panel unmounts (switching to a
  // different sidebar view or losing the SSH host): the shared deck panel
  // must not keep showing a Docker card once Docker is no longer active.
  useEffect(() => {
    return () => {
      closeDeck();
    };
    // Unmount-only cleanup; closeDeck is a stable zustand action.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Stats poll while the containers segment is visible and toggled on.
  // 5s cadence; only running containers are sampled.
  const runningIds = useMemo(() => {
    if (!statsOn) return [];
    return (hostState?.containers.items ?? [])
      .filter((c) => containerState(c) === "running")
      .map((c) => containerId(c));
  }, [statsOn, hostState?.containers.items]);

  useEffect(() => {
    if (!hostId || runningIds.length === 0) return;
    void refreshStats(hostId, runningIds);
    const t = setInterval(() => {
      void refreshStats(hostId, runningIds);
    }, 5000);
    return () => clearInterval(t);
  }, [hostId, runningIds, refreshStats]);

  const daemon = hostState?.daemon ?? { status: "unknown" as const };
  const containers = hostState?.containers;

  const filteredContainers = useMemo(() => {
    if (!hostId) return [];
    const items = containers?.items ?? [];
    const q = filter.trim().toLowerCase();
    if (!q) return items;
    return items.filter((c) =>
      [containerId(c), containerName(c), c.Image, c.Status]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q)),
    );
  }, [hostId, containers?.items, filter]);

  // Compose project grouping from container labels
  // (com.docker.compose.project + .config_files), refreshed when the
  // container list changes. Projects with no live containers still show
  // if the store already knows their files.
  const refreshCompose = useDockerStore((s) => s.refreshCompose);

  const containersById = useMemo(() => {
    const out: Record<string, DockerContainer> = {};
    for (const c of containers?.items ?? []) out[containerId(c)] = c;
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [containers?.items]);

  useEffect(() => {
    if (!hostId || !containers?.items) return;
    const groups = groupComposeProjects(containers.items);
    for (const [name, g] of Object.entries(groups)) {
      void refreshCompose(hostId, name, g.files, g.projectDir).catch(() => {});
    }
    // Grouping derives from the container list; refresh per list change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hostId, containers?.updatedAt]);

  // Shared row handlers: the containers list and compose service rows both
  // need the same "open logs/inspect/exec for this container" behavior.
  const containerHandlers = (c: DockerContainer) => {
    const id = containerId(c);
    return {
      onInspect: () =>
        openInspectDeck({ kind: "container", id, title: containerName(c) }),
      onLogs: () =>
        openLogsDeck({ kind: "container", id, title: containerName(c) }),
      onLogsTab: () =>
        openLogsTab("container", id, `${containerName(c)} logs`),
      onExec: () =>
        openExecDeck({ container: id, containerName: containerName(c) }),
    };
  };

  if (!hostId) {
    // While spaces/tabs are still restoring, hostId is transiently null
    // even when the tab about to become active is an SSH host. Suppress the
    // empty state until boot resolves so it does not flash on launch.
    return (
      <div className="flex h-full min-h-0 flex-col">
        <PanelHeader title="Docker" />
        {booted ? (
          <PanelEmpty
            icon={<DockerIcon size={16} />}
            title="No SSH host active"
            description="Open an SSH terminal tab to inspect and manage Docker on that host."
          />
        ) : null}
      </div>
    );
  }

  const daemonChecking =
    daemon.status === "checking" || daemon.status === "unknown";
  const daemonReady = daemon.status === "ready";

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <PanelHeader
        title="Docker"
        context={hostAlias ?? hostId}
        actions={
          <>
            <PanelIconButton
              label="Docker events"
              disabled={!daemonReady}
              onClick={openEventsDeck}
            >
              <HugeiconsIcon
                icon={Activity01Icon}
                size={15}
                strokeWidth={1.75}
              />
            </PanelIconButton>
            <PanelIconButton
              label="Disk usage and cleanup"
              disabled={!daemonReady}
              onClick={openCleanupDeck}
            >
              <HugeiconsIcon
                icon={HardDriveIcon}
                size={15}
                strokeWidth={1.75}
              />
            </PanelIconButton>
            <PanelIconButton
              label="Refresh Docker"
              disabled={daemonChecking}
              onClick={() => void refreshAll(hostId)}
            >
              <HugeiconsIcon
                icon={Refresh01Icon}
                size={15}
                strokeWidth={1.75}
                className={cn(daemonChecking && "animate-spin")}
              />
            </PanelIconButton>
          </>
        }
      />
      {daemonReady ? (
        <>
          <div className="flex shrink-0 items-center gap-0.5 border-b border-border px-2 py-1.5">
            {visibleSegments(segment).map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setSegment(s.id)}
                aria-pressed={segment === s.id}
                className={cn(
                  "h-7 shrink-0 cursor-pointer rounded-md px-2 text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/40",
                  segment === s.id
                    ? "bg-accent text-foreground"
                    : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                )}
              >
                {s.label}
                {s.id === "containers" &&
                (containers?.items.length ?? 0) > 0 ? (
                  <span className="ml-1 text-[11px] tabular-nums text-muted-foreground">
                    {containers?.items.length}
                  </span>
                ) : null}
              </button>
            ))}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label="More Docker sections"
                  className="ml-auto flex h-7 shrink-0 cursor-pointer items-center gap-0.5 rounded-md px-1.5 text-xs font-medium text-muted-foreground outline-none transition-colors hover:bg-accent/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40 data-[state=open]:bg-accent"
                >
                  More
                  <HugeiconsIcon icon={ArrowDown01Icon} size={12} strokeWidth={2} />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-36 rounded-lg p-1">
                {overflowSegments(segment).map((s) => (
                  <DropdownMenuItem
                    key={s.id}
                    className="h-7 text-[13px]"
                    onSelect={() => setSegment(s.id)}
                  >
                    {s.label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <div className="flex shrink-0 items-center gap-1.5 px-3 pt-2 pb-1.5">
            <div className="relative min-w-0 flex-1">
              <HugeiconsIcon
                icon={SearchIcon}
                size={14}
                strokeWidth={1.75}
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
              />
              <input
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape" && filter) {
                    e.preventDefault();
                    setFilter("");
                  }
                }}
                placeholder={`Filter ${segment}`}
                aria-label={`Filter ${segment}`}
                spellCheck={false}
                className="h-8 w-full rounded-md border border-transparent bg-muted/50 pl-8 pr-2 text-[13px] outline-none transition-colors placeholder:text-muted-foreground focus:border-ring/40 focus:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring/20"
              />
            </div>
            {segment === "containers" ? (
              <button
                type="button"
                onClick={() => setStatsOn((v) => !v)}
                aria-pressed={statsOn}
                title={statsOn ? "Hide live stats" : "Show live stats"}
                className={cn(
                  "h-8 shrink-0 cursor-pointer rounded-md px-2.5 text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/40",
                  statsOn
                    ? "bg-accent text-foreground"
                    : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                )}
              >
                Stats
              </button>
            ) : null}
            {segment === "images" ? (
              <>
                <button
                  type="button"
                  onClick={openRegistryDeck}
                  title="Registry login"
                  className="h-8 shrink-0 cursor-pointer rounded-md px-2 text-xs font-medium text-muted-foreground outline-none transition-colors hover:bg-accent/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40"
                >
                  Registry
                </button>
                <Button
                  size="sm"
                  onClick={openPullPromptDeck}
                  title="Pull image"
                  className="h-8 shrink-0 cursor-pointer rounded-md px-2.5 text-xs font-medium"
                >
                  Pull
                </Button>
              </>
            ) : null}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
            {segment === "containers" ? (
              containers?.loading && filteredContainers.length === 0 ? (
                <PanelLoading label="Loading containers..." />
              ) : containers?.error && filteredContainers.length === 0 ? (
                <div className="p-1">
                  <PanelNotice tone="error" message={containers.error} />
                </div>
              ) : statsOn && hostState?.statsError ? (
                <div className="p-1">
                  <PanelNotice
                    tone="warning"
                    message={`Stats unavailable: ${hostState.statsError}. Retrying...`}
                  />
                </div>
              ) : filteredContainers.length === 0 ? (
                <PanelEmpty
                  icon={<DockerIcon size={16} />}
                  title={
                    filter ? "No matching containers" : "No containers"
                  }
                  description={
                    filter
                      ? `No containers match "${filter.trim()}".`
                      : "There are no containers on this host."
                  }
                />
              ) : (
                <div className="flex flex-col gap-px">
                  {filteredContainers.map((c) => {
                    const id = containerId(c);
                    return (
                      <ContainerRow
                        key={id}
                        hostId={hostId}
                        container={c}
                        hostAlias={hostAlias}
                        stats={statsOn ? (hostState?.stats[id] ?? null) : null}
                        {...containerHandlers(c)}
                      />
                    );
                  })}
                </div>
              )
            ) : segment === "images" ? (
              <ImagesList
                hostId={hostId}
                hostAlias={hostAlias}
                filter={filter}
                onPull={openPullPromptDeck}
                onRegistry={openRegistryDeck}
                activePulls={activePulls}
              />
            ) : segment === "compose" ? (
              <ComposeList
                hostId={hostId}
                cwd={cwd ?? null}
                filter={filter}
                containersById={containersById}
                statsById={statsOn ? (hostState?.stats ?? {}) : {}}
                hostAlias={hostAlias}
                containerHandlers={containerHandlers}
              />
            ) : segment === "swarm" ? (
              <SwarmView
                hostId={hostId}
                capabilities={
                  daemon.status === "ready" ? daemon.capabilities : null
                }
                onOpenServiceLogs={(serviceId, title) =>
                  openServiceLogsDeck({ serviceId, title })
                }
              />
            ) : segment === "volumes" ? (
              <VolumesList
                hostId={hostId}
                hostAlias={hostAlias}
                filter={filter}
                onInspect={(kind, id, title) =>
                  openInspectDeck({ kind, id, title })
                }
              />
            ) : (
              <NetworksList
                hostId={hostId}
                hostAlias={hostAlias}
                filter={filter}
                onInspect={(kind, id, title) =>
                  openInspectDeck({ kind, id, title })
                }
              />
            )}
          </div>
        </>
      ) : daemonChecking ? (
        <PanelLoading label="Checking Docker..." />
      ) : (
        <PanelEmpty
          icon={<DockerIcon size={16} />}
          title={daemonLabel(daemon)}
          description={
            "message" in daemon && daemon.message
              ? daemon.message
              : "Make sure Docker is installed and accessible on this host."
          }
          action={
            <Button
              variant="secondary"
              size="sm"
              className="h-8 rounded-md text-xs"
              onClick={() => void refreshAll(hostId)}
            >
              Retry
            </Button>
          }
        />
      )}
      <DockerConfirmDialog />
    </div>
  );
}

/** Group containers into compose projects via labels. */
function groupComposeProjects(
  items: DockerContainer[],
): Record<string, { files: string[]; projectDir: string }> {
  const out: Record<string, { files: string[]; projectDir: string }> = {};
  for (const c of items) {
    const labels = parseLabels(c.Labels);
    const project = labels["com.docker.compose.project"];
    if (!project) continue;
    const filesRaw = labels["com.docker.compose.project.config_files"] ?? "";
    const files = filesRaw
      .split(",")
      .map((f) => f.trim())
      .filter(Boolean);
    const dir = labels["com.docker.compose.project.working_dir"] ?? "";
    if (!out[project]) out[project] = { files, projectDir: dir };
    else {
      for (const f of files) {
        if (!out[project].files.includes(f)) out[project].files.push(f);
      }
      if (!out[project].projectDir && dir) out[project].projectDir = dir;
    }
  }
  return out;
}

function parseLabels(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "string") return {};
  const out: Record<string, string> = {};
  for (const part of raw.split(",")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    out[part.slice(0, idx)] = part.slice(idx + 1);
  }
  return out;
}

type ContainerHandlers = (c: DockerContainer) => {
  onInspect: () => void;
  onLogs: () => void;
  onLogsTab: () => void;
  onExec: () => void;
};

function ComposeList({
  hostId,
  cwd,
  filter,
  containersById,
  statsById,
  hostAlias,
  containerHandlers,
}: {
  hostId: string;
  cwd: string | null;
  filter: string;
  containersById: Record<string, DockerContainer>;
  statsById: Record<string, import("./lib/dockerStore").StatsSample>;
  hostAlias?: string | null;
  containerHandlers: ContainerHandlers;
}) {
  const projects = useDockerStore((s) => s.byHost[hostId]?.compose ?? {});
  const detectCompose = useDockerStore((s) => s.detectCompose);
  const refreshCompose = useDockerStore((s) => s.refreshCompose);
  const [cwdFiles, setCwdFiles] = useState<string[] | null>(null);

  // Detect compose files sitting directly in the active folder. This is the
  // "you're standing in a compose project" case: it must work even when the
  // project has never been started (so no container labels exist to group).
  useEffect(() => {
    let cancelled = false;
    setCwdFiles(null);
    if (!cwd) return;
    detectCompose(hostId, cwd).then(
      (files) => {
        if (!cancelled) setCwdFiles(files);
      },
      () => {
        if (!cancelled) setCwdFiles([]);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [hostId, cwd, detectCompose]);

  const all = useMemo(() => Object.values(projects), [projects]);

  // Projects whose files live in the active folder (or a subfolder). A
  // running project's working_dir is the authoritative match; fall back to
  // comparing the file's dirname.
  const inFolder = useMemo(
    () => all.filter((p) => projectInFolder(p, cwd)),
    [all, cwd],
  );

  // Register a detected-but-never-started project so its card has a stable
  // store entry (container list, profiles, actions all key off the store).
  useEffect(() => {
    if (!cwd || !cwdFiles || cwdFiles.length === 0) return;
    const dir = cwd.replace(/\/+$/, "");
    const already = inFolder.some(
      (p) => p.projectDir.replace(/\/+$/, "") === dir,
    );
    if (already) return;
    const name = composeProjectName(dir);
    void refreshCompose(hostId, name, cwdFiles, cwd).catch(() => {});
    // Only re-register when the detected set or folder changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hostId, cwd, cwdFiles?.join("|"), inFolder.length]);

  const q = filter.trim().toLowerCase();
  const matches = (p: { name: string; files: string[] }) =>
    !q ||
    p.name.toLowerCase().includes(q) ||
    p.files.some((f) => f.toLowerCase().includes(q));

  const folderList = inFolder.filter(matches);
  const restList = all.filter((p) => !inFolder.includes(p)).filter(matches);

  const cwdProject = folderList[0];
  const otherFolderProjects = folderList.slice(1);

  if (all.length === 0 && (!cwdFiles || cwdFiles.length === 0)) {
    return (
      <PanelEmpty
        icon={<DockerIcon size={16} />}
        title={filter ? "No matching projects" : "No compose projects"}
        description={
          filter
            ? "No compose projects match the filter."
            : "Run containers with a compose file to see them here."
        }
      />
    );
  }

  return (
    <div className="flex flex-col gap-1">
      {cwdProject ? (
        <PanelSection label="In this folder" hint={cwd ?? undefined}>
          <div className="flex flex-col gap-1.5">
            <ComposeCard
              key={cwdProject.name}
              hostId={hostId}
              hostAlias={hostAlias}
              project={cwdProject}
              containersById={containersById}
              statsById={statsById}
              containerHandlers={containerHandlers}
              availableFiles={
                cwdFiles && cwdFiles.length > 0
                  ? cwdFiles
                  : cwdProject.files
              }
            />
            {otherFolderProjects.map((p) => (
              <ComposeCard
                key={p.name}
                hostId={hostId}
                hostAlias={hostAlias}
                project={p}
                containersById={containersById}
                statsById={statsById}
                containerHandlers={containerHandlers}
              />
            ))}
          </div>
        </PanelSection>
      ) : null}

      {restList.length > 0 ? (
        <PanelSection
          label={folderList.length > 0 ? "All projects" : "Compose"}
          count={restList.length}
        >
          <div className="flex flex-col gap-1.5">
            {restList.map((p) => (
              <ComposeCard
                key={p.name}
                hostId={hostId}
                hostAlias={hostAlias}
                project={p}
                containersById={containersById}
                statsById={statsById}
                containerHandlers={containerHandlers}
              />
            ))}
          </div>
        </PanelSection>
      ) : null}

      {folderList.length === 0 && restList.length === 0 ? (
        <PanelEmpty
          icon={<DockerIcon size={16} />}
          title="No matching projects"
          description="No compose projects match the filter."
        />
      ) : null}
    </div>
  );
}

function SwarmView({
  hostId,
  capabilities,
  onOpenServiceLogs,
}: {
  hostId: string;
  capabilities: { swarmState: string } | null;
  onOpenServiceLogs: (serviceId: string, title: string) => void;
}) {
  const swarmActive =
    (capabilities?.swarmState ?? "").toLowerCase() === "active";
  const [secretsOpen, setSecretsOpen] = useState(false);
  const [initOpen, setInitOpen] = useState(false);
  if (!swarmActive) {
    return (
      <div className="flex flex-col">
        <PanelEmpty
          icon={<DockerIcon size={16} />}
          title="Swarm is inactive"
          description="Services, nodes, and stacks require an initialized swarm on this host."
          action={
            <Button
              variant="secondary"
              size="sm"
              className="h-8 rounded-md text-xs"
              onClick={() => setInitOpen(true)}
            >
              Initialize or join swarm
            </Button>
          }
        />
        {initOpen ? (
          <SwarmInitPrompt hostId={hostId} onClose={() => setInitOpen(false)} />
        ) : null}
      </div>
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <SwarmPanel
        hostId={hostId}
        swarmActive
        onOpenServiceLogs={onOpenServiceLogs}
      />
      <div className="pb-2">
        <button
          type="button"
          onClick={() => setSecretsOpen((v) => !v)}
          aria-expanded={secretsOpen}
          className="flex h-7 w-full cursor-pointer items-center gap-1 rounded-md px-2 text-left text-xs font-medium text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground"
        >
          <span>Secrets and configs</span>
        </button>
        {secretsOpen ? (
          <div className="mt-1">
            <SwarmSecretsPanel hostId={hostId} />
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** Deck bodies: thin wrappers that render a legacy overlay component in
 *  `bare` mode (body only, no frame/header) as one deck CARD BODY. The
 *  deck panel owns the shared header + close for all of them. */
function DetailsDrawerBody({
  hostId,
  target,
}: {
  hostId: string;
  target: {
    kind: "container" | "volume" | "network";
    id: string;
    title: string;
  };
}) {
  return (
    <DetailsDrawer hostId={hostId} target={target} onClose={() => {}} bare />
  );
}

function LogsDeckBody({
  hostId,
  kind,
  id,
  title,
}: {
  hostId: string;
  kind: "container" | "service";
  id: string;
  title: string;
}) {
  return (
    <DockerLogsPane
      hostId={hostId}
      kind={kind}
      id={id}
      title={title}
      onClose={() => {}}
      bare
    />
  );
}

function EventsDeckBody({ hostId }: { hostId: string }) {
  return <DockerEventsPane hostId={hostId} onClose={() => {}} bare />;
}

function CleanupDeckBody({ hostId }: { hostId: string }) {
  return <CleanupHub hostId={hostId} onClose={() => {}} bare />;
}

function RegistryDeckBody({ hostId }: { hostId: string }) {
  return <RegistryDialog hostId={hostId} onClose={() => {}} bare />;
}

function ExecDeckBody({
  hostId,
  container,
  containerName,
  onExec,
  onClose,
}: {
  hostId: string;
  container: string;
  containerName: string;
  onExec: (shell: string, attach: boolean) => void;
  onClose: () => void;
}) {
  return (
    <ExecDialog
      hostId={hostId}
      container={container}
      containerName={containerName}
      onExec={onExec}
      onClose={onClose}
      bare
    />
  );
}

function PullProgressDeckBody({
  hostId,
  jobId,
  onClose,
}: {
  hostId: string;
  jobId: string;
  onClose: () => void;
}) {
  return <PullDialog hostId={hostId} jobId={jobId} onClose={onClose} bare />;
}

function PullPromptBody({
  reference,
  onChange,
  onSubmit,
  onClose,
}: {
  reference: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
  onClose: () => void;
}) {
  return (
    <div className="flex flex-col" role="dialog" aria-label="Pull image">
      <div className="flex flex-col gap-2 px-3 py-2.5">
        <label className="flex flex-col gap-1 text-xs">
          <span className="font-medium text-muted-foreground">
            Image reference
          </span>
          <input
            value={reference}
            onChange={(e) => onChange(e.target.value)}
            placeholder="nginx:latest"
            onKeyDown={(e) => {
              if (e.key === "Enter") onSubmit();
              if (e.key === "Escape") onClose();
            }}
            className="h-8 rounded-md border border-border bg-background px-2.5 text-[13px] outline-none placeholder:text-muted-foreground focus:border-ring"
          />
        </label>
        <div className="text-[11px] text-muted-foreground">
          Pulled on the remote host. Progress streams live; the images list
          refreshes when it finishes.
        </div>
      </div>
      <div className="flex shrink-0 items-center justify-end gap-1.5 border-t border-border px-3 py-2">
        <Button
          variant="ghost"
          size="sm"
          onClick={onClose}
          className="h-8 rounded-md text-xs text-muted-foreground hover:text-foreground"
        >
          Cancel
        </Button>
        <Button
          size="sm"
          disabled={!reference.trim()}
          onClick={onSubmit}
          className="h-8 rounded-md text-xs font-medium"
        >
          Pull
        </Button>
      </div>
    </div>
  );
}

function ImagesList({
  hostId,
  hostAlias,
  filter,
  onPull,
  onRegistry,
  activePulls,
}: {
  hostId: string;
  hostAlias?: string | null;
  filter: string;
  onPull: () => void;
  onRegistry: () => void;
  activePulls: string[];
}) {
  const images = useDockerStore((s) => s.byHost[hostId]?.images);
  const busyImages = useDockerStore((s) => s.byHost[hostId]?.busyImages ?? {});
  const updates = useDockerStore((s) => s.byHost[hostId]?.updates ?? {});
  const removeImage = useDockerStore((s) => s.removeImage);
  const checkUpdate = useDockerStore((s) => s.checkUpdate);
  const startPull = useDockerStore((s) => s.startPull);

  const filtered = useMemo(() => {
    const items = images?.items ?? [];
    const q = filter.trim().toLowerCase();
    if (!q) return items;
    return items.filter((img) =>
      [imageRef(img), img.ID, img.Id, img.Size]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q)),
    );
  }, [images?.items, filter]);

  if (images?.loading && filtered.length === 0) {
    return <PanelLoading label="Loading images..." />;
  }
  if (images?.error && filtered.length === 0) {
    return (
      <div className="p-1">
        <PanelNotice tone="error" message={images.error} />
      </div>
    );
  }
  if (filtered.length === 0 && activePulls.length === 0) {
    return (
      <PanelEmpty
        icon={<DockerIcon size={16} />}
        title={filter ? "No matching images" : "No images"}
        description={
          filter
            ? "No images match the filter."
            : "Pull an image to get started."
        }
        action={
          !filter ? (
            <Button
              variant="secondary"
              size="sm"
              className="h-8 rounded-md text-xs"
              onClick={onPull}
            >
              Pull image
            </Button>
          ) : undefined
        }
      />
    );
  }
  return (
    <div className="flex flex-col gap-px">
      {filtered.map((img) => {
        const id = imageId(img);
        const ref = imageRef(img);
        const update = updates[ref];
        return (
          <PanelRow
            key={id + ref}
            title={
              <>
                <span className="min-w-0 truncate">{ref}</span>
                {update?.status === "available" ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void (async () => {
                        const confirmed = await confirmDockerAction({
                          title: "Pull image update",
                          actionLabel: "Pull update",
                          actionVariant: "default",
                          resourceKind: "Image",
                          resourceName: ref,
                          hostAlias: hostAlias ?? hostId,
                          description:
                            "Pulls the newer image digest for this tag from the registry.",
                        });
                        if (!confirmed) return;
                        const jobId = startPull(hostId, ref);
                        void jobId;
                      })();
                    }}
                    title="Update available, pull now"
                    className="shrink-0 cursor-pointer rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-medium text-amber-600 hover:bg-amber-500/25 dark:text-amber-400"
                  >
                    update
                  </button>
                ) : null}
                {busyImages[id] ? (
                  <span className="shrink-0 text-[11px] font-normal text-muted-foreground">
                    removing...
                  </span>
                ) : null}
              </>
            }
            subtitle={`${String(img.Size ?? "")} · ${id.slice(0, 12)}${update?.status === "checking" ? " · checking updates..." : ""}`}
            actions={
              <>
                <PanelIconButton
                  size="row"
                  label={`Check for updates to ${ref}`}
                  stopPropagation
                  onClick={() => void checkUpdate(hostId, ref)}
                >
                  <HugeiconsIcon
                    icon={Refresh01Icon}
                    size={13}
                    strokeWidth={1.75}
                  />
                </PanelIconButton>
                <PanelIconButton
                  size="row"
                  label={`Remove image ${ref}`}
                  danger
                  stopPropagation
                  onClick={() => {
                    void (async () => {
                      const confirmed = await confirmDockerAction({
                        title: "Remove image",
                        actionLabel: "Remove",
                        actionVariant: "destructive",
                        resourceKind: "Image",
                        resourceName: ref,
                        resourceDetails: `ID: ${id.slice(0, 12)} · Size: ${String(img.Size ?? "")}`,
                        hostAlias: hostAlias ?? hostId,
                        description:
                          "Removes this image from the remote host. Any containers referencing this image should be stopped or removed first.",
                      });
                      if (!confirmed) return;
                      void removeImage(hostId, id, true);
                    })();
                  }}
                >
                  <HugeiconsIcon
                    icon={Delete02Icon}
                    size={13}
                    strokeWidth={1.75}
                  />
                </PanelIconButton>
              </>
            }
          />
        );
      })}
      {activePulls.length > 0 ? (
        <div className="px-2 pt-2 text-[11px] text-muted-foreground">
          {activePulls.length} pull{activePulls.length === 1 ? "" : "s"} in
          progress.
        </div>
      ) : null}
      <div className="flex gap-1.5 px-2 pt-2">
        <Button
          variant="secondary"
          size="xs"
          className="h-7 rounded-md text-xs"
          onClick={onPull}
        >
          Pull image
        </Button>
        <Button
          variant="ghost"
          size="xs"
          className="h-7 rounded-md text-xs text-muted-foreground"
          onClick={onRegistry}
        >
          Registry login
        </Button>
      </div>
    </div>
  );
}

function VolumesList({
  hostId,
  hostAlias,
  filter,
  onInspect,
}: {
  hostId: string;
  hostAlias?: string | null;
  filter: string;
  onInspect: (kind: "volume", id: string, title: string) => void;
}) {
  const volumes = useDockerStore((s) => s.byHost[hostId]?.volumes);
  const removeVolume = useDockerStore((s) => s.removeVolume);

  const filtered = useMemo(() => {
    const items = volumes?.items ?? [];
    const q = filter.trim().toLowerCase();
    if (!q) return items;
    return items.filter((v) =>
      [v.Name, v.Driver, v.Mountpoint, v.Scope]
        .filter(Boolean)
        .some((x) => String(x).toLowerCase().includes(q)),
    );
  }, [volumes?.items, filter]);

  if (volumes?.loading && filtered.length === 0) {
    return <PanelLoading label="Loading volumes..." />;
  }
  if (volumes?.error && filtered.length === 0) {
    return (
      <div className="p-1">
        <PanelNotice tone="error" message={volumes.error} />
      </div>
    );
  }
  if (filtered.length === 0) {
    return (
      <PanelEmpty
        icon={<DockerIcon size={16} />}
        title={filter ? "No matching volumes" : "No volumes"}
        description={
          filter
            ? "No volumes match the filter."
            : "There are no Docker volumes on this host."
        }
      />
    );
  }
  return (
    <div className="flex flex-col gap-px">
      {filtered.map((v) => {
        const name = String(v.Name ?? "?");
        return (
          <PanelRow
            key={name}
            title={<span className="truncate">{name}</span>}
            subtitle={`${String(v.Driver ?? "")} · ${String(v.Scope ?? "")}`}
            onClick={() => onInspect("volume", name, name)}
            actions={
              <>
                <PanelIconButton
                  size="row"
                  label={`Inspect volume ${name}`}
                  stopPropagation
                  onClick={() => onInspect("volume", name, name)}
                >
                  <HugeiconsIcon
                    icon={File02Icon}
                    size={13}
                    strokeWidth={1.75}
                  />
                </PanelIconButton>
                <PanelIconButton
                  size="row"
                  label={`Remove volume ${name}`}
                  danger
                  stopPropagation
                  onClick={() => {
                    void (async () => {
                      const confirmed = await confirmDockerAction({
                        title: "Remove volume",
                        actionLabel: "Remove",
                        actionVariant: "destructive",
                        resourceKind: "Volume",
                        resourceName: name,
                        resourceDetails: `${String(v.Driver ?? "")} · ${String(v.Scope ?? "")}`,
                        hostAlias: hostAlias ?? hostId,
                        description:
                          "Permanently deletes this Docker volume and all stored data from the host.",
                      });
                      if (!confirmed) return;
                      void removeVolume(hostId, name);
                    })();
                  }}
                >
                  <HugeiconsIcon
                    icon={Delete02Icon}
                    size={13}
                    strokeWidth={1.75}
                  />
                </PanelIconButton>
              </>
            }
          />
        );
      })}
    </div>
  );
}

function NetworksList({
  hostId,
  hostAlias,
  filter,
  onInspect,
}: {
  hostId: string;
  hostAlias?: string | null;
  filter: string;
  onInspect: (kind: "network", id: string, title: string) => void;
}) {
  const networks = useDockerStore((s) => s.byHost[hostId]?.networks);
  const removeNetwork = useDockerStore((s) => s.removeNetwork);

  const filtered = useMemo(() => {
    const items = networks?.items ?? [];
    const q = filter.trim().toLowerCase();
    if (!q) return items;
    return items.filter((n) =>
      [n.Name, n.Driver, n.Scope, n.ID ?? n.Id]
        .filter(Boolean)
        .some((x) => String(x).toLowerCase().includes(q)),
    );
  }, [networks?.items, filter]);

  if (networks?.loading && filtered.length === 0) {
    return <PanelLoading label="Loading networks..." />;
  }
  if (networks?.error && filtered.length === 0) {
    return (
      <div className="p-1">
        <PanelNotice tone="error" message={networks.error} />
      </div>
    );
  }
  if (filtered.length === 0) {
    return (
      <PanelEmpty
        icon={<DockerIcon size={16} />}
        title={filter ? "No matching networks" : "No networks"}
        description={
          filter
            ? "No networks match the filter."
            : "There are no Docker networks on this host."
        }
      />
    );
  }
  const isBuiltin = (name: string) =>
    name === "bridge" || name === "host" || name === "none";
  return (
    <div className="flex flex-col gap-px">
      {filtered.map((n) => {
        const name = String(n.Name ?? "?");
        const builtin = isBuiltin(name);
        const netId = String(n.ID ?? n.Id ?? "");
        return (
          <PanelRow
            key={String(n.ID ?? n.Id ?? name)}
            leading={
              <span
                role="img"
                aria-label={n.Driver ? String(n.Driver) : "network"}
                className="mt-1 size-2 shrink-0 rounded-full bg-muted-foreground/40"
              />
            }
            title={<span className="truncate">{name}</span>}
            subtitle={`${String(n.Driver ?? "")} · ${String(n.Scope ?? "")}`}
            meta={
              builtin ? (
                <span className="text-[11px] text-muted-foreground">
                  builtin
                </span>
              ) : undefined
            }
            onClick={builtin ? undefined : () => onInspect("network", name, name)}
            actions={
              !builtin ? (
                <>
                  <PanelIconButton
                    size="row"
                    label={`Inspect network ${name}`}
                    stopPropagation
                    onClick={() => onInspect("network", name, name)}
                  >
                    <HugeiconsIcon
                      icon={File02Icon}
                      size={13}
                      strokeWidth={1.75}
                    />
                  </PanelIconButton>
                  <PanelIconButton
                    size="row"
                    label={`Remove network ${name}`}
                    danger
                    stopPropagation
                    onClick={() => {
                      void (async () => {
                        const confirmed = await confirmDockerAction({
                          title: "Remove network",
                          actionLabel: "Remove",
                          actionVariant: "destructive",
                          resourceKind: "Network",
                          resourceName: name,
                          resourceDetails: netId
                            ? `ID: ${netId.slice(0, 12)} · ${String(n.Driver ?? "")}`
                            : undefined,
                          hostAlias: hostAlias ?? hostId,
                          description:
                            "Deletes this network. Connected containers will lose connectivity.",
                        });
                        if (!confirmed) return;
                        void removeNetwork(hostId, name);
                      })();
                    }}
                  >
                    <HugeiconsIcon
                      icon={Delete02Icon}
                      size={13}
                      strokeWidth={1.75}
                    />
                  </PanelIconButton>
                </>
              ) : undefined
            }
          />
        );
      })}
    </div>
  );
}

function imageId(img: {
  ID?: string;
  Id?: string;
  [key: string]: unknown;
}): string {
  const raw = String(img.ID ?? img.Id ?? "?");
  return raw.replace(/^sha256:/, "").slice(0, 12);
}

function imageRef(img: {
  Repository?: string;
  Tag?: string;
  Digest?: string;
  [key: string]: unknown;
}): string {
  const repo = String(img.Repository ?? "<none>");
  const tag = String(img.Tag ?? "<none>");
  if (repo === "<none>" && tag === "<none>")
    return String(img.Digest ?? imageId(img));
  return `${repo}:${tag}`;
}
