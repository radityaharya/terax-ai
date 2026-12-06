import { PanelIconButton, PanelNotice } from "@/components/panel";
import { cn } from "@/lib/utils";
import {
  ArrowDown01Icon,
  PlayIcon,
  Refresh01Icon,
  StopIcon,
  Tag02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useState } from "react";
import { confirmDockerAction } from "../lib/dockerConfirmStore";
import {
  useDockerStore,
  type ComposeProjectState,
  type StatsSample,
} from "../lib/dockerStore";
import type { DockerContainer } from "../lib/types";
import { ContainerRow } from "./ContainerRow";

type ContainerHandlers = (c: DockerContainer) => {
  onInspect: () => void;
  onLogs: () => void;
  onLogsTab: () => void;
  onExec: () => void;
};

type Props = {
  hostId: string;
  hostAlias?: string | null;
  project: ComposeProjectState;
  containersById: Record<string, DockerContainer>;
  statsById: Record<string, StatsSample>;
  containerHandlers: ContainerHandlers;
  /** Every compose file discovered in the project directory. When this is
   *  longer than one, the card exposes a multi-file picker so a folder with
   *  several compose files (or an override pair) can select what `-f` gets. */
  availableFiles?: string[];
};

/** Compose project card: per-service container rows with full lifecycle,
 *  multi-file selection, and profile opt-in. */
