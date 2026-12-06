import { cn } from "@/lib/utils";
import type { ReactNode } from "react";

export type PanelEmptyProps = {
  icon?: ReactNode;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
};

export function PanelEmpty({
  icon,
  title,
  description,
  action,
  className,
}: PanelEmptyProps) {
  return (
    <div
      className={cn(
        "flex flex-1 flex-col items-center justify-center gap-2 px-5 py-10 text-center",
        className,
      )}
    >
      {icon ? (
        <div className="flex size-8 items-center justify-center rounded-lg bg-muted/60 text-muted-foreground">
          {icon}
        </div>
      ) : null}
      <div className="text-sm font-medium text-foreground">{title}</div>
      {description ? (
        <div className="max-w-64 text-xs leading-relaxed text-muted-foreground">
          {description}
        </div>
      ) : null}
      {action ? <div className="pt-1">{action}</div> : null}
    </div>
  );
}
