import { registerAcpTerminalBridge } from "@/modules/acp/terminalBridge";
import { useHostStore } from "@/modules/hosts/lib/hostStore";
import { leafIds } from "@/modules/terminal/lib/panes";
import { DEFAULT_SPACE_ID, type Tab } from "@/modules/tabs/lib/useTabs";
import { markAgentBridgeActivity } from "@/modules/terminal/lib/agentActivity";
import {
  leafBufferCursorLine,
  leafCommandStatus,
  focusLeafInput,
  leafCwd,
  leafHasForegroundProcess,
  leafSemanticMarkerPosition,
  ptyIdForLeaf,
  readLeafBuffer,
  readLeafTextRange,
  submitToLeaf,
  subscribeLeafEvents,
  subscribeLeafOutput,
  whenSessionReady,
  writeToSession,
} from "@/modules/terminal/lib/terminalSessionApi";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { type RefObject, useEffect, useRef } from "react";
import { resolveControlContext } from "./lib/context";
import { ControlRequestError } from "./lib/errors";
import { createReadinessQueue } from "./lib/readiness";
import {
  handleTerminalKey,
  handleTerminalList,
  handleTerminalOpen,
  handleTerminalRead,
  handleTerminalRun,
  handleTerminalWait,
  handleTerminalWrite,
  type OpenTerminalCallbackResult,
  type TerminalBridgeDeps,
  type TerminalOpenParams,
} from "./lib/terminalHandlers";
import { TerminalOffsetTracker } from "./lib/terminalRead";

type ControlError = {
  code: string;
  message: string;
};

type ControlRequest = {
  id: string;
  method: string;
  params: unknown;
  caller: {
    pane_id?: number;
  };
};

type FrontendResponse = {
  ok: boolean;
  result?: unknown;
  error?: ControlError;
};

type OpenRequest = {
  path: string;
  line?: number;
  focus: boolean;
};

export type OpenTerminalRequest = TerminalOpenParams & {
  spaceId: string;
};

export type OpenTerminalResult =
  | { tabId: number; leafId: number | null }
  | { error: ControlError };

type UseControlBridgeOptions = {
  ready: boolean;
  tabsRef: RefObject<Tab[]>;
  activeTabIdRef: RefObject<number>;
  activeSpaceIdRef: RefObject<string | null>;
  onOpen: (request: OpenRequest & { spaceId: string }) => number | null;
  onOpenTerminal?: (
    request: OpenTerminalRequest,
  ) => Promise<OpenTerminalResult> | OpenTerminalResult;
  onFocusTerminal?: (tabId: number, leafId: number) => void;
};

export function parseOpenRequest(params: unknown): OpenRequest {
  if (typeof params !== "object" || params === null) {
    throw new ControlRequestError(
      "invalid_params",
      "open parameters are required",
    );
  }
  const value = params as Record<string, unknown>;
  if (typeof value.path !== "string" || value.path.length === 0) {
    throw new ControlRequestError("invalid_params", "open path is required");
  }
  if (
    value.line !== undefined &&
    (!Number.isSafeInteger(value.line) || (value.line as number) < 1)
  ) {
    throw new ControlRequestError(
      "invalid_params",
      "line must be a positive integer",
    );
  }
  if (value.column !== undefined) {
    throw new ControlRequestError(
      "unsupported_parameter",
      "column targeting is not supported yet",
    );
  }
  if (value.focus !== undefined && typeof value.focus !== "boolean") {
    throw new ControlRequestError("invalid_params", "focus must be a boolean");
  }
  return {
    path: value.path,
    line: value.line as number | undefined,
    focus: (value.focus as boolean | undefined) ?? true,
  };
}

const setFrontendReady = createReadinessQueue((ready) =>
  invoke("control_frontend_ready", { ready }),
);

async function respond(
  requestId: string,
  response: FrontendResponse,
): Promise<void> {
  const delivered = await invoke<boolean>("control_respond", {
    requestId,
    response,
  });
  if (!delivered) {
    console.warn(`[terax] control response expired: ${requestId}`);
  }
}

function nextAnimationFrame(): Promise<void> {
  return new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}

function detectWindowsPlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  return /win/i.test(navigator.platform || navigator.userAgent || "");
}

