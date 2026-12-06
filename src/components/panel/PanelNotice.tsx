import { cn } from "@/lib/utils";
import {
  Alert02Icon,
  Cancel01Icon,
  CheckmarkCircle01Icon,
  InformationCircleIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import type { ReactNode } from "react";

export type PanelNoticeTone = "error" | "warning" | "info" | "success";

export type PanelNoticeProps = {
  tone?: PanelNoticeTone;
  title?: string;
  message: ReactNode;
  action?: ReactNode;
  onDismiss?: () => void;
  className?: string;
};

const TONE_CLASS: Record<PanelNoticeTone, string> = {
  error: "border-destructive/30 bg-destructive/10 text-destructive",
  warning:
    "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400",
  success:
    "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  info: "border-border bg-muted/50 text-muted-foreground",
};

const TONE_ICON = {
  error: Alert02Icon,
  warning: Alert02Icon,
  success: CheckmarkCircle01Icon,
  info: InformationCircleIcon,
} as const;

export function PanelNotice({
  tone = "info",
  title,
  message,
  action,
  onDismiss,
  className,
}: PanelNoticeProps) {
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cn(
        "flex items-start gap-2 rounded-lg border px-2.5 py-2 text-xs leading-relaxed",
        TONE_CLASS[tone],
        className,
      )}
    >
      <HugeiconsIcon
        icon={TONE_ICON[tone]}
        size={14}
        strokeWidth={1.85}
        className="mt-0.5 shrink-0"
      />
      <div className="min-w-0 flex-1 space-y-1">
        {title ? <div className="font-medium leading-tight">{title}</div> : null}
        <div className="break-words">{message}</div>
        {action ? <div className="pt-1">{action}</div> : null}
      </div>
      {onDismiss ? (
        <button
          type="button"
          aria-label="Dismiss notice"
          onClick={onDismiss}
          className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-md opacity-70 transition-opacity hover:opacity-100"
        >
          <HugeiconsIcon icon={Cancel01Icon} size={12} strokeWidth={2} />
        </button>
      ) : null}
    </div>
  );
}
