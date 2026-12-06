import { create } from "zustand";
import type { SettingsTab } from "./openSettingsWindow";

type SettingsDialogState = {
  open: boolean;
  tab: SettingsTab;
  openSettings: (tab?: SettingsTab) => void;
  setTab: (tab: SettingsTab) => void;
  close: () => void;
};

export const useSettingsDialog = create<SettingsDialogState>((set) => ({
  open: false,
  tab: "general",
  openSettings: (tab) =>
    set((s) => ({ open: true, tab: tab ?? (s.open ? s.tab : "general") })),
  setTab: (tab) => set({ tab }),
  close: () => set({ open: false }),
}));