export function useControlBridge({
  ready,
  tabsRef,
  activeTabIdRef,
  activeSpaceIdRef,
  onOpen,
  onOpenTerminal,
  onFocusTerminal,
}: UseControlBridgeOptions): void {
  const offsetTrackerRef = useRef<TerminalOffsetTracker | null>(null);
  if (!offsetTrackerRef.current) {
    offsetTrackerRef.current = new TerminalOffsetTracker();
  }

  useEffect(() => {
    if (!ready) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    const offsetTracker = offsetTrackerRef.current ?? new TerminalOffsetTracker();
    const isWindowsLocal = detectWindowsPlatform();

    const makeTerminalDeps = (spaceId: string): TerminalBridgeDeps => ({
      getTabs: () => tabsRef.current ?? [],
      getActiveTabId: () => activeTabIdRef.current ?? 0,
      resolveHostAlias: (hostId) =>
        useHostStore.getState().hosts.find((h) => h.id === hostId)?.alias ??
        null,
      leafCwd,
      readLeafBuffer,
      readLeafTextRange,
      leafSemanticMarkerPosition,
      leafBufferCursorLine,
      leafCommandStatus,
      leafHasForegroundProcess,
      ptyIdForLeaf,
      writeToSession,
      submitToLeaf,
      whenSessionReady,
      subscribeLeafEvents,
      subscribeLeafOutput,
      markAgentActivity: markAgentBridgeActivity,
      openTerminal: async (params): Promise<OpenTerminalCallbackResult> => {
        if (!onOpenTerminal) {
          return {
            error: {
              code: "unsupported_operation",
              message: "terminal_open is not wired in this window",
            },
          };
        }
        const opened = await onOpenTerminal({ ...params, spaceId });
        if ("error" in opened) return opened;
        await nextAnimationFrame();
        let terminalId = opened.leafId;
        if (terminalId === null) {
          const tab = (tabsRef.current ?? []).find(
            (candidate) =>
              candidate.kind === "terminal" && candidate.id === opened.tabId,
          );
          if (tab?.kind === "terminal") terminalId = tab.activeLeafId;
        }
        if (terminalId === null) {
          return {
            error: {
              code: "open_failed",
              message: "Terax could not locate the newly opened terminal pane",
            },
          };
        }
        return { terminalId };
      },
      isWindowsLocal,
      offsetTracker,
    });

    // In-process route for ACP `terminal/*`: same handlers, validation and privacy rules as external agents.
    const inProcessDeps = () =>
      makeTerminalDeps(activeSpaceIdRef.current ?? DEFAULT_SPACE_ID);
    registerAcpTerminalBridge({
      terminalOpen: (params) => handleTerminalOpen(inProcessDeps(), params),
      terminalRead: (params) => handleTerminalRead(inProcessDeps(), params),
      terminalWrite: async (params) =>
        handleTerminalWrite(inProcessDeps(), params),
      terminalKey: async (params) => {
        handleTerminalKey(inProcessDeps(), params);
        return {};
      },
      terminalRun: (params) => handleTerminalRun(inProcessDeps(), params, null),
      focusTerminal: (terminalId) => {
        const tab = (tabsRef.current ?? []).find(
          (candidate) =>
            candidate.kind === "terminal" &&
            leafIds(candidate.paneTree).includes(terminalId),
        );
        if (tab && onFocusTerminal) onFocusTerminal(tab.id, terminalId);
        else focusLeafInput(terminalId);
      },
    });

    const handleRequest = async (request: ControlRequest) => {
      try {
        const context = resolveControlContext(
          tabsRef.current ?? [],
          activeTabIdRef.current ?? 0,
          activeSpaceIdRef.current ?? DEFAULT_SPACE_ID,
          request.caller.pane_id,
        );
        if (request.method === "identify") {
          await respond(request.id, { ok: true, result: context });
          return;
        }
        if (request.method === "open") {
          const open = parseOpenRequest(request.params);
          let focused = false;
          if (open.focus) {
            const window = getCurrentWindow();
            try {
              await window.show();
              await window.setFocus();
              focused = true;
            } catch (error) {
              console.warn("[terax] could not focus control target:", error);
            }
          }
          const tabId = onOpen({ ...open, spaceId: context.space_id });
          if (tabId === null) {
            throw new ControlRequestError(
              "open_failed",
              "Terax could not create an editor tab",
            );
          }
          await nextAnimationFrame();
          await respond(request.id, {
            ok: true,
            result: {
              path: open.path,
              line: open.line ?? null,
              tab_id: tabId,
              space_id: context.space_id,
              focus_requested: open.focus,
              focused,
            },
          });
          return;
        }

        const terminalDeps = makeTerminalDeps(context.space_id);
        switch (request.method) {
          case "terminal_list": {
            const result = await handleTerminalList(terminalDeps);
            await respond(request.id, { ok: true, result });
            return;
          }
          case "terminal_read": {
            const result = await handleTerminalRead(
              terminalDeps,
              request.params,
            );
            await respond(request.id, { ok: true, result });
            return;
          }
          case "terminal_write": {
            const result = handleTerminalWrite(terminalDeps, request.params);
            await respond(request.id, { ok: true, result });
            return;
          }
          case "terminal_key": {
            const result = handleTerminalKey(terminalDeps, request.params);
            await respond(request.id, { ok: true, result });
            return;
          }
          case "terminal_run": {
            const result = await handleTerminalRun(
              terminalDeps,
              request.params,
              context.pane_id,
            );
            await respond(request.id, { ok: true, result });
            return;
          }
          case "terminal_wait": {
            const result = await handleTerminalWait(
              terminalDeps,
              request.params,
            );
            await respond(request.id, { ok: true, result });
            return;
          }
          case "terminal_open": {
            const result = await handleTerminalOpen(
              terminalDeps,
              request.params,
            );
            await respond(request.id, { ok: true, result });
            return;
          }
          default:
            throw new ControlRequestError(
              "unknown_method",
              `unsupported frontend method '${request.method}'`,
            );
        }
      } catch (error) {
        const responseError =
          error instanceof ControlRequestError
            ? { code: error.code, message: error.message }
            : { code: "frontend_error", message: String(error) };
        await respond(request.id, { ok: false, error: responseError }).catch(
          (responseError) => {
            console.error("[terax] control response failed:", responseError);
          },
        );
      }
    };

    void listen<ControlRequest>("terax:control-request", (event) => {
      void handleRequest(event.payload);
    })
      .then((stop) => {
        if (disposed) {
          stop();
          return;
        }
        unlisten = stop;
        return setFrontendReady(true);
      })
      .catch((error) => {
        console.error("[terax] control bridge setup failed:", error);
      });

    return () => {
      disposed = true;
      registerAcpTerminalBridge(null);
      unlisten?.();
      void setFrontendReady(false).catch((error) => {
        console.error("[terax] control bridge cleanup failed:", error);
      });
    };
  }, [
    ready,
    tabsRef,
    activeTabIdRef,
    activeSpaceIdRef,
    onOpen,
    onOpenTerminal,
    onFocusTerminal,
  ]);
}
