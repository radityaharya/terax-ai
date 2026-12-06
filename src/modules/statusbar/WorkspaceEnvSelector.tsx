import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { IS_WINDOWS } from "@/lib/platform";
import { cn } from "@/lib/utils";
import {
  HostIdentity,
  hostMeta,
  refreshHosts,
  resolveHostColor,
  useHostStore,
  type SshHost,
} from "@/modules/hosts";
import {
  LOCAL_WORKSPACE,
  useWorkspaceEnvStore,
  type WorkspaceEnv,
} from "@/modules/workspace";
import {
  ComputerIcon,
  ComputerTerminal01Icon,
  Refresh01Icon,
  ServerStack03Icon,
  Settings02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Command as CommandPrimitive } from "cmdk";
import { useEffect, useState } from "react";

type Props = {
  onSelect: (env: WorkspaceEnv) => void;
  /** When provided, the picker footer offers a "Manage hosts…" action. */
  onManageHosts?: () => void;
};

type WslState = {
  distros: { name: string; default: boolean; running: boolean }[];
  loading: boolean;
  error: string | null;
};

const LOCAL_LABEL = IS_WINDOWS ? "Windows" : "Local";

const TRIGGER_CLASS =
  "flex h-6 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary/40 data-[state=open]:bg-accent data-[state=open]:text-foreground";

const GROUP_CLASS =
  "p-1 **:[[cmdk-group-heading]]:px-2 **:[[cmdk-group-heading]]:py-1 **:[[cmdk-group-heading]]:text-[11px] **:[[cmdk-group-heading]]:font-medium **:[[cmdk-group-heading]]:text-muted-foreground";

const ITEM_CLASS =
  "h-8 gap-2 rounded-md px-2 py-0 text-[13px] [&_svg:not([class*='size-'])]:size-3.5 data-selected:bg-accent";

/** Hook-free wrapper so non-Windows never subscribes to the distro state. */
export function WorkspaceEnvSelector(props: Props) {
  if (!IS_WINDOWS) return <WorkspaceEnvSelectorHosts {...props} />;
  return <WorkspaceEnvSelectorWindows {...props} />;
}

/** Non-Windows (and fallback): local plus SSH host jumps, no WSL section. */
function WorkspaceEnvSelectorHosts(props: Props) {
  const env = useWorkspaceEnvStore((s) => s.env);
  const hosts = useHostStore((s) => s.hosts);
  useEffect(() => {
    if (hosts.length === 0) void refreshHosts();
  }, [hosts.length]);

  if (hosts.length === 0) {
    return (
      <span
        title="Workspace environment"
        className="flex h-6 shrink-0 items-center gap-1.5 px-2 text-xs text-muted-foreground"
      >
        <EnvLabel env={env} hosts={hosts} />
      </span>
    );
  }
  return (
    <EnvPicker
      {...props}
      onOpen={() => {
        void refreshHosts();
      }}
      onRefresh={() => {
        void refreshHosts();
      }}
    />
  );
}

function WorkspaceEnvSelectorWindows(props: Props) {
  const distros = useWorkspaceEnvStore((s) => s.distros);
  const loading = useWorkspaceEnvStore((s) => s.loading);
  const error = useWorkspaceEnvStore((s) => s.error);
  const refreshDistros = useWorkspaceEnvStore((s) => s.refreshDistros);
  const hostCount = useHostStore((s) => s.hosts.length);

  return (
    <EnvPicker
      {...props}
      wsl={{ distros, loading, error }}
      onOpen={() => {
        if (distros.length === 0 && !loading) void refreshDistros();
        if (hostCount === 0) void refreshHosts();
      }}
      onRefresh={() => {
        void refreshDistros();
        void refreshHosts();
      }}
    />
  );
}

function findHost(hosts: SshHost[], hostId: string): SshHost | undefined {
  return hosts.find((h) => h.id === hostId);
}

function EnvLabel({ env, hosts }: { env: WorkspaceEnv; hosts: SshHost[] }) {
  if (env.kind === "ssh") {
    const host = findHost(hosts, env.hostId);
    return (
      <>
        <span
          aria-hidden
          className="size-2 shrink-0 rounded-full"
          style={{
            backgroundColor: resolveHostColor({
              id: env.hostId,
              alias: host?.alias,
              color: host?.color,
            }),
          }}
        />
        <span className="max-w-32 truncate">{host?.alias ?? env.hostId}</span>
      </>
    );
  }
  return (
    <>
      <HugeiconsIcon
        icon={env.kind === "wsl" ? ComputerTerminal01Icon : ComputerIcon}
        size={13}
        strokeWidth={1.75}
        className="shrink-0"
      />
      <span className="max-w-32 truncate">
        {env.kind === "wsl" ? env.distro : LOCAL_LABEL}
      </span>
    </>
  );
}

function envValue(env: WorkspaceEnv): string {
  if (env.kind === "wsl") return `wsl:${env.distro}`;
  if (env.kind === "ssh") return `ssh:${env.hostId}`;
  return "local";
}

