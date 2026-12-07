import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useWorkspaceEnvStore } from "@/modules/workspace";
import {
  ArrowDown01Icon,
  ArrowRight01Icon,
  Cancel01Icon,
  Delete02Icon,
  Folder01Icon,
  FolderOpenIcon,
  PencilEdit02Icon,
  PlusSignIcon,
  Refresh01Icon,
  SearchIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { HostAvatar, HostIdentity, hostMeta } from "./HostGlyph";
import {
  type ConnectionStatus,
  deleteHost,
  probeHost,
  refreshHosts,
  refreshImported,
  useHostStore,
} from "./lib/hostStore";
import { type FolderNode, buildHostTree } from "./lib/hostTree";
import { disconnectHost } from "./lib/idleDisconnect";
import type { ImportedHost, SshHost } from "./lib/types";

type Props = {
  /** Opens a new terminal tab on the host. */
  onConnect: (host: SshHost) => void;
  onEdit: (host: SshHost | null) => void;
  onShowHostKey: (host: SshHost) => void;
  onShowAuth: (host: SshHost, next: string, message: string) => void;
};

export function HostsPanel({
  onConnect,
  onEdit,
  onShowHostKey,
  onShowAuth,
}: Props) {
  const hosts = useHostStore((s) => s.hosts);
  const imported = useHostStore((s) => s.imported);
  const importedLoaded = useHostStore((s) => s.importedLoaded);
  const loading = useHostStore((s) => s.loading);
  const error = useHostStore((s) => s.error);
  const connections = useHostStore((s) => s.connections);
  const env = useWorkspaceEnvStore((s) => s.env);
  const [filter, setFilter] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  useEffect(() => {
    void refreshHosts();
    void refreshImported();
  }, []);

  const activeHostId = env.kind === "ssh" ? env.hostId : null;
  const query = filter.trim().toLowerCase();

  const { connected, saved } = useMemo(() => {
    const matches = query
      ? hosts.filter(
          (h) =>
            h.alias.toLowerCase().includes(query) ||
            h.hostname.toLowerCase().includes(query) ||
            h.user.toLowerCase().includes(query),
        )
      : hosts;
    return {
      connected: matches.filter((h) => connections[h.id]?.state === "online"),
      saved: matches.filter((h) => connections[h.id]?.state !== "online"),
    };
  }, [hosts, connections, query]);

  const savedTree = useMemo(() => buildHostTree(saved), [saved]);

  const unimported = useMemo(() => {
    const rest = imported.filter(
      (i) => !hosts.some((h) => h.alias === i.alias),
    );
    if (!query) return rest;
    return rest.filter(
      (i) =>
        i.alias.toLowerCase().includes(query) ||
        (i.hostname ?? "").toLowerCase().includes(query) ||
        (i.user ?? "").toLowerCase().includes(query),
    );
  }, [imported, hosts, query]);

  const handleRowClick = async (host: SshHost) => {
    const existing = connections[host.id];
    if (existing?.state === "online") {
      onConnect(host);
      return;
    }
    const status = await probeHost(host);
    if (status.state === "online") onConnect(host);
    else if (status.state === "host-key") onShowHostKey(host);
    else if (status.state === "needs-auth")
      onShowAuth(host, status.next, status.message);
  };

  const renderRow = (host: SshHost) => (
    <HostRow
      key={host.id}
      host={host}
      status={connections[host.id]}
      active={host.id === activeHostId}
      confirmingDelete={confirmDelete === host.id}
      onClick={() => void handleRowClick(host)}
      onDisconnect={() => disconnectHost(host.id)}
      onEdit={() => onEdit(host)}
      onDelete={() => setConfirmDelete(host.id)}
      onConfirmDelete={() => {
        setConfirmDelete(null);
        void deleteHost(host.id);
      }}
      onCancelDelete={() => setConfirmDelete(null)}
    />
  );

  const showImported = importedLoaded && unimported.length > 0;
  const nothingVisible =
    connected.length === 0 && saved.length === 0 && !showImported;

  let body: ReactNode;
  if (loading && hosts.length === 0) {
    body = <EmptyNote text="Loading hosts…" />;
  } else if (error && hosts.length === 0) {
    body = <EmptyNote text={error} />;
  } else if (nothingVisible && query) {
    body = <EmptyNote text={`No hosts match “${filter.trim()}”`} />;
  } else if (nothingVisible) {
    body = (
      <div className="flex flex-col items-center gap-3 px-4 py-10 text-center">
        <p className="text-[13px] text-muted-foreground">No SSH hosts yet</p>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => onEdit(null)}
        >
          <HugeiconsIcon icon={PlusSignIcon} size={13} strokeWidth={2} />
          Add host
        </Button>
      </div>
    );
  } else {
    body = (
      <>
        {connected.length > 0 && (
          <HostGroup
            storageKey="terax.hosts.group.connected"
            label="Connected"
            count={connected.length}
            forceOpen={query !== ""}
          >
            {connected.map(renderRow)}
          </HostGroup>
        )}
        {saved.length > 0 && (
          <HostGroup
            storageKey="terax.hosts.group.saved"
            label="Saved hosts"
            count={saved.length}
            forceOpen={query !== ""}
          >
            {savedTree.folders.map((f) => (
              <FolderBranch
                key={f.path}
                node={f}
                depth={0}
                forceOpen={query !== ""}
                renderRow={renderRow}
              />
            ))}
            {savedTree.hosts.map(renderRow)}
          </HostGroup>
        )}
        {showImported && (
          <HostGroup
            storageKey={SSH_CONFIG_COLLAPSED_KEY}
            label="From ~/.ssh/config"
            count={unimported.length}
            defaultCollapsed
            forceOpen={query !== ""}
          >
            <ImportedRows
              hosts={unimported}
              onImport={() => void refreshHosts()}
            />
          </HostGroup>
        )}
      </>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader
        onAdd={() => onEdit(null)}
        onRefresh={() => {
          void refreshHosts();
          void refreshImported();
        }}
      />
      <div className="shrink-0 px-3 pb-2">
        <div className="relative">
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
            placeholder="Search hosts"
            aria-label="Search hosts"
            spellCheck={false}
            className="h-8 w-full rounded-md border border-transparent bg-muted/50 pl-8 pr-2 text-[13px] outline-none transition-colors placeholder:text-muted-foreground focus:border-ring/40 focus:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring/20"
          />
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">{body}</div>
    </div>
  );
}

function PanelHeader({
  onAdd,
  onRefresh,
}: {
  onAdd: () => void;
  onRefresh: () => void;
}) {
  return (
    <div className="flex h-11 shrink-0 items-center justify-between pl-4 pr-3">
      <span className="text-[13px] font-semibold text-foreground">Hosts</span>
      <div className="flex items-center gap-0.5">
        <IconButton label="Refresh hosts" onClick={onRefresh}>
          <HugeiconsIcon icon={Refresh01Icon} size={14} strokeWidth={1.75} />
        </IconButton>
        <IconButton label="Add host" onClick={onAdd}>
          <HugeiconsIcon icon={PlusSignIcon} size={15} strokeWidth={1.75} />
        </IconButton>
      </div>
    </div>
  );
}

function IconButton({
  label,
  onClick,
  stopPropagation = false,
  className,
  children,
}: {
  label: string;
  onClick: () => void;
  stopPropagation?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={(e) => {
        if (stopPropagation) e.stopPropagation();
        onClick();
      }}
      className={cn(
        "flex size-6 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary/40",
        className,
      )}
    >
      {children}
    </button>
  );
}

function EmptyNote({ text }: { text: string }) {
  return (
    <div className="px-3 py-10 text-center text-[13px] text-muted-foreground">
      {text}
    </div>
  );
}

function readFlag(key: string, fallback: boolean): boolean {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v === "1";
  } catch {
    return fallback;
  }
}

