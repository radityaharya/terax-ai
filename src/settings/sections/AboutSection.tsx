import { Button } from "@/components/ui/button";
import { useUpdater } from "@/modules/updater";
import { GithubIcon, Globe02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { getName, getVersion } from "@tauri-apps/api/app";
import { openUrl } from "@tauri-apps/plugin-opener";
import { arch, platform } from "@tauri-apps/plugin-os";
import { useEffect, useState } from "react";
import { SectionHeader } from "../components/SectionHeader";
import { SettingRow, SettingsGroup } from "../components/SettingRow";

const REPO_URL = "https://github.com/crynta/terax-ai";
const WEBSITE = "https://terax.app";

const PLATFORM_LABEL: Record<string, string> = {
  macos: "macOS",
  windows: "Windows",
  linux: "Linux",
  ios: "iOS",
  android: "Android",
  freebsd: "FreeBSD",
};

export function AboutSection() {
  const [version, setVersion] = useState("");
  const [name, setName] = useState("Terax");
  const [build, setBuild] = useState("");
  const { status, check, install } = useUpdater({ autoCheck: false });
  const checking = status.kind === "checking";
  const downloading = status.kind === "downloading";
  const available = status.kind === "available";
  const manualAvailable = status.kind === "manual-available";
  const ready = status.kind === "ready";
  const checkLabel =
    status.kind === "uptodate"
      ? "You're up to date"
      : status.kind === "error"
        ? "Check failed — retry"
        : checking
          ? "Checking…"
          : downloading
            ? "Downloading…"
            : ready
              ? "Restart to install"
              : available
                ? `Install v${status.update.version}`
                : manualAvailable
                  ? `Update to v${status.info.version}`
                  : "Check for updates";
  const onUpdateClick = () => {
    if (available) void install();
    else void check({ manual: true });
  };

  useEffect(() => {
    void getVersion().then(setVersion);
    void getName().then(setName);
    try {
      const p = platform();
      const a = arch();
      const platformLabel = PLATFORM_LABEL[p] ?? p;
      setBuild(`${platformLabel} · ${a}`);
    } catch {
      setBuild("");
    }
  }, []);

  return (
    <div className="flex flex-col gap-6">
      <SectionHeader title="About" />

      <SettingsGroup>
        <div className="flex items-center gap-4 px-4 py-4">
          <img src="/logo.png" alt="" className="size-12" draggable={false} />
          <div className="flex min-w-0 flex-col">
            <span className="text-[15px] font-semibold tracking-tight">
              {name}
            </span>
            <span className="text-[12px] text-muted-foreground">
              Open-source AI-native terminal emulator
            </span>
            <span className="mt-1 font-mono text-[12px] text-muted-foreground">
              v{version || "—"}
            </span>
          </div>
        </div>
        <SettingRow title="Build">
          <span className="font-mono text-[12px] text-muted-foreground">
            {build ? `${build} · v${version}` : `v${version}`}
          </span>
        </SettingRow>
        <SettingRow title="Bundle ID">
          <span className="font-mono text-[12px] text-muted-foreground">
            app.crynta.terax
          </span>
        </SettingRow>
        <SettingRow title="License">
          <span className="text-[12px] text-muted-foreground">Apache 2.0</span>
        </SettingRow>
        <SettingRow title="Source code">
          <button
            type="button"
            onClick={() => void openUrl(REPO_URL)}
            className="inline-flex items-center gap-1.5 rounded-md text-[12px] underline-offset-2 hover:text-foreground hover:underline"
          >
            <HugeiconsIcon icon={GithubIcon} size={12} strokeWidth={1.75} />
            crynta/terax-ai
          </button>
        </SettingRow>
        <SettingRow title="Website">
          <button
            type="button"
            onClick={() => void openUrl(WEBSITE)}
            className="inline-flex items-center gap-1.5 rounded-md text-[12px] underline-offset-2 hover:text-foreground hover:underline"
          >
            <HugeiconsIcon icon={Globe02Icon} size={12} strokeWidth={1.75} />
            terax.app
          </button>
        </SettingRow>
      </SettingsGroup>

      <SettingsGroup title="Updates">
        <SettingRow
          title="Check for updates"
          description={
            downloading && status.contentLength
              ? `Downloading… ${Math.min(
                  100,
                  Math.round((status.downloaded / status.contentLength) * 100),
                )}%`
              : undefined
          }
        >
          <Button
            size="sm"
            className="h-8 text-[12px]"
            onClick={onUpdateClick}
            disabled={checking || downloading || ready}
          >
            {checkLabel}
          </Button>
        </SettingRow>
        <SettingRow title="Project" description="Source, releases and issues.">
          <Button
            variant="outline"
            size="sm"
            onClick={() => void openUrl(REPO_URL)}
            className="h-8 gap-1.5 text-[12px]"
          >
            <HugeiconsIcon icon={GithubIcon} size={12} strokeWidth={1.75} />
            View on GitHub
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="h-8 text-[12px]"
            onClick={() => void openUrl(`${REPO_URL}/issues/new`)}
          >
            Report an issue
          </Button>
        </SettingRow>
      </SettingsGroup>
      {status.kind === "error" && (
        <p className="font-mono text-[11px] break-all text-destructive/80">
          {status.message}
        </p>
      )}
    </div>
  );
}
