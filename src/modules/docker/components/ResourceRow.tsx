import { PanelIconButton } from "@/components/panel";
import { cn } from "@/lib/utils";
import type { ReactNode } from "react";

export type RowTone = "ok" | "warn" | "hot" | "muted" | "idle";

export type ResourceRowAction = {
  key: string;
  label: string;
  icon: ReactNode;
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
};

const TONE_DOT: Record<RowTone, string> = {
  ok: "bg-emerald-500",
  warn: "bg-amber-500",
  hot: "bg-destructive",
  idle: "bg-muted-foreground/40",
  muted: "bg-muted-foreground/40",
};

/**
 * Shared Docker resource row: status dot, 13px title, 12px muted subtitle,
 * optional footer, and hover-revealed ghost icon actions.
 */
export function ResourceRow({
  tone = "muted",
  toneLabel,
  title,
  subtitle,
  footer,
  actions = [],
  onClick,
  active,
  className,
}: {
  tone?: RowTone;
  toneLabel?: string;
  title: ReactNode;
  subtitle?: ReactNode;
  footer?: ReactNode;
  actions?: ResourceRowAction[];
  onClick?: () => void;
  active?: boolean;
  className?: string;
}) {
  const interactive = Boolean(onClick);
  const row = (
    <div
      className={cn(
        "group relative flex items-start gap-2 rounded-md px-2 py-1.5 outline-none transition-colors",
        interactive &&
          "cursor-pointer focus-visible:ring-2 focus-visible:ring-ring/40",
        active ? "bg-accent" : "hover:bg-accent/60",
        className,
      )}
    >
      <span
        role="img"
        aria-label={toneLabel}
        title={toneLabel}
        className={cn("mt-1.5 size-2 shrink-0 rounded-full", TONE_DOT[tone])}
      />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-baseline gap-1.5 text-[13px] font-medium leading-tight text-foreground">
          {title}
        </span>
        {subtitle ? (
          <span className="block min-w-0 truncate text-xs leading-tight text-muted-foreground">
            {subtitle}
          </span>
        ) : null}
        {footer}
      </span>
      {actions.length > 0 ? (
        <span className="hidden shrink-0 items-center gap-0.5 group-hover:flex group-focus-within:flex">
          {actions.map((a) => (
            <PanelIconButton
              key={a.key}
              size="row"
              label={a.label}
              disabled={a.disabled}
              danger={a.danger}
              stopPropagation
              onClick={a.onClick}
            >
              {a.icon}
            </PanelIconButton>
          ))}
        </span>
      ) : null}
    </div>
  );

  if (!interactive) return row;
  return (
    // biome-ignore lint/a11y/useSemanticElements: the row hosts nested action buttons, so it cannot be a <button>
    <div
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          onClick?.();
        }
      }}
    >
      {row}
    </div>
  );
}