function HostGroup({
  storageKey,
  label,
  count,
  defaultCollapsed = false,
  forceOpen,
  children,
}: {
  storageKey: string;
  label: string;
  count: number;
  defaultCollapsed?: boolean;
  /** An active search overrides the persisted collapse so matches stay visible. */
  forceOpen: boolean;
  children: ReactNode;
}) {
  const [collapsed, setCollapsed] = useState(() =>
    readFlag(storageKey, defaultCollapsed),
  );
  const toggle = () => {
    setCollapsed((v) => {
      try {
        localStorage.setItem(storageKey, v ? "0" : "1");
      } catch {}
      return !v;
    });
  };
  const open = forceOpen || !collapsed;
  return (
    <section className="mb-2">
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        className="group/header flex h-7 w-full items-center gap-1 rounded-md px-2 text-left text-xs font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary/40"
      >
        <span className="truncate">{label}</span>
        <HugeiconsIcon
          icon={open ? ArrowDown01Icon : ArrowRight01Icon}
          size={12}
          strokeWidth={2}
          className={cn(
            "shrink-0 transition-opacity group-hover/header:opacity-100 group-focus-visible/header:opacity-100",
            open ? "opacity-0" : "opacity-100",
          )}
        />
        <span className="ml-auto pl-2 font-normal tabular-nums text-muted-foreground/80">
          {count}
        </span>
      </button>
      {open && <div className="flex flex-col gap-px">{children}</div>}
    </section>
  );
}

