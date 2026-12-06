import { createContext, useContext } from "react";

/** Closes whichever surface hosts Settings (dialog or standalone window). */
export const SettingsCloseContext = createContext<() => void>(() => {});

export function useCloseSettings(): () => void {
  return useContext(SettingsCloseContext);
}
