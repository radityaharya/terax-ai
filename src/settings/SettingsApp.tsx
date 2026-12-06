import type { SettingsTab } from "@/modules/settings/openSettingsWindow";
import { usePreferencesStore } from "@/modules/settings/preferences";
import { WindowActivityBridge } from "@/modules/theme";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { useCallback, useEffect, useState } from "react";
import { normalizeTab } from "./nav";
import { SettingsShell } from "./SettingsShell";
import { SettingsCloseContext } from "./shellContext";

function readInitialTab(): SettingsTab {
  if (typeof window === "undefined") return "general";
  const url = new URL(window.location.href);
  return normalizeTab(url.searchParams.get("tab")) ?? "general";
}

const closeWindow = () => {
  void getCurrentWebviewWindow().close();
};

/** Standalone settings window (settings.html); the in-app dialog is the primary surface. */
export function SettingsApp() {
  const [active, setActive] = useState<SettingsTab>(readInitialTab);
  const init = usePreferencesStore((s) => s.init);

  useEffect(() => {
    void init();
  }, [init]);

  useEffect(() => {
    const unlistenPromise = getCurrentWebviewWindow().listen<string>(
      "terax:settings-tab",
      (e) => {
        const next = normalizeTab(e.payload);
        if (next) setActive(next);
      },
    );
    return () => {
      void unlistenPromise.then((un) => un());
    };
  }, []);

  const onKeyDown = useCallback((e: KeyboardEvent) => {
    if (e.key === "Escape" && !e.defaultPrevented) closeWindow();
  }, []);

  useEffect(() => {
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onKeyDown]);

  return (
    <SettingsCloseContext.Provider value={closeWindow}>
      <WindowActivityBridge />
      <SettingsShell
        variant="window"
        active={active}
        onSelect={setActive}
        onClose={closeWindow}
      />
    </SettingsCloseContext.Provider>
  );
}
