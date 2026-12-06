import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useSettingsDialog } from "./settingsDialogStore";

export type SettingsTab =
  | "general"
  | "editor"
  | "themes"
  | "shortcuts"
  | "models"
  | "agents"
  | "iroh"
  | "about";

function hostsSettingsDialog(): boolean {
  try {
    // Only the main window mounts <SettingsDialogHost/>. Outside Tauri there
    // is no window label; the in-app dialog is the only option there.
    return getCurrentWindow().label === "main";
  } catch {
    return true;
  }
}

export async function openSettingsWindow(tab?: SettingsTab): Promise<void> {
  if (hostsSettingsDialog()) {
    useSettingsDialog.getState().openSettings(tab);
    return;
  }
  await invoke("open_settings_window", { tab: tab ?? null });
}
