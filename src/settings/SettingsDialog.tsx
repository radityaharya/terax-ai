import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { useSettingsDialog } from "@/modules/settings/settingsDialogStore";
import { SETTINGS_SCOPE } from "./components/scope";
import { SettingsShell } from "./SettingsShell";
import { SettingsCloseContext } from "./shellContext";

export function SettingsDialog() {
  const open = useSettingsDialog((s) => s.open);
  const tab = useSettingsDialog((s) => s.tab);
  const setTab = useSettingsDialog((s) => s.setTab);
  const close = useSettingsDialog((s) => s.close);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      <DialogContent
        showCloseButton={false}
        className={`h-[85vh] max-h-[calc(100vh-2rem)] w-300 max-w-[90vw] gap-0 overflow-hidden rounded-xl border border-border bg-background p-0 shadow-2xl sm:max-w-[90vw] ${SETTINGS_SCOPE}`}
      >
        <DialogTitle className="sr-only">Settings</DialogTitle>
        <DialogDescription className="sr-only">
          Application settings
        </DialogDescription>
        <SettingsCloseContext.Provider value={close}>
          <SettingsShell active={tab} onSelect={setTab} onClose={close} />
        </SettingsCloseContext.Provider>
      </DialogContent>
    </Dialog>
  );
}
