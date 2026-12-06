import { cn } from "@/lib/utils";

type Mode = "rendered" | "raw";

type Props = {
  mode: Mode;
  onChange: (mode: Mode) => void;
  renderedDisabled?: boolean;
  renderedHint?: string;
  inline?: boolean;
};

export function MarkdownViewToggle({
  mode,
  onChange,
  renderedDisabled,
  renderedHint,
  inline = false,
}: Props) {
  return (
    <div
      className={cn(
        "inline-flex shrink-0 items-center gap-0.5 rounded-lg border border-border p-0.5 text-[12px]",
        inline
          ? "bg-muted/50"
          : "absolute top-3 right-3 z-10 bg-popover shadow-md",
      )}
    >
      <button
        type="button"
        onClick={() => onChange("rendered")}
        disabled={renderedDisabled}
        title={renderedDisabled ? renderedHint : undefined}
        className={cn(
          "h-6 rounded-md px-2 font-medium transition-colors",
          mode === "rendered"
            ? "bg-accent text-foreground"
            : "text-muted-foreground hover:text-foreground",
          renderedDisabled &&
            "cursor-not-allowed opacity-40 hover:text-muted-foreground",
        )}
      >
        Rendered
      </button>
      <button
        type="button"
        onClick={() => onChange("raw")}
        className={cn(
          "h-6 rounded-md px-2 font-medium transition-colors",
          mode === "raw"
            ? "bg-accent text-foreground"
            : "text-muted-foreground hover:text-foreground",
        )}
      >
        Raw
      </button>
    </div>
  );
}