export function ComposeCard({
  hostId,
  hostAlias,
  project,
  containersById,
  statsById,
  containerHandlers,
  availableFiles,
}: Props) {
  const composeAction = useDockerStore((s) => s.composeAction);
  const setComposeProfiles = useDockerStore((s) => s.setComposeProfiles);
  const [filesOpen, setFilesOpen] = useState(false);
  // Selected file subset for `-f`. Defaults to every file the project was
  // registered with; the picker can narrow it.
  const [selectedFiles, setSelectedFiles] = useState<string[]>(project.files);
  const allFiles =
    availableFiles && availableFiles.length > 0 ? availableFiles : project.files;

  const profiles = project.profiles ?? [];
  const activeProfiles = project.activeProfiles;

  const toggleProfile = (name: string) => {
    const next = activeProfiles.includes(name)
      ? activeProfiles.filter((p) => p !== name)
      : [...activeProfiles, name];
    setComposeProfiles(hostId, project.name, next);
  };

  const toggleFile = (file: string) => {
    setSelectedFiles((prev) =>
      prev.includes(file) ? prev.filter((f) => f !== file) : [...prev, file],
    );
  };

  const run = async (
    action: "up" | "down" | "restart" | "pull",
    opts?: { build?: boolean; volumes?: boolean },
  ) => {
    const meta = {
      up: {
        title: "Start compose project",
        label: "Start",
        variant: "default" as const,
        desc: `Starts all service containers defined in ${project.name}.`,
      },
      restart: {
        title: "Restart compose project",
        label: "Restart",
        variant: "warning" as const,
        desc: `Restarts all running containers in ${project.name}.`,
      },
      pull: {
        title: "Pull compose images",
        label: "Pull",
        variant: "default" as const,
        desc: `Pulls updated images for all services in ${project.name}.`,
      },
      down: {
        title: "Stop compose project",
        label: "Stop",
        variant: "destructive" as const,
        desc: `Stops and removes all containers and networks created by ${project.name}.`,
      },
    }[action];

    // An empty selection would run compose with no -f and pick up whatever
    // cwd the agent happens to have. Never let that through.
    if (selectedFiles.length === 0) return;

    const profileNote =
      action !== "down" && activeProfiles.length > 0
        ? ` Profiles: ${activeProfiles.join(", ")}.`
        : "";

    const confirmed = await confirmDockerAction({
      title: meta.title,
      actionLabel: meta.label,
      actionVariant: meta.variant,
      resourceKind: "Compose Project",
      resourceName: project.name,
      resourceDetails: `${project.containers.length} container(s) · ${selectedFiles
        .map((f) => f.split("/").pop())
        .join(", ")}`,
      hostAlias: hostAlias ?? hostId,
      description: meta.desc + profileNote,
    });
    if (!confirmed) return;

    void composeAction(hostId, project.name, action, {
      ...opts,
      files: selectedFiles,
    });
  };

  const runningCount = project.containers.filter((id) => {
    const c = containersById[id];
    return c && String(c.State ?? "").toLowerCase().includes("running");
  }).length;

  return (
    <div className="rounded-lg border border-border p-2.5">
      <div className="flex items-center gap-1.5">
        <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-foreground">
          {project.name}
        </span>
        {profiles.length > 0 ? (
          <span
            className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-[11px] tabular-nums text-muted-foreground"
            title={`Declared profiles: ${profiles.join(", ")}`}
          >
            {activeProfiles.length}/{profiles.length} profiles
          </span>
        ) : null}
        <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
          {runningCount}/{project.containers.length} up
        </span>
        {project.loading ? (
          <span className="shrink-0 text-[11px] text-muted-foreground">
            working...
          </span>
        ) : null}
      </div>

      <button
        type="button"
        disabled={allFiles.length <= 1}
        onClick={() => allFiles.length > 1 && setFilesOpen((v) => !v)}
        title={allFiles.join("\n")}
        className={cn(
          "mt-0.5 flex max-w-full items-center gap-1 text-left text-[11px] text-muted-foreground",
          allFiles.length > 1 && "cursor-pointer hover:text-foreground",
        )}
      >
        <span className="truncate">
          {selectedFiles.length > 1
            ? `${selectedFiles.length} files`
            : (selectedFiles[0] ?? "-").split("/").pop()}
          {allFiles.length > 1 ? ` of ${allFiles.length}` : ""}
        </span>
      </button>

      {filesOpen && allFiles.length > 1 ? (
        <div className="mt-1.5 flex flex-col gap-0.5 rounded-md bg-muted/50 p-1">
          {allFiles.map((f) => {
            const name = f.split("/").pop() ?? f;
            const on = selectedFiles.includes(f);
            return (
              <button
                key={f}
                type="button"
                onClick={() => toggleFile(f)}
                title={f}
                aria-pressed={on}
                className={cn(
                  "flex cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-0.5 text-left font-mono text-[11px]",
                  on
                    ? "text-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <span
                  className={cn(
                    "size-2 shrink-0 rounded-sm border",
                    on
                      ? "border-primary bg-primary"
                      : "border-muted-foreground/40",
                  )}
                />
                <span className="truncate">{name}</span>
              </button>
            );
          })}
        </div>
      ) : null}

      {project.error ? (
        <PanelNotice tone="error" message={project.error} className="mt-1.5" />
      ) : null}

      {profiles.length > 0 ? (
        <div className="mt-1.5 flex flex-wrap items-center gap-1">
          <HugeiconsIcon
            icon={Tag02Icon}
            size={12}
            strokeWidth={1.75}
            className="shrink-0 text-muted-foreground"
          />
          {profiles.map((p) => {
            const on = activeProfiles.includes(p);
            return (
              <button
                key={p}
                type="button"
                onClick={() => toggleProfile(p)}
                aria-pressed={on}
                title={on ? `Disable profile ${p}` : `Enable profile ${p}`}
                className={cn(
                  "cursor-pointer rounded-md px-1.5 py-0.5 text-[11px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/40",
                  on
                    ? "bg-accent text-foreground"
                    : "bg-muted/50 text-muted-foreground hover:text-foreground",
                )}
              >
                {p}
              </button>
            );
          })}
        </div>
      ) : null}

      {project.containers.length > 0 ? (
        <div className="mt-1.5 flex flex-col gap-0.5">
          {project.containers.map((id) => {
            const c = containersById[id];
            if (!c) {
              return (
                <div
                  key={id}
                  className="px-2 py-1 font-mono text-[11px] text-muted-foreground"
                >
                  {id.slice(0, 12)}
                </div>
              );
            }
            return (
              <ContainerRow
                key={id}
                hostId={hostId}
                container={c}
                hostAlias={hostAlias}
                stats={statsById[id] ?? null}
                {...containerHandlers(c)}
              />
            );
          })}
        </div>
      ) : (
        <div className="mt-1.5 px-1 text-xs text-muted-foreground">
          No running services.
        </div>
      )}

      <div className="mt-2 flex items-center gap-0.5 border-t border-border pt-1.5">
        <PanelIconButton
          size="row"
          label={`Start ${project.name}`}
          disabled={selectedFiles.length === 0}
          stopPropagation
          onClick={() => void run("up")}
        >
          <HugeiconsIcon icon={PlayIcon} size={13} strokeWidth={1.75} />
        </PanelIconButton>
        <PanelIconButton
          size="row"
          label={`Restart ${project.name}`}
          disabled={selectedFiles.length === 0}
          stopPropagation
          onClick={() => void run("restart")}
        >
          <HugeiconsIcon icon={Refresh01Icon} size={13} strokeWidth={1.75} />
        </PanelIconButton>
        <PanelIconButton
          size="row"
          label={`Pull ${project.name}`}
          disabled={selectedFiles.length === 0}
          stopPropagation
          onClick={() => void run("pull")}
        >
          <HugeiconsIcon icon={ArrowDown01Icon} size={13} strokeWidth={1.75} />
        </PanelIconButton>
        <PanelIconButton
          size="row"
          label={`Stop ${project.name}`}
          disabled={selectedFiles.length === 0}
          stopPropagation
          onClick={() => void run("down", { volumes: false })}
        >
          <HugeiconsIcon icon={StopIcon} size={13} strokeWidth={1.75} />
        </PanelIconButton>
      </div>
    </div>
  );
}