function FolderBranch({
  node,
  depth,
  forceOpen,
  renderRow,
}: {
  node: FolderNode;
  depth: number;
  forceOpen: boolean;
  renderRow: (host: SshHost) => ReactNode;
}) {
  const storageKey = `terax.hosts.folder.${node.path}`;
  const [collapsed, setCollapsed] = useState(() =>
    readFlag(storageKey, false),
  );
  const open = forceOpen || !collapsed;
  const toggle = () =>
    setCollapsed((v) => {
      try {
        localStorage.setItem(storageKey, v ? "0" : "1");
      } catch {}
      return !v;
    });
  return (
    <div>
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        style={{ paddingLeft: 8 + depth * 14 }}
        className="flex h-8 w-full items-center gap-1.5 rounded-md pr-2 text-left text-[13px] font-medium text-foreground/90 outline-none transition-colors hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-primary/40"
      >
        <HugeiconsIcon
          icon={open ? ArrowDown01Icon : ArrowRight01Icon}
          size={12}
          strokeWidth={2}
          className="shrink-0 text-muted-foreground"
        />
        <HugeiconsIcon
          icon={open ? FolderOpenIcon : Folder01Icon}
          size={15}
          strokeWidth={1.75}
          className="shrink-0 text-muted-foreground"
        />
        <span className="truncate">{node.name}</span>
        <span className="ml-auto pl-2 text-xs font-normal tabular-nums text-muted-foreground/80">
          {node.total}
        </span>
      </button>
      {open && (
        <div className="flex flex-col gap-px">
          {node.folders.map((f) => (
            <FolderBranch
              key={f.path}
              node={f}
              depth={depth + 1}
              forceOpen={forceOpen}
              renderRow={renderRow}
            />
          ))}
          {node.hosts.map((h) => (
            <div key={h.id} style={{ paddingLeft: (depth + 1) * 14 }}>
              {renderRow(h)}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function HostRow({
  host,
  status,
  active,
  confirmingDelete,
  onClick,
  onEdit,
  onDelete,
  onConfirmDelete,
  onCancelDelete,
  onDisconnect,
}: {
  host: SshHost;
  status: ConnectionStatus | undefined;
  active: boolean;
  confirmingDelete: boolean;
  onClick: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onConfirmDelete: () => void;
  onCancelDelete: () => void;
  onDisconnect: () => void;
}) {
  const problem =
    status?.state === "offline" ||
    status?.state === "needs-auth" ||
    status?.state === "host-key"
      ? status
      : null;
  const meta = hostMeta(host);
  let subtitle: ReactNode = meta;
  if (confirmingDelete) {
    subtitle = <span className="text-destructive">Delete this host?</span>;
  } else if (problem) {
    subtitle = (
      <span
        title={problem.message}
        className={
          problem.state === "offline"
            ? "text-destructive/80"
            : "text-amber-600 dark:text-amber-400"
        }
      >
        {problem.message}
      </span>
    );
  }
  const home = status?.state === "online" && status.home ? status.home : null;

  return (
    // biome-ignore lint/a11y/useSemanticElements: row hosts nested buttons, cannot be a <button>
    <div
      role="button"
      tabIndex={0}
      title={
        status?.state === "online"
          ? `Open another terminal on ${host.alias}${home ? ` (${home})` : ""}`
          : `Connect to ${host.alias}`
      }
      onClick={confirmingDelete ? undefined : onClick}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !confirmingDelete) {
          e.preventDefault();
          onClick();
        }
      }}
      className={cn(
        "group relative flex h-11 cursor-pointer select-none items-center gap-2.5 rounded-md px-2 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary/40",
        active ? "bg-accent" : "hover:bg-accent/60",
      )}
    >
      <HostIdentity
        host={host}
        status={status}
        subtitle={subtitle}
        ringClassName={
          active ? "ring-accent" : "ring-sidebar group-hover:ring-accent/60"
        }
      />
      {confirmingDelete ? (
        <span className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onConfirmDelete();
            }}
            className="h-6 rounded-md px-2 text-xs font-medium text-destructive outline-none transition-colors hover:bg-destructive/10 focus-visible:ring-2 focus-visible:ring-destructive/40"
          >
            Delete
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onCancelDelete();
            }}
            className="h-6 rounded-md px-2 text-xs text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary/40"
          >
            Keep
          </button>
        </span>
      ) : (
        <span className="hidden shrink-0 items-center gap-0.5 group-hover:flex group-focus-within:flex">
          {status?.state === "online" && (
            <IconButton
              label="Disconnect host"
              onClick={onDisconnect}
              stopPropagation
            >
              <HugeiconsIcon icon={Cancel01Icon} size={13} strokeWidth={1.75} />
            </IconButton>
          )}
          <IconButton label="Edit host" onClick={onEdit} stopPropagation>
            <HugeiconsIcon
              icon={PencilEdit02Icon}
              size={13}
              strokeWidth={1.75}
            />
          </IconButton>
          <IconButton label="Delete host" onClick={onDelete} stopPropagation>
            <HugeiconsIcon icon={Delete02Icon} size={13} strokeWidth={1.75} />
          </IconButton>
        </span>
      )}
    </div>
  );
}