function EnvPicker({
  onSelect,
  onManageHosts,
  onOpen,
  onRefresh,
  wsl,
}: Props & {
  wsl?: WslState;
  onOpen: () => void;
  onRefresh: () => void;
}) {
  const env = useWorkspaceEnvStore((s) => s.env);
  const hosts = useHostStore((s) => s.hosts);
  const connections = useHostStore((s) => s.connections);
  const [open, setOpen] = useState(false);

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (next) onOpen();
  };

  const choose = (next: WorkspaceEnv) => {
    setOpen(false);
    onSelect(next);
  };

  const current = envValue(env);

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          title="Workspace environment"
          aria-label="Switch workspace environment"
          className={TRIGGER_CLASS}
        >
          <EnvLabel env={env} hosts={hosts} />
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        sideOffset={6}
        // Radix would hand focus back to the trigger on close, stealing it
        // from the terminal the selection just opened.
        onCloseAutoFocus={(e) => e.preventDefault()}
        className="w-[300px] gap-0 overflow-hidden rounded-lg p-0 text-[13px]"
      >
        <Command
          defaultValue={current}
          className="rounded-none bg-transparent p-0"
        >
          <div className="flex h-9 shrink-0 items-center gap-2 border-b border-border/60 px-3">
            <CommandPrimitive.Input
              autoFocus
              placeholder="Switch environment…"
              className="h-full w-full bg-transparent text-[13px] outline-none placeholder:text-muted-foreground"
            />
          </div>
          <CommandList className="max-h-72 p-0.5">
            <CommandEmpty className="py-6 text-[13px] text-muted-foreground">
              No matching environments
            </CommandEmpty>
            <CommandGroup heading="Local" className={GROUP_CLASS}>
              <CommandItem
                value="local"
                keywords={["windows", "local", "this computer"]}
                data-checked={current === "local"}
                onSelect={() => choose(LOCAL_WORKSPACE)}
                className={ITEM_CLASS}
              >
                <HugeiconsIcon
                  icon={ComputerIcon}
                  strokeWidth={1.75}
                  className="text-muted-foreground"
                />
                <span className="flex-1 truncate font-medium">
                  {LOCAL_LABEL}
                </span>
              </CommandItem>
            </CommandGroup>
            {wsl && (
              <CommandGroup heading="WSL" className={GROUP_CLASS}>
                {wsl.distros.length === 0 ? (
                  <MutedRow>
                    {wsl.loading
                      ? "Loading WSL distros…"
                      : wsl.error
                        ? "WSL unavailable"
                        : "No WSL distros found"}
                  </MutedRow>
                ) : (
                  wsl.distros.map((distro) => (
                    <CommandItem
                      key={distro.name}
                      value={`wsl:${distro.name}`}
                      keywords={[distro.name, "wsl", "linux"]}
                      data-checked={current === `wsl:${distro.name}`}
                      onSelect={() =>
                        choose({ kind: "wsl", distro: distro.name })
                      }
                      className={ITEM_CLASS}
                    >
                      <HugeiconsIcon
                        icon={ComputerTerminal01Icon}
                        strokeWidth={1.75}
                        className="text-muted-foreground"
                      />
                      <span className="min-w-0 flex-1 truncate font-medium">
                        {distro.name}
                      </span>
                      {distro.running && (
                        <span className="shrink-0 text-[11px] font-normal text-muted-foreground">
                          Running
                        </span>
                      )}
                    </CommandItem>
                  ))
                )}
              </CommandGroup>
            )}
            {hosts.length > 0 && (
              <CommandGroup heading="SSH hosts" className={GROUP_CLASS}>
                {hosts.map((host) => (
                  <CommandItem
                    key={host.id}
                    value={`ssh:${host.id}`}
                    keywords={[host.alias, host.hostname, host.user, "ssh"]}
                    data-checked={current === `ssh:${host.id}`}
                    onSelect={() => choose({ kind: "ssh", hostId: host.id })}
                    className={cn(ITEM_CLASS, "gap-2")}
                  >
                    <HostIdentity
                      host={host}
                      status={connections[host.id]}
                      subtitle={hostMeta(host)}
                      layout="inline"
                      ringClassName="ring-popover group-data-selected/command-item:ring-accent"
                    />
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </CommandList>
          <div className="flex shrink-0 flex-col gap-0.5 border-t border-border/60 p-1">
            {onManageHosts && (
              <FooterButton
                icon={Settings02Icon}
                label="Manage hosts…"
                onClick={() => {
                  setOpen(false);
                  onManageHosts();
                }}
              />
            )}
            <FooterButton
              icon={Refresh01Icon}
              label="Refresh"
              onClick={onRefresh}
            />
          </div>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

function MutedRow({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-8 items-center gap-2 px-2 text-[13px] text-muted-foreground">
      <HugeiconsIcon
        icon={ServerStack03Icon}
        size={14}
        strokeWidth={1.75}
        className="shrink-0 opacity-0"
      />
      {children}
    </div>
  );
}

function FooterButton({
  icon,
  label,
  onClick,
}: {
  icon: typeof Refresh01Icon;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary/40"
    >
      <HugeiconsIcon
        icon={icon}
        size={14}
        strokeWidth={1.75}
        className="shrink-0"
      />
      {label}
    </button>
  );
}
