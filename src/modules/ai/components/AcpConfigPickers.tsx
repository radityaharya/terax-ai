import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import {
  type AcpConfigOption,
  setAcpConfigOption,
  useAcpSessionConfig,
} from "@/modules/acp/sessionConfig";
import {
  AiBrain01Icon,
  ArrowDown01Icon,
  CpuIcon,
  Settings02Icon,
  LockKeyIcon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useState } from "react";
import { toast } from "sonner";

const EMPTY: AcpConfigOption[] = [];

function iconFor(option: AcpConfigOption) {
  switch (option.category) {
    case "model":
      return CpuIcon;
    case "thought_level":
      return AiBrain01Icon;
    case "mode":
      return LockKeyIcon;
    default:
      return Settings02Icon;
  }
}

/**
 * The coding agent's own session options (model, effort, permission mode),
 * as it advertises them over ACP. Rendered in the composer toolbar while a
 * coding agent is selected; nothing shows until the agent has started.
 */
export function AcpConfigPickers({ chatSessionId }: { chatSessionId: string }) {
  const options = useAcpSessionConfig((s) => s.bySession[chatSessionId] ?? EMPTY);
  if (options.length === 0) return null;
  return (
    <>
      {options.map((o) => (
        <ConfigPicker key={o.id} chatSessionId={chatSessionId} option={o} />
      ))}
    </>
  );
}

function ConfigPicker({
  chatSessionId,
  option,
}: {
  chatSessionId: string;
  option: AcpConfigOption;
}) {
  const [pending, setPending] = useState<string | null>(null);
  const current =
    option.options.find((c) => c.value === (pending ?? option.currentValue)) ??
    option.options[0];
  const isModel = option.category === "model";

  const choose = async (value: string) => {
    if (value === option.currentValue) return;
    setPending(value);
    try {
      await setAcpConfigOption(chatSessionId, option.id, value);
    } catch (err) {
      toast.error(`Couldn't change ${option.name.toLowerCase()}`, {
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setPending(null);
    }
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          title={`${option.name}: ${current?.name ?? option.currentValue}`}
          aria-label={`${option.name}: ${current?.name ?? option.currentValue}`}
          className={cn(
            "flex h-7 min-w-0 items-center gap-1 rounded-md px-1.5 text-[12px] text-muted-foreground outline-none transition-colors",
            // The agent's model is the choice people change most: it keeps its
            // name while the agent label and other pickers shrink first.
            isModel ? "shrink-0 max-w-[9rem]" : "shrink",
            "hover:bg-accent/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40 data-[state=open]:bg-accent",
            pending && "opacity-60",
            // Model always shows its name; effort/mode collapse to an icon in a narrow panel.
            !isModel && "w-7 justify-center px-0 @[360px]:w-auto @[360px]:px-1.5",
          )}
        >
          <HugeiconsIcon
            icon={iconFor(option)}
            size={14}
            strokeWidth={1.75}
            className="shrink-0"
          />
          <span className={cn("min-w-0 truncate", !isModel && "hidden @[360px]:inline")}>
            {current?.name ?? option.currentValue}
          </span>
          <HugeiconsIcon
            icon={ArrowDown01Icon}
            size={12}
            strokeWidth={2}
            className={cn("shrink-0 opacity-60", !isModel && "hidden @[360px]:inline")}
          />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="top"
        align="start"
        collisionPadding={8}
        className="max-h-80 min-w-56 overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-lg ring-0"
      >
        <DropdownMenuLabel className="px-2 pb-1 pt-1 text-[11px] font-medium text-muted-foreground">
          {option.name}
        </DropdownMenuLabel>
        {option.options.map((c) => (
          <DropdownMenuItem
            key={c.value}
            onSelect={() => void choose(c.value)}
            className="flex items-start gap-2 py-1.5 text-[13px]"
          >
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate">{c.name}</span>
              {c.description ? (
                <span className="line-clamp-2 text-[11px] leading-snug text-muted-foreground">
                  {c.description}
                </span>
              ) : null}
            </span>
            {c.value === option.currentValue ? (
              <HugeiconsIcon
                icon={Tick02Icon}
                size={14}
                strokeWidth={2}
                className="mt-0.5 shrink-0 text-foreground"
              />
            ) : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
