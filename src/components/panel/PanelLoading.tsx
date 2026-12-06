import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

export type PanelLoadingProps = {
  label?: string;
  variant?: "spinner" | "skeleton";
  rows?: number;
  className?: string;
};

const SKELETON_WIDTHS = ["w-3/4", "w-1/2", "w-5/6", "w-2/3", "w-3/5", "w-4/5"];

export function PanelLoading({
  label = "Loading...",
  variant = "spinner",
  rows = 5,
  className,
}: PanelLoadingProps) {
  if (variant === "skeleton") {
    return (
      <div
        role="status"
        aria-label={label}
        className={cn("flex flex-col gap-1.5 px-2 py-2", className)}
      >
        {Array.from({ length: rows }, (_, i) => (
          <div
            key={`sk-${SKELETON_WIDTHS[i % SKELETON_WIDTHS.length]}-${i}`}
            className="flex h-7 items-center gap-2 rounded-md px-2"
          >
            <span className="size-3.5 shrink-0 animate-pulse rounded bg-muted/70" />
            <span
              className={cn(
                "h-3 animate-pulse rounded bg-muted/70",
                SKELETON_WIDTHS[i % SKELETON_WIDTHS.length],
              )}
            />
          </div>
        ))}
      </div>
    );
  }

  return (
    <div
      role="status"
      className={cn(
        "flex flex-1 items-center justify-center gap-2 px-4 py-10 text-xs text-muted-foreground",
        className,
      )}
    >
      <Spinner className="size-3.5 text-muted-foreground" />
      <span>{label}</span>
    </div>
  );
}
