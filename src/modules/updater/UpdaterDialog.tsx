import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";
import {
  Copy01Icon,
  Download01Icon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useState } from "react";
import { useUpdater } from "./useUpdater";

type DistroKey = "arch" | "debian" | "fedora";

function distroCommand(key: DistroKey, version: string): string {
  switch (key) {
    case "arch":
      return "yay -S terax-bin";
    case "debian":
      return `sudo apt install ./Terax_${version}_amd64.deb`;
    case "fedora":
      return `sudo dnf install ./Terax-${version}-1.x86_64.rpm`;
  }
}

const DISTROS: { key: DistroKey; label: string }[] = [
  { key: "arch", label: "Arch" },
  { key: "debian", label: "Debian / Ubuntu" },
  { key: "fedora", label: "Fedora / RHEL" },
];

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function UpdaterDialog() {
  const { status, install, dismiss } = useUpdater();
  const [copied, setCopied] = useState(false);
  const [distro, setDistro] = useState<DistroKey>("arch");
  const manualVersion =
    status.kind === "manual-available" ? status.info.version : "";
  const activeCommand = distroCommand(distro, manualVersion);

  const open =
    status.kind === "available" ||
    status.kind === "manual-available" ||
    status.kind === "downloading" ||
    status.kind === "ready";

  if (!open) return null;

  const update = status.kind === "available" ? status.update : null;
  const manual = status.kind === "manual-available" ? status.info : null;
  const downloading = status.kind === "downloading";
  const ready = status.kind === "ready";

  const copyCommand = async () => {
    if (!navigator?.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(activeCommand);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore
    }
  };
  const progress =
    downloading && status.contentLength
      ? Math.min(100, (status.downloaded / status.contentLength) * 100)
      : null;

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (
          !o &&
          (status.kind === "available" || status.kind === "manual-available")
        )
          dismiss();
      }}
    >
      <DialogContent className="gap-4 rounded-xl border border-border bg-popover p-5 shadow-lg ring-0 sm:max-w-[440px]">
        <DialogHeader className="gap-1.5 pr-8">
          <DialogTitle className="flex items-center gap-2 text-[15px] font-semibold leading-snug tracking-tight text-foreground">
            <HugeiconsIcon
              icon={Download01Icon}
              size={16}
              strokeWidth={1.75}
              className="text-muted-foreground"
            />
            {ready
              ? "Update ready"
              : downloading
                ? "Downloading update..."
                : manual
                  ? `Terax v${manual.version} is available`
                  : `Terax v${update?.version} is available`}
          </DialogTitle>
          <DialogDescription className="text-[13px] leading-relaxed text-muted-foreground">
            {ready
              ? "Restart Terax to finish installing."
              : downloading
                ? progress !== null
                  ? `${progress.toFixed(0)}% · ${formatBytes(status.downloaded)}`
                  : formatBytes(status.downloaded)
                : manual
                  ? `You're on v${manual.currentVersion}. Pick your distro and run the command, or download the package from GitHub.`
                  : update?.body || "A new version is ready to install."}
          </DialogDescription>
        </DialogHeader>

        {downloading && progress !== null && (
          <Progress value={progress} className="h-1.5" />
        )}
        {downloading && progress === null && (
          <Progress value={undefined} className="h-1.5 animate-pulse" />
        )}

        {manual && (
          <div className="flex flex-col gap-2.5">
            <div className="flex gap-0.5 rounded-lg border border-border bg-muted/40 p-0.5">
              {DISTROS.map((d) => (
                <button
                  key={d.key}
                  type="button"
                  onClick={() => setDistro(d.key)}
                  className={cn(
                    "h-7 flex-1 rounded-md px-2 text-[12px] font-medium transition-colors",
                    distro === d.key
                      ? "bg-background text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {d.label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 font-mono text-[12px]">
              <span className="min-w-0 flex-1 truncate select-all text-foreground">
                $ {activeCommand}
              </span>
              <Button
                variant="ghost"
                size="icon"
                className="size-7 shrink-0 rounded-md text-muted-foreground hover:bg-accent/60 hover:text-foreground"
                aria-label="Copy install command"
                title={copied ? "Copied" : "Copy command"}
                onClick={() => void copyCommand()}
              >
                <HugeiconsIcon
                  icon={copied ? Tick02Icon : Copy01Icon}
                  size={14}
                  strokeWidth={1.75}
                />
              </Button>
            </div>
          </div>
        )}

        {(status.kind === "available" || manual) && (
          <DialogFooter className="gap-2 border-t border-border pt-3.5 sm:justify-end">
            {status.kind === "available" && (
              <>
                <Button
                  variant="ghost"
                  className="h-8 rounded-md px-3 text-[13px]"
                  onClick={dismiss}
                >
                  Later
                </Button>
                <Button
                  className="h-8 rounded-md px-3.5 text-[13px]"
                  onClick={() => void install()}
                >
                  Install and restart
                </Button>
              </>
            )}
            {manual && (
              <>
                <Button
                  variant="ghost"
                  className="h-8 rounded-md px-3 text-[13px]"
                  onClick={dismiss}
                >
                  Later
                </Button>
                <Button
                  className="h-8 rounded-md px-3.5 text-[13px]"
                  onClick={() => void openUrl(manual.releaseUrl)}
                >
                  Download package
                </Button>
              </>
            )}
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
