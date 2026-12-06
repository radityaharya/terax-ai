import { useHostStore } from "@/modules/hosts";
import { usePreferencesStore } from "@/modules/settings/preferences";
import type { TerminalSearchController } from "@/modules/terminal/search/TerminalSearchController";
import type { WorkspaceEnv } from "@/modules/workspace";
import type { DockerExecTarget, ZellijAttachTarget } from "./lib/pty-bridge";
import { useTheme } from "@/modules/theme";
import {
  forwardRef,
  lazy,
  memo,
  Suspense,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import {
  Alert02Icon,
  IncognitoIcon,
  ServerStack03Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import type { TerminalBackendKind } from "./backend/contracts";
import { resolvedTerminalBackend } from "./backend/selection";
import {
  useGhosttyTerminalSession,
  ghosttyBlockGeometry,
} from "./ghostty/useGhosttyTerminalSession";
import { ghosttyBlocks } from "./ghostty/ghosttyBlockSessions";
import { useAgentActivityStore } from "./lib/agentActivity";

export type TerminalPaneHandle = {
  write: (data: string) => void;
  focus: () => void;
  getBuffer: (maxLines?: number) => string | null;
  getSelection: () => string | null;
};

export type TerminalPaneProps = {
  /** Stable identifier for this leaf (passed back through callbacks). */
  leafId: number;
  /** Tab containing this pane is on screen. */
  visible: boolean;
  /** This leaf is the active pane within its tab and receives auto-focus. */
  focused?: boolean;
  initialCwd?: string;
  /** Owning tab's env — spawns the shell on this host. */
  env?: WorkspaceEnv;
  /** `docker exec -it` target (overrides the shell spawn). */
  dockerExec?: DockerExecTarget;
  /** Remote zellij session to reattach (overrides the shell spawn). */
  zellijAttach?: ZellijAttachTarget;
  /** Enable command-block decorations (OSC 133) for this terminal. */
  blocks?: boolean;
  /** Terminal is in Privacy mode (hidden from AI tools). */
  isPrivate?: boolean;
  onSearchReady?: (leafId: number, addon: TerminalSearchController) => void;
  onExit?: (leafId: number, code: number) => void;
  onCwd?: (leafId: number, cwd: string) => void;
};

const TerminalAccessibleOutput = lazy(
  () => import("./ghostty/TerminalAccessibleOutput"),
);
const GhosttyBlockOverlay = lazy(() => import("./ghostty/GhosttyBlockOverlay"));

const GhosttyTerminalPane = memo(
  forwardRef<
    TerminalPaneHandle,
    TerminalPaneProps & {
      backend: Extract<TerminalBackendKind, `ghostty-${string}`>;
    }
  >(function GhosttyTerminalPane(
    {
      leafId,
      visible,
      focused = true,
      initialCwd,
      env,
      dockerExec,
      zellijAttach,
      blocks = false,
      isPrivate = false,
      onSearchReady,
      onExit,
      onCwd,
      backend,
    },
    ref,
  ) {
    const screenReader = usePreferencesStore(
      (state) => state.terminalScreenReader,
    );
    const containerRef = useRef<HTMLDivElement>(null);
    const down = useRef<{ x: number; y: number } | null>(null);
    const { resolvedMode, activeTheme } = useTheme();
    const session = useGhosttyTerminalSession({
      leafId,
      backend,
      container: containerRef,
      visible,
      focused,
      initialCwd,
      env,
      dockerExec,
      zellijAttach,
      blocks,
      onSearchReady: (search) => onSearchReady?.(leafId, search),
      onExit: (code) => onExit?.(leafId, code),
      onCwd: (cwd) => onCwd?.(leafId, cwd),
    });

    useEffect(() => {
      void resolvedMode;
      void activeTheme;
      const id = requestAnimationFrame(() => session.applyTheme());
      return () => cancelAnimationFrame(id);
    }, [resolvedMode, activeTheme, session]);

    useImperativeHandle(
      ref,
      () => ({
        write: session.write,
        focus: session.focus,
        getBuffer: session.getBuffer,
        getSelection: session.getSelection,
      }),
      [session],
    );

    return (
      <div
        className="zoom-exempt relative h-full w-full overflow-hidden"
        style={{
          visibility: visible ? "visible" : "hidden",
          pointerEvents: visible ? "auto" : "none",
        }}
        onPointerDownCapture={
          blocks
            ? (event) => {
                down.current =
                  event.button === 0 &&
                  event.detail === 1 &&
                  !event.shiftKey &&
                  !event.altKey &&
                  !event.metaKey &&
                  !event.ctrlKey &&
                  containerRef.current?.contains(event.target as Node)
                    ? { x: event.clientX, y: event.clientY }
                    : null;
              }
            : undefined
        }
        onPointerUp={
          blocks
            ? (event) => {
                const origin = down.current;
                down.current = null;
                const state = ghosttyBlocks(leafId);
                const geometry = ghosttyBlockGeometry(leafId);
                if (
                  origin &&
                  geometry &&
                  geometry.height > 0 &&
                  Math.hypot(
                    event.clientX - origin.x,
                    event.clientY - origin.y,
                  ) <= 4 &&
                  !state?.model?.trackedSelection?.()
                ) {
                  const row = Math.floor(
                    (event.clientY - geometry.top) / geometry.height,
                  );
                  if (state?.model && row >= 0 && row < state.model.rows)
                    state.controller?.selectAtLine(
                      state.model.bufferLineAtViewportRow(row),
                    );
                }
                if (state?.getMode() === "prompt") state.focus?.();
              }
            : undefined
        }
        data-terminal-backend={backend}
      >
        <div ref={containerRef} className="absolute inset-0" />
        {screenReader && session.model && (
          <Suspense fallback={null}>
            <TerminalAccessibleOutput
              model={session.model}
              visible={visible}
              focused={focused}
              onExit={session.focus}
            />
          </Suspense>
        )}
        {blocks && (
          <Suspense fallback={null}>
            <GhosttyBlockOverlay leafId={leafId} />
          </Suspense>
        )}
        <TerminalStatusBadges leafId={leafId} isPrivate={isPrivate} />
        {!session.error && session.connecting && (
          <ConnectingOverlay env={env} onRetry={session.retry} />
        )}
        {!session.error &&
          !session.connecting &&
          session.shellExited &&
          (env?.kind === "ssh" || dockerExec || zellijAttach) && (
            <DisconnectedOverlay
              env={env}
              dockerExec={dockerExec}
              zellijAttach={zellijAttach}
              onReconnect={session.retry}
            />
          )}
        {session.error && (
          <div
            role="alert"
            className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-background p-6 text-center"
          >
            <div className="flex size-8 items-center justify-center rounded-lg border border-border bg-muted/60 text-destructive">
              <HugeiconsIcon
                icon={Alert02Icon}
                size={16}
                strokeWidth={1.75}
              />
            </div>
            <div className="space-y-1">
              <p className="text-[14px] font-medium text-foreground">
                {session.error.kind === "renderer"
                  ? "Unable to display terminal"
                  : "Unable to start terminal"}
              </p>
              <p className="max-w-md break-words text-[12px] leading-relaxed text-muted-foreground">
                {session.error.message}
              </p>
              {session.error.kind === "renderer" && (
                <p className="text-[12px] text-muted-foreground">
                  Your terminal session is preserved. Retry to restore its
                  display.
                </p>
              )}
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 rounded-md border-border px-3 text-[12px]"
              onClick={session.retry}
            >
              {session.error.kind === "renderer" ? "Retry display" : "Retry"}
            </Button>
          </div>
        )}
      </div>
    );
  }),
);

function TerminalStatusBadges({
  leafId,
  isPrivate,
}: {
  leafId: number;
  isPrivate: boolean;
}) {
  const label = useAgentActivityStore(
    (state) => state.bridgeActivity[leafId] ?? null,
  );
  if (!label && !isPrivate) return null;
  return (
    <div className="pointer-events-none absolute top-2 right-3 z-20 flex items-center gap-1.5">
      {isPrivate && (
        <div
          role="status"
          className="flex items-center gap-1 rounded-md border border-border bg-popover/95 px-2 py-0.5 text-[11px] font-medium text-muted-foreground shadow-sm"
        >
          <HugeiconsIcon
            icon={IncognitoIcon}
            size={12}
            strokeWidth={1.75}
            className="shrink-0"
          />
          <span>Private</span>
        </div>
      )}
      {label && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center gap-1.5 rounded-md border border-border bg-popover/95 px-2 py-0.5 text-[11px] font-medium text-muted-foreground shadow-sm"
        >
          <span
            className="size-1.5 rounded-full bg-foreground/75"
            aria-hidden="true"
          />
          <span>{label}</span>
        </div>
      )}
    </div>
  );
}

/** Non-blocking "connecting" indicator for the window between a terminal
 *  tab opening and its shell/PTY actually spawning (an SSH handshake here
 *  can legitimately take seconds, or hang on a dead host). Delayed by
 *  SHOW_DELAY_MS so local/fast SSH connects never flash it; escalates to
 *  a Retry affordance after STALL_MS so a genuine hang isn't silent. */
const CONNECTING_SHOW_DELAY_MS = 400;
const CONNECTING_STALL_MS = 12_000;

function ConnectingOverlay({
  env,
  onRetry,
}: {
  env: WorkspaceEnv | undefined;
  onRetry: () => void;
}) {
  const [visible, setVisible] = useState(false);
  const [stalled, setStalled] = useState(false);
  const hostAlias = useHostStore((state) =>
    env?.kind === "ssh"
      ? (state.hosts.find((h) => h.id === env.hostId)?.alias ?? env.hostId)
      : null,
  );

  useEffect(() => {
    setVisible(false);
    setStalled(false);
    const showTimer = window.setTimeout(
      () => setVisible(true),
      CONNECTING_SHOW_DELAY_MS,
    );
    const stallTimer = window.setTimeout(
      () => setStalled(true),
      CONNECTING_STALL_MS,
    );
    return () => {
      window.clearTimeout(showTimer);
      window.clearTimeout(stallTimer);
    };
    // This component only exists while session.connecting is true (see the
    // conditional render at the call site), so each connecting window is a
    // fresh mount — timers correctly re-arm without extra deps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!visible) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2.5 bg-background/95 p-6 text-center"
    >
      <div className="flex items-center gap-2 text-[13px] text-muted-foreground">
        <Spinner className="size-3.5 text-muted-foreground" />
        <span>
          {hostAlias ? `Connecting to ${hostAlias}...` : "Starting terminal..."}
        </span>
      </div>
      {stalled && (
        <>
          <p className="max-w-sm text-[12px] leading-relaxed text-muted-foreground">
            {hostAlias
              ? "This is taking longer than expected. The host may be unreachable or waiting on authentication."
              : "This is taking longer than expected."}
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="mt-1 h-8 rounded-md border-border px-3 text-[12px]"
            onClick={onRetry}
          >
            Retry
          </Button>
        </>
      )}
    </div>
  );
}

/** Shown when a remote session (SSH / docker exec / zellij attach) drops.
 *  The tab is kept — unlike a local shell exit, which closes the pane — so
 *  the user can reconnect without losing their workspace. */
function DisconnectedOverlay({
  env,
  dockerExec,
  zellijAttach,
  onReconnect,
}: {
  env: WorkspaceEnv | undefined;
  dockerExec?: DockerExecTarget;
  zellijAttach?: ZellijAttachTarget;
  onReconnect: () => void;
}) {
  const hostAlias = useHostStore((state) =>
    env?.kind === "ssh"
      ? (state.hosts.find((h) => h.id === env.hostId)?.alias ?? env.hostId)
      : null,
  );
  const target = dockerExec
    ? dockerExec.container.slice(0, 12)
    : zellijAttach
      ? `zellij ${zellijAttach.session}`
      : hostAlias
        ? hostAlias
        : null;
  return (
    <div
      role="alert"
      className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-background/95 p-6 text-center"
    >
      <div className="flex size-8 items-center justify-center rounded-lg border border-border bg-muted/60 text-muted-foreground">
        <HugeiconsIcon
          icon={ServerStack03Icon}
          size={16}
          strokeWidth={1.75}
        />
      </div>
      <div className="space-y-1">
        <p className="text-[14px] font-medium text-foreground">
          Connection lost
        </p>
        <p className="max-w-md break-words text-[12px] leading-relaxed text-muted-foreground">
          {target
            ? `The session on ${target} ended.`
            : "The remote session ended."}{" "}
          Your tab is still open. Reconnect to{" "}
          {zellijAttach ? "reattach" : "start a new session"}.
        </p>
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-8 rounded-md border-border px-3 text-[12px]"
        onClick={onReconnect}
      >
        Reconnect
      </Button>
    </div>
  );
}

export const TerminalPane = memo(
  forwardRef<TerminalPaneHandle, TerminalPaneProps>(
    function TerminalPane(props, ref) {
      const [backend] = useState(() =>
        usePreferencesStore.getState().terminalRenderer === "webgl"
          ? ("ghostty-webgl" as const)
          : resolvedTerminalBackend(),
      );
      return <GhosttyTerminalPane ref={ref} {...props} backend={backend} />;
    },
  ),
);
