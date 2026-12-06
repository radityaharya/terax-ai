import { cn } from "@/lib/utils";
import { ArrowDown01Icon, ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type ReactNode, useState } from "react";

function readFlag(key: string | undefined, fallback: boolean): boolean {
  if (!key) return fallback;
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v === "1";
  } catch {
    return fallback;
  }
}

export type PanelSectionProps = {
  label: string;
  count?: number;
  hint?: string;
  trailing?: ReactNode;
  collapsible?: boolean;
  storageKey?: string;
  defaultCollapsed?: boolean;
  forceOpen?: boolean;
  className?: string;
  children?: ReactNode;
};

export function PanelSection({
  label,
  count,
  hint,
  trailing,
  collapsible = true,
  storageKey,
  defaultCollapsed = false,
  forceOpen = false,
  className,
  children,
}: PanelSectionProps) {
  const [collapsed, setCollapsed] = useState(() =>
    readFlag(storageKey, defaultCollapsed),
  );
  const open = !collapsible || forceOpen || !collapsed;

  const toggle = () => {
    if (!collapsible) return;
    setCollapsed((v) => {
      if (storageKey) {
        try {
          localStorage.setItem(storageKey, v ? "0" : "1");
        } catch {
          // Storage may be unavailable in private contexts.
        }
      }
      return !v;
    });
  };

  return (
    <section className={cn("mb-2", className)}>
      <div className="group/section flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium text-muted-foreground">
        {collapsible ? (
          <button
            type="button"
            onClick={toggle}
            aria-expanded={open}
            className="flex min-w-0 flex-1 cursor-pointer items-center gap-1 text-left outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40"
          >
            <span className="truncate">{label}</span>
            <HugeiconsIcon
              icon={open ? ArrowDown01Icon : ArrowRight01Icon}
              size={12}
              strokeWidth={2}
              className={cn(
                "shrink-0 transition-opacity group-hover/section:opacity-100 group-focus-within/section:opacity-100",
                open ? "opacity-0" : "opacity-100",
              )}
            />
          </button>
        ) : (
          <span className="min-w-0 flex-1 truncate">{label}</span>
        )}
        {hint ? (
          <span
            className="max-w-32 shrink-0 truncate font-mono text-[11px] font-normal text-muted-foreground/75"
            title={hint}
          >
            {hint}
          </span>
        ) : null}
        {count !== undefined ? (
          <span className="shrink-0 pl-1 font-normal tabular-nums text-muted-foreground/80">
            {count}
          </span>
        ) : null}
        {trailing ? (
          <span className="flex shrink-0 items-center gap-0.5 pl-1">
            {trailing}
          </span>
        ) : null}
      </div>
      {open && children ? (
        <div className="flex flex-col gap-px">{children}</div>
      ) : null}
    </section>
  );
}
