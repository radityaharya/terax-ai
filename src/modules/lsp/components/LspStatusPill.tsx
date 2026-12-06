import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { setLspActivation } from "@/modules/settings/store";
import {
  Cancel01Icon,
  Copy01Icon,
  Loading03Icon,
  RefreshIcon,
  SourceCodeIcon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useState } from "react";
import { redetectBinary } from "../lib/detect";
import type { LspPreset } from "../lib/presets";
import { restartPresetSessions } from "../lib/sessionManager";
import { useLspHint } from "../lib/useLspHint";

type Props = {
  filePath: string | null;
};

const PILL_CLASS =
  "terax-pill-in ml-1.5 flex h-6 shrink-0 cursor-pointer [&_button]:cursor-pointer items-center gap-1.5 rounded-md border border-border bg-muted/40 px-2 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground";

const POPOVER_CLASS =
  "gap-2.5 rounded-lg border border-border bg-popover p-3.5 text-[12px] shadow-lg ring-0 [&_button]:cursor-pointer";

export function LspStatusPill({ filePath }: Props) {
  const hint = useLspHint(filePath);
  if (!hint) return null;

  if (hint.kind === "enable") {
    return (
      <span key={`enable-${hint.preset.id}`} className={PILL_CLASS}>
        <button
          type="button"
          className="flex items-center gap-1"
          onClick={() => void setLspActivation(hint.preset.id, "enabled")}
          title={`Start ${hint.preset.command} for this workspace`}
        >
          <HugeiconsIcon icon={SourceCodeIcon} size={12} strokeWidth={1.75} />
          <span>Enable {hint.preset.name} LSP</span>
        </button>
        <DismissButton preset={hint.preset} />
      </span>
    );
  }

  if (hint.kind === "install") {
    return (
      <InstallPill key={`install-${hint.preset.id}`} preset={hint.preset} />
    );
  }

  if (hint.kind === "error") {
    return (
      <ErrorPill
        key={`error-${hint.preset.id}`}
        preset={hint.preset}
        reason={hint.reason}
      />
    );
  }

  return (
    <ActivePill
      key={`active-${hint.preset.id}`}
      preset={hint.preset}
      starting={hint.status === "starting"}
    />
  );
}

function ErrorPill({ preset, reason }: { preset: LspPreset; reason: string }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={PILL_CLASS}
          title="Language server stopped"
        >
          <span className="size-1.5 rounded-full bg-destructive" />
          <span>{preset.name} LSP</span>
        </button>
      </PopoverTrigger>
      <PopoverContent side="top" align="start" className={`${POPOVER_CLASS} w-72`}>
        <div className="space-y-1">
          <div className="text-[13px] font-semibold text-foreground">
            {preset.name} language server stopped
          </div>
          <p className="leading-relaxed text-muted-foreground">{reason}</p>
        </div>
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 gap-1 rounded-md border-border px-2.5 text-[12px]"
            onClick={() => void restartPresetSessions(preset.id)}
          >
            <HugeiconsIcon icon={RefreshIcon} size={12} strokeWidth={1.75} />
            Restart
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 rounded-md px-2.5 text-[12px] text-muted-foreground"
            onClick={() => void setLspActivation(preset.id, "dismissed")}
          >
            Disable
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function DismissButton({ preset }: { preset: LspPreset }) {
  return (
    <button
      type="button"
      className="flex size-4 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
      onClick={() => void setLspActivation(preset.id, "dismissed")}
      title="Dismiss (re-enable from Settings)"
      aria-label={`Dismiss ${preset.name} LSP`}
    >
      <HugeiconsIcon icon={Cancel01Icon} size={10} strokeWidth={2} />
    </button>
  );
}

function InstallPill({ preset }: { preset: LspPreset }) {
  const [copied, setCopied] = useState(false);
  const [checking, setChecking] = useState(false);
  const install = preset.install;

  const copy = () => {
    if (!install) return;
    void navigator.clipboard.writeText(install.command).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  const checkAgain = () => {
    setChecking(true);
    void redetectBinary(preset.command).finally(() => setChecking(false));
  };

  return (
    <Popover>
      <span className={PILL_CLASS}>
        <PopoverTrigger asChild>
          <button type="button" className="flex items-center gap-1">
            <HugeiconsIcon icon={SourceCodeIcon} size={12} strokeWidth={1.75} />
            <span>Install {preset.name} LSP</span>
          </button>
        </PopoverTrigger>
        <DismissButton preset={preset} />
      </span>
      <PopoverContent side="top" align="start" className={`${POPOVER_CLASS} w-80`}>
        <div className="space-y-1">
          <div className="text-[13px] font-semibold text-foreground">
            {preset.name} language server
          </div>
          <p className="leading-relaxed text-muted-foreground">
            No{" "}
            <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px] text-foreground">
              {preset.command}
            </code>{" "}
            found on your PATH. Install it, then check again.
          </p>
        </div>
        {install ? (
          <div className="flex items-center gap-1.5 rounded-md border border-border bg-muted/50 px-2.5 py-1.5 font-mono text-[11px]">
            <span className="min-w-0 flex-1 truncate select-text text-foreground">
              {install.command}
            </span>
            <button
              type="button"
              className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground"
              onClick={copy}
              title={copied ? "Copied" : "Copy command"}
              aria-label="Copy install command"
            >
              <HugeiconsIcon
                icon={copied ? Tick02Icon : Copy01Icon}
                size={12}
                strokeWidth={1.75}
              />
            </button>
          </div>
        ) : null}
        <div className="flex items-center justify-between pt-0.5">
          {install ? (
            <button
              type="button"
              className="text-[12px] text-muted-foreground underline-offset-3 hover:text-foreground hover:underline"
              onClick={() => void openUrl(install.docsUrl).catch(console.error)}
            >
              Documentation
            </button>
          ) : (
            <span />
          )}
          <Button
            type="button"
            size="sm"
            className="h-7 rounded-md px-2.5 text-[12px]"
            onClick={checkAgain}
            disabled={checking}
          >
            {checking ? "Checking..." : "Check again"}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function ActivePill({
  preset,
  starting,
}: {
  preset: LspPreset;
  starting: boolean;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={PILL_CLASS}
          title={
            starting ? "Language server starting" : "Language server active"
          }
        >
          {starting ? (
            <HugeiconsIcon
              icon={Loading03Icon}
              size={11}
              strokeWidth={2}
              className="animate-spin"
            />
          ) : (
            <span className="size-1.5 rounded-full bg-emerald-500" />
          )}
          <span>{preset.name} LSP</span>
        </button>
      </PopoverTrigger>
      <PopoverContent side="top" align="start" className={`${POPOVER_CLASS} w-64`}>
        <div className="space-y-1">
          <div className="text-[13px] font-semibold text-foreground">
            {preset.name} language server
          </div>
          <p className="leading-relaxed text-muted-foreground">
            <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px] text-foreground">
              {preset.command}
            </code>{" "}
            {starting ? "is starting" : "is running"} for this workspace.
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 gap-1 rounded-md border-border px-2.5 text-[12px]"
            onClick={() => void restartPresetSessions(preset.id)}
          >
            <HugeiconsIcon icon={RefreshIcon} size={12} strokeWidth={1.75} />
            Restart
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 rounded-md px-2.5 text-[12px] text-muted-foreground"
            onClick={() => void setLspActivation(preset.id, "dismissed")}
          >
            Disable
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
