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
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import {
  deleteAllZellijSessions,
  deleteZellijSession,
  killAllZellijSessions,
  killZellijSession,
  listZellijSessions,
  renameZellijSession,
  type ZellijSessions,
} from "@/modules/ai/lib/native";
import {
  Alert01Icon,
  ArrowRight01Icon,
  Delete02Icon,
  MoreHorizontalIcon,
  PencilEdit02Icon,
  Refresh01Icon,
  StopIcon,
  TerminalIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ZellijConfirmDialog,
  type ZellijConfirmRequest,
} from "./ZellijConfirmDialog";

type Props = {
  /** Active SSH host, or null when the active tab isn't on an SSH host. */
  hostId: string | null;
  hostAlias?: string | null;
  /** Open a terminal tab reattaching to `session` on this host. */
  onAttach: (hostId: string, session: string) => void;
};

type LoadState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "ready"; data: ZellijSessions }
  | { kind: "error"; message: string };

type BusyKey = string | null;

export function ZellijPanel({ hostId, hostAlias, onAttach }: Props) {
  const [state, setState] = useState<LoadState>({ kind: "idle" });
  const [nonce, setNonce] = useState(0);
  const [confirm, setConfirm] = useState<ZellijConfirmRequest | null>(null);
  const [busy, setBusy] = useState<BusyKey>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);

  const refresh = useCallback(() => setNonce((n) => n + 1), []);

  useEffect(() => {
    if (!hostId) {
      setState({ kind: "idle" });
      return;
    }
    let cancelled = false;
    setState({ kind: "loading" });
    listZellijSessions(hostId)
      .then((data) => {
        if (!cancelled) setState({ kind: "ready", data });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        const message = error instanceof Error ? error.message : String(error);
        setState({ kind: "error", message });
      });
    return () => {
      cancelled = true;
    };
  }, [hostId, nonce]);

  useEffect(() => {
    setConfirm(null);
    setRenaming(null);
    setActionError(null);
    setBusy(null);
  }, [hostId]);

  const run = useCallback(
    async (key: string, label: string, action: () => Promise<void>) => {
      setBusy(key);
      setActionError(null);
      try {
        await action();
        setNonce((n) => n + 1);
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);
        setActionError(`${label} failed: ${message}`);
      } finally {
        setBusy(null);
      }
    },
    [],
  );

  const sessions = state.kind === "ready" ? state.data.sessions : [];
  const { runningSessions, exitedSessions } = useMemo(
    () => ({
      runningSessions: sessions.filter((s) => !s.exited),
      exitedSessions: sessions.filter((s) => s.exited),
    }),
    [sessions],
  );
  const name = hostAlias || hostId || "this host";

  const confirmRequest = (request: ZellijConfirmRequest) => {
    setConfirm(request);
  };

  const applyConfirm = async () => {
    if (!hostId || !confirm) return;
    const request = confirm;
    if (request.kind === "kill") {
      await run(request.session, "Stop", () =>
        killZellijSession(hostId, request.session),
      );
    } else if (request.kind === "delete") {
      await run(request.session, "Delete", () =>
        deleteZellijSession(hostId, request.session),
      );
    } else if (request.kind === "kill-all") {
      await run("all", "Stop all", () => killAllZellijSessions(hostId));
    } else {
      await run("all", "Delete all", () => deleteAllZellijSessions(hostId));
    }
    setConfirm(null);
  };

  const renderRow = (session: { name: string; exited: boolean }) => (
    <SessionRow
      key={session.name}
      session={session}
      busy={busy === session.name}
      renaming={renaming === session.name}
      disabled={busy !== null}
      onAttach={() => hostId && onAttach(hostId, session.name)}
      onStartRename={() => setRenaming(session.name)}
      onCancelRename={() => setRenaming(null)}
      onRename={(next) => {
        setRenaming(null);
        if (!hostId || next === session.name) return;
        void run(session.name, "Rename", () =>
          renameZellijSession(hostId, session.name, next),
        );
      }}
      onStop={() => confirmRequest({ kind: "kill", session: session.name })}
      onDelete={() =>
        confirmRequest({ kind: "delete", session: session.name })
      }
    />
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader
        title="Zellij"
        context={hostId ? name : undefined}
        actions={
          <>
            <PanelIconButton
              label="Refresh sessions"
              disabled={!hostId || state.kind === "loading"}
              onClick={refresh}
            >
              <HugeiconsIcon
                icon={Refresh01Icon}
                size={15}
                strokeWidth={1.75}
                className={cn(state.kind === "loading" && "animate-spin")}
              />
            </PanelIconButton>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <PanelIconButton
                  label="Session actions"
                  disabled={!hostId || sessions.length === 0}
                >
                  <HugeiconsIcon
                    icon={MoreHorizontalIcon}
                    size={15}
                    strokeWidth={1.75}
                  />
                </PanelIconButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48 rounded-lg p-1">
                <DropdownMenuLabel className="px-2 py-1 text-xs font-medium text-muted-foreground">
                  {sessions.length} session{sessions.length === 1 ? "" : "s"}
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className="gap-2 rounded-md px-2 py-1.5 text-xs"
                  onSelect={() =>
                    confirmRequest({
                      kind: "kill-all",
                      count: sessions.length,
                    })
                  }
                >
                  <HugeiconsIcon
                    icon={StopIcon}
                    size={14}
                    strokeWidth={1.75}
                    className="text-muted-foreground"
                  />
                  Stop all sessions
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="gap-2 rounded-md px-2 py-1.5 text-xs text-destructive focus:text-destructive"
                  onSelect={() =>
                    confirmRequest({
                      kind: "delete-all",
                      count: sessions.length,
                    })
                  }
                >
                  <HugeiconsIcon
                    icon={Delete02Icon}
                    size={14}
                    strokeWidth={1.75}
                  />
                  Delete all sessions
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
      />

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-2 py-2">
        {actionError ? (
          <PanelNotice
            tone="error"
            message={actionError}
            onDismiss={() => setActionError(null)}
            className="mb-2"
          />
        ) : null}

        {!hostId ? (
          <PanelEmpty
            icon={
              <HugeiconsIcon
                icon={TerminalIcon}
                size={16}
                strokeWidth={1.75}
              />
            }
            title="No SSH host active"
            description="Open a terminal on an SSH host to view and manage its Zellij sessions."
          />
        ) : state.kind === "loading" || state.kind === "idle" ? (
          <PanelLoading label="Looking for sessions..." />
        ) : state.kind === "error" ? (
          <PanelEmpty
            icon={
              <HugeiconsIcon icon={Alert01Icon} size={16} strokeWidth={1.75} />
            }
            title="Could not list sessions"
            description={state.message}
            action={
              <Button
                variant="secondary"
                size="sm"
                className="h-8 rounded-md text-xs"
                onClick={refresh}
              >
                Retry
              </Button>
            }
          />
        ) : !state.data.available ? (
          <PanelEmpty
            icon={
              <HugeiconsIcon
                icon={TerminalIcon}
                size={16}
                strokeWidth={1.75}
              />
            }
            title="Zellij not installed"
            description={`Install zellij on ${name}, then refresh.`}
            action={
              <Button
                variant="secondary"
                size="sm"
                className="h-8 rounded-md text-xs"
                onClick={refresh}
              >
                Refresh
              </Button>
            }
          />
        ) : sessions.length === 0 ? (
          <PanelEmpty
            icon={
              <HugeiconsIcon
                icon={TerminalIcon}
                size={16}
                strokeWidth={1.75}
              />
            }
            title="No Zellij sessions"
            description={
              <>
                Start one on {name} with{" "}
                <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px] text-foreground">
                  zellij --session dev
                </code>
                .
              </>
            }
          />
        ) : (
          <>
            {runningSessions.length > 0 ? (
              <PanelSection
                storageKey="terax.zellij.group.running"
                label="Running"
                count={runningSessions.length}
              >
                {runningSessions.map(renderRow)}
              </PanelSection>
            ) : null}
            {exitedSessions.length > 0 ? (
              <PanelSection
                storageKey="terax.zellij.group.exited"
                label="Exited"
                count={exitedSessions.length}
              >
                {exitedSessions.map(renderRow)}
              </PanelSection>
            ) : null}
          </>
        )}
      </div>

      <ZellijConfirmDialog
        request={confirm}
        hostAlias={hostAlias}
        busy={busy !== null}
        onCancel={() => setConfirm(null)}
        onConfirm={() => void applyConfirm()}
      />
    </div>
  );
}

