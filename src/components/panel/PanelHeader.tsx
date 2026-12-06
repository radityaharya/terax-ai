import { cn } from "@/lib/utils";
import { forwardRef, type ComponentPropsWithoutRef, type ReactNode } from "react";

export type PanelHeaderProps = {
  title: ReactNode;
  titleTooltip?: string;
  context?: ReactNode;
  contextTooltip?: string;
  actions?: ReactNode;
  className?: string;
};

export function PanelHeader({
  title,
  titleTooltip,
  context,
  contextTooltip,
  actions,
  className,
}: PanelHeaderProps) {
  return (
    <header
      className={cn(
        "flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border px-3",
        className,
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        {typeof title === "string" ? (
          <span
            className="truncate text-[13px] font-semibold text-foreground"
            title={titleTooltip ?? title}
          >
            {title}
          </span>
        ) : (
          title
        )}
        {context ? (
          typeof context === "string" ? (
            <span
              className="truncate text-xs font-normal text-muted-foreground"
              title={contextTooltip ?? context}
            >
              {context}
            </span>
          ) : (
            context
          )
        ) : null}
      </div>
      {actions ? (
        <div className="flex shrink-0 items-center gap-0.5">{actions}</div>
      ) : null}
    </header>
  );
}

export type PanelIconButtonProps = Omit<
  ComponentPropsWithoutRef<"button">,
  "title"
> & {
  label: string;
  active?: boolean;
  danger?: boolean;
  stopPropagation?: boolean;
  size?: "header" | "row";
};

export const PanelIconButton = forwardRef<
  HTMLButtonElement,
  PanelIconButtonProps
>(function PanelIconButton(
  {
    label,
    active = false,
    danger = false,
    stopPropagation = false,
    size = "header",
    className,
    onClick,
    children,
    ...rest
  },
  ref,
) {
  return (
    <button
      ref={ref}
      type="button"
      aria-label={label}
      title={label}
      onClick={(e) => {
        if (stopPropagation) e.stopPropagation();
        onClick?.(e);
      }}
      className={cn(
        "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-md outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/40 disabled:pointer-events-none disabled:opacity-40",
        size === "header" ? "size-7" : "size-6",
        active
          ? "bg-accent text-foreground"
          : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
        danger && "hover:text-destructive",
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
});