const SSH_CONFIG_COLLAPSED_KEY = "terax.hosts.sshConfigCollapsed";

function ImportedRows({
  hosts,
  onImport,
}: {
  hosts: ImportedHost[];
  onImport: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  return (
    <>
      {hosts.map((h) => (
        <button
          key={h.alias}
          type="button"
          disabled={busy !== null}
          title={`Import ${h.alias}`}
          onClick={() => {
            setBusy(h.alias);
            importOne(h.alias).finally(() => {
              setBusy(null);
              onImport();
            });
          }}
          className="group flex h-11 w-full items-center gap-2.5 rounded-md px-2 text-left outline-none transition-colors hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-primary/40 disabled:opacity-50"
        >
          <HostAvatar
            host={{ alias: h.alias }}
            muted
            ringClassName="ring-sidebar group-hover:ring-accent/60"
          />
          <span className="flex min-w-0 flex-1 flex-col gap-px">
            <span className="truncate text-[13px] font-medium leading-[18px]">
              {h.alias}
            </span>
            <span className="truncate text-xs leading-4 text-muted-foreground">
              {busy === h.alias ? "Importing…" : hostMeta(h)}
            </span>
          </span>
          <span className="hidden shrink-0 items-center gap-1 text-xs text-muted-foreground group-hover:flex group-focus-visible:flex">
            <HugeiconsIcon icon={PlusSignIcon} size={12} strokeWidth={2} />
            Import
          </span>
        </button>
      ))}
    </>
  );
}

async function importOne(alias: string): Promise<void> {
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("ssh_import_host", { alias, user: null });
}
