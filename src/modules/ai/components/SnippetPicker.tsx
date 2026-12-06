import { PopoverContent } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { HugeiconsIcon } from "@hugeicons/react";
import type { SlashCommandMeta } from "../lib/slashCommands";
import type { Snippet } from "../lib/snippets";

export type PickerItem =
  | { kind: "snippet"; snippet: Snippet }
  | { kind: "command"; command: SlashCommandMeta };

type Props = {
  items: readonly PickerItem[];
  activeIndex: number;
  onPick: (item: PickerItem) => void;
  onHover: (index: number) => void;
};

export function SnippetPickerContent({
  items,
  activeIndex,
  onPick,
  onHover,
}: Props) {
  const commands = items.filter((it) => it.kind === "command");
  const snippets = items.filter((it) => it.kind === "snippet");
  let cursor = -1;

  return (
    <PopoverContent
      side="top"
      align="start"
      sideOffset={6}
      onOpenAutoFocus={(e) => e.preventDefault()}
      onCloseAutoFocus={(e) => e.preventDefault()}
      onMouseDown={(e) => e.preventDefault()}
      className="w-72 gap-0 overflow-hidden rounded-lg border border-border bg-popover p-0 shadow-lg ring-0"
    >
      {items.length === 0 ? (
        <div className="px-3 py-2.5 text-[12px] text-muted-foreground">
          No matches. Add snippets in Settings → Agents.
        </div>
      ) : (
        <div className="max-h-64 overflow-y-auto p-1">
          {commands.length > 0 && (
            <>
              <SectionHeader label="Pre-built snippets" />
              <ul className="flex flex-col gap-0.5">
                {commands.map((it) => {
                  cursor += 1;
                  const i = cursor;
                  if (it.kind !== "command") return null;
                  const c = it.command;
                  return (
                    <li key={`cmd-${c.name}`}>
                      <button
                        type="button"
                        onMouseEnter={() => onHover(i)}
                        onClick={() => onPick(it)}
                        className={cn(
                          "flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-[13px]",
                          i === activeIndex
                            ? "bg-accent"
                            : "hover:bg-accent/60",
                        )}
                      >
                        <HugeiconsIcon
                          icon={c.icon}
                          size={14}
                          strokeWidth={1.75}
                          className="shrink-0 text-muted-foreground"
                        />
                        <span className="flex min-w-0 flex-1 items-center gap-1.5">
                          <span className="font-mono text-[12px] text-muted-foreground">
                            #{c.name}
                          </span>
                          <span className="truncate font-medium text-foreground">
                            {c.label}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
          {snippets.length > 0 && (
            <>
              <SectionHeader label="Snippets" />
              <ul className="flex flex-col gap-0.5">
                {snippets.map((it) => {
                  cursor += 1;
                  const i = cursor;
                  if (it.kind !== "snippet") return null;
                  const s = it.snippet;
                  return (
                    <li key={`sn-${s.id}`}>
                      <button
                        type="button"
                        onMouseEnter={() => onHover(i)}
                        onClick={() => onPick(it)}
                        className={cn(
                          "flex min-h-7 w-full flex-col items-start gap-0.5 rounded-md px-2 py-1 text-left text-[13px]",
                          i === activeIndex
                            ? "bg-accent"
                            : "hover:bg-accent/60",
                        )}
                      >
                        <span className="flex w-full items-center gap-1.5">
                          <span className="font-mono text-[12px] text-muted-foreground">
                            #{s.handle}
                          </span>
                          <span className="truncate font-medium text-foreground">
                            {s.name}
                          </span>
                        </span>
                        {s.description ? (
                          <span className="line-clamp-1 text-[11px] text-muted-foreground">
                            {s.description}
                          </span>
                        ) : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>
      )}
    </PopoverContent>
  );
}

function SectionHeader({ label }: { label: string }) {
  return (
    <div className="px-2 pb-1 pt-1.5 text-[11px] font-medium text-muted-foreground">
      {label}
    </div>
  );
}
