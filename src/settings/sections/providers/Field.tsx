import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import type { ReactNode } from "react";

type Props = {
  label: string;
  htmlFor?: string;
  helper?: ReactNode;
  optional?: boolean;
  children: ReactNode;
  className?: string;
};

/** Stacked form field: label above, control, then helper text. */
export function Field({
  label,
  htmlFor,
  helper,
  optional,
  children,
  className,
}: Props) {
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <Label htmlFor={htmlFor} className="text-[13px] leading-none font-medium">
        {label}
        {optional ? (
          <span className="font-normal text-muted-foreground">Optional</span>
        ) : null}
      </Label>
      {children}
      {helper ? (
        <p className="text-[12px] leading-snug text-muted-foreground">
          {helper}
        </p>
      ) : null}
    </div>
  );
}

/** Shared sizing so every dialog input matches: h-9, 13px, sans placeholders. */
export const INPUT_CLASS = "h-9 text-[13px] md:text-[13px]";
export const MONO_INPUT_CLASS = `${INPUT_CLASS} font-mono placeholder:font-sans`;

type TileProps = {
  selected: boolean;
  onClick: () => void;
  icon: ReactNode;
  label: string;
  title?: string;
};

export function PresetTile({ selected, onClick, icon, label, title }: TileProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-pressed={selected}
      className={cn(
        "flex h-9 min-w-0 items-center gap-2 rounded-md border px-2.5 text-left text-[13px] transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
        selected
          ? "border-foreground/40 bg-accent text-accent-foreground"
          : "border-border bg-background text-muted-foreground hover:bg-accent/50 hover:text-foreground",
      )}
    >
      <span className="grid size-4 shrink-0 place-items-center">{icon}</span>
      <span className="truncate">{label}</span>
    </button>
  );
}
