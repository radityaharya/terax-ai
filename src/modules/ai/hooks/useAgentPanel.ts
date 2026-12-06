import { useCallback, useEffect, useRef } from "react";
import type { PanelImperativeHandle } from "react-resizable-panels";
import { AGENT_PANEL_OPEN_KEY, useChatStore } from "../store/chatStore";

const AGENT_DEFAULT_WIDTH = 380;
export const AGENT_MIN_WIDTH = 300;
export const AGENT_MAX_SIZE = "45%";
const AGENT_WIDTH_STORAGE_KEY = "terax.agent.width";

function readAgentWidth(): number {
  try {
    const stored = window.localStorage.getItem(AGENT_WIDTH_STORAGE_KEY);
    const parsed = stored ? Number.parseInt(stored, 10) : Number.NaN;
    return Number.isFinite(parsed)
      ? Math.max(AGENT_MIN_WIDTH, parsed)
      : AGENT_DEFAULT_WIDTH;
  } catch {
    return AGENT_DEFAULT_WIDTH;
  }
}

/** Keeps the docked agent panel and `chatStore.panelOpen` in sync: the store is
 *  the source of truth for open/closed, the panel's width persists separately
 *  and is restored on every reopen. */
export function useAgentPanel() {
  const panelRef = useRef<PanelImperativeHandle | null>(null);
  const widthRef = useRef(readAgentWidth());
  const initialOpenRef = useRef(useChatStore.getState().panelOpen);
  const widthTimerRef = useRef(0);
  const panelOpen = useChatStore((s) => s.panelOpen);

  useEffect(() => {
    const panel = panelRef.current;
    if (panel) {
      const collapsed = panel.getSize().asPercentage <= 0;
      if (panelOpen && collapsed) panel.resize(`${widthRef.current}px`);
      else if (!panelOpen && !collapsed) panel.collapse();
    }
    try {
      window.localStorage.setItem(AGENT_PANEL_OPEN_KEY, panelOpen ? "1" : "0");
    } catch {
      // storage may fail in private mode
    }
  }, [panelOpen]);

  const onResize = useCallback((inPixels: number) => {
    const { panelOpen: open, openPanel, closePanel } = useChatStore.getState();
    const nowOpen = inPixels > 0;
    if (nowOpen !== open) (nowOpen ? openPanel : closePanel)();
  }, []);

  const persistWidth = useCallback((width: number, isUserInteraction: boolean) => {
    if (!isUserInteraction || width <= 0) return;
    widthRef.current = Math.round(width);
    if (widthTimerRef.current) window.clearTimeout(widthTimerRef.current);
    widthTimerRef.current = window.setTimeout(() => {
      widthTimerRef.current = 0;
      try {
        window.localStorage.setItem(
          AGENT_WIDTH_STORAGE_KEY,
          String(widthRef.current),
        );
      } catch {
        // ignore
      }
    }, 200);
  }, []);

  useEffect(
    () => () => {
      if (widthTimerRef.current) window.clearTimeout(widthTimerRef.current);
    },
    [],
  );

  return {
    panelRef,
    widthRef,
    initialOpen: initialOpenRef.current,
    panelOpen,
    onResize,
    persistWidth,
  };
}
