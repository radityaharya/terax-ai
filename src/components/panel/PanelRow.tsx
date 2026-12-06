import { cn } from "@/lib/utils";
import type { ReactNode } from "react";

export type PanelRowProps = {
  leading?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  footer?: ReactNode;
  active?: boolean;
  disabled?: boolean;
  density?: "compact" | "default" | "tall";
  align?: "center" | "start";
  onClick?: () => void;
  titleAttr?: string;
  className?: string;
};

export function PanelRow({
  leading,
  title,
  subtitle,
  meta,
  actions,
  footer,
  active = false,
  disabled = false,
  density = "default",
  align = "center",
  onClick,
  titleAttr,
  className,
}: PanelRowProps) {
  const interactive = Boolean(onClick) && !disabled;
  const hasMultiline = Boolean(subtitle || footer);

  const rowClasses = cn(
    "group relative flex w-full select-none gap-2 rounded-md px-2 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/40",
    align === "start" || hasMultiline ? "items-start py-1.5" : "items-center",
    !hasMultiline && (density === "compact" ? "h-7" : "h-8"),
    hasMultiline && density === "tall" && "min-h-11",
    interactive && "cursor-pointer",
    disabled && "cursor-default opacity-55",
    active ? "bg-accent text-foreground" : "hover:bg-accent/60",
    className,
  );

  const content = (
    <>
      {leading ? (
        <span
          className={cn(
            "flex shrink-0 items-center justify-center",
            (align === "start" || hasMultiline) && "mt-0.5",
          )}
        >
          {leading}
        </span>
      ) : null}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-1.5 text-[13px] font-medium leading-tight text-foreground">
          {title}
        </span>
        {subtitle ? (
          <span className="block min-w-0 truncate text-xs leading-tight text-muted-foreground">
            {subtitle}
          </span>
        ) : null}
        {footer}
      </span>
      {meta ? (
        <span className="flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground">
          {meta}
        </span>
      ) : null}
      {actions ? (
        <span className="hidden shrink-0 items-center gap-0.5 group-hover:flex group-focus-within:flex">
          {actions}
        </span>
      ) : null}
    </>
  );

  if (!onClick) {
    return (
      <div title={titleAttr} className={rowClasses}>
        {content}
      </div>
    );
  }

  return (
    // biome-ignore lint/a11y/useSemanticElements: row may host nested action buttons
    <div
      role="button"
      tabIndex={disabled ? -1 : 0}
      aria-disabled={disabled || undefined}
      title={titleAttr}
      onClick={disabled ? undefined : onClick}
      onKeyDown={(e) => {
        if (disabled) return;
        if (e.key === "Enter" || e.key === " ") {
          if (e.target !== e.currentTarget) return;
          e.preventDefault();
          onClick();
        }
      }}
      className={rowClasses}
    >
      {content}
    </div>
  );
}