function SessionRow({
  session,
  busy,
  renaming,
  disabled,
  onAttach,
  onStartRename,
  onCancelRename,
  onRename,
  onStop,
  onDelete,
}: {
  session: { name: string; exited: boolean };
  busy: boolean;
  renaming: boolean;
  disabled: boolean;
  onAttach: () => void;
  onStartRename: () => void;
  onCancelRename: () => void;
  onRename: (next: string) => void;
  onStop: () => void;
  onDelete: () => void;
}) {
  if (renaming) {
    return (
      <div className="flex h-8 items-center gap-2 rounded-md bg-accent px-2">
        <span
          className={cn(
            "size-1.5 shrink-0 rounded-full",
            session.exited ? "bg-muted-foreground/40" : "bg-emerald-500",
          )}
        />
        <RenameInput
          initial={session.name}
          onCommit={onRename}
          onCancel={onCancelRename}
        />
      </div>
    );
  }

  return (
    <PanelRow
      density="default"
      disabled={disabled}
      titleAttr={`Attach to ${session.name}`}
      onClick={onAttach}
      leading={
        <span
          aria-hidden
          title={session.exited ? "Exited (attach to resurrect)" : "Running"}
          className={cn(
            "size-1.5 shrink-0 rounded-full",
            session.exited ? "bg-muted-foreground/40" : "bg-emerald-500",
          )}
        />
      }
      title={<span className="min-w-0 flex-1 truncate">{session.name}</span>}
      meta={
        busy ? (
          <Spinner className="size-3 text-muted-foreground" />
        ) : session.exited ? (
          <span
            title="Kept on disk but not running. Attach to resurrect."
            className="text-[11px] text-muted-foreground group-hover:hidden group-focus-within:hidden"
          >
            Exited
          </span>
        ) : null
      }
      actions={
        <>
          <PanelIconButton
            size="row"
            label={`Attach to ${session.name}`}
            stopPropagation
            onClick={onAttach}
          >
            <HugeiconsIcon icon={ArrowRight01Icon} size={13} strokeWidth={2} />
          </PanelIconButton>
          <PanelIconButton
            size="row"
            label={`Rename ${session.name}`}
            stopPropagation
            onClick={onStartRename}
          >
            <HugeiconsIcon
              icon={PencilEdit02Icon}
              size={13}
              strokeWidth={1.85}
            />
          </PanelIconButton>
          {!session.exited ? (
            <PanelIconButton
              size="row"
              label={`Stop ${session.name}`}
              stopPropagation
              onClick={onStop}
            >
              <HugeiconsIcon icon={StopIcon} size={13} strokeWidth={1.85} />
            </PanelIconButton>
          ) : null}
          <PanelIconButton
            size="row"
            label={`Delete ${session.name}`}
            danger
            stopPropagation
            onClick={onDelete}
          >
            <HugeiconsIcon icon={Delete02Icon} size={13} strokeWidth={1.85} />
          </PanelIconButton>
        </>
      }
    />
  );
}

/** Inline rename, committed on Enter and abandoned on Escape or blur. */
function RenameInput({
  initial,
  onCommit,
  onCancel,
}: {
  initial: string;
  onCommit: (value: string) => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      ref.current?.focus();
      ref.current?.select();
    });
    return () => cancelAnimationFrame(raf);
  }, []);

  const finish = (fn: () => void) => {
    if (done.current) return;
    done.current = true;
    fn();
  };

  return (
    <input
      ref={ref}
      defaultValue={initial}
      aria-label="Rename session"
      spellCheck={false}
      className="h-6 min-w-0 flex-1 rounded-md border border-border bg-background px-1.5 text-[13px] outline-none focus:border-ring"
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") {
          finish(() => onCommit(e.currentTarget.value.trim()));
        } else if (e.key === "Escape") {
          finish(onCancel);
        }
      }}
      onBlur={(e) => {
        if (!document.hasFocus()) return;
        const value = e.currentTarget.value.trim();
        finish(() => (value === initial || !value ? onCancel() : onCommit(value)));
      }}
    />
  );
}
