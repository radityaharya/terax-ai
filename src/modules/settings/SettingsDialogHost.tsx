import { lazy, Suspense, useState } from "react";
import { useSettingsDialog } from "./settingsDialogStore";

const SettingsDialog = lazy(() =>
  import("@/settings/SettingsDialog").then((m) => ({
    default: m.SettingsDialog,
  })),
);

/** Loads the settings dialog on first open, so it stays out of startup. */
export function SettingsDialogHost() {
  const open = useSettingsDialog((s) => s.open);
  const [loaded, setLoaded] = useState(open);
  if (open && !loaded) setLoaded(true);
  if (!loaded) return null;
  return (
    <Suspense fallback={null}>
      <SettingsDialog />
    </Suspense>
  );
}
