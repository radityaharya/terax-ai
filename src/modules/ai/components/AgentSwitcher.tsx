import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { openSettingsWindow } from "@/modules/settings/openSettingsWindow";
import {
  AbsoluteIcon,
  ArrowDown01Icon,
  CodeIcon,
  PaintBrush04Icon,
  PencilEdit02Icon,
  Settings01Icon,
  ShieldUserIcon,
  SparklesIcon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import type { AgentIconId } from "../lib/agents";
import { useAgentsStore } from "../store/agentsStore";

const ICONS: Record<AgentIconId, typeof CodeIcon> = {
  coder: CodeIcon,
  architect: AbsoluteIcon,
  reviewer: PencilEdit02Icon,
  security: ShieldUserIcon,
  designer: PaintBrush04Icon,
  spark: SparklesIcon,
};

export function AgentSwitcher({ isMiniWindow }: { isMiniWindow?: boolean }) {
  // Subscribe to customAgents + activeId so the trigger updates live.
  const customAgents = useAgentsStore((s) => s.customAgents);
  const activeId = useAgentsStore((s) => s.activeId);
  const setActiveId = useAgentsStore((s) => s.setActiveId);

  const list = useAgentsStore.getState().all();
  void customAgents;

  const active = list.find((a) => a.id === activeId) ?? list[0];
  const builtIn = list.filter((a) => a.builtIn);
  const custom = list.filter((a) => !a.builtIn);
  const ActiveIcon = ICONS[active.icon] ?? SparklesIcon;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className={cn(
            "inline-flex h-7 w-7 shrink-0 items-center justify-center gap-1 rounded-md text-[12px] font-normal text-muted-foreground transition-colors",
            "@[320px]:w-auto @[320px]:px-1.5",
            "hover:bg-accent/60 hover:text-foreground",
            "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
            isMiniWindow && "mr-1 w-auto px-1.5",
          )}
          title={`Mode: ${active.name}`}
          aria-label={`Mode: ${active.name}`}
        >
          <HugeiconsIcon
            icon={ActiveIcon}
            size={14}
            strokeWidth={1.75}
            className="shrink-0"
          />
          <span
            className={cn(
              "max-w-[5.5rem] truncate",
              !isMiniWindow && "hidden @[320px]:inline",
            )}
          >
            {active.name}
          </span>
          <HugeiconsIcon
            icon={ArrowDown01Icon}
            size={12}
            strokeWidth={1.75}
            className={cn(
              "shrink-0 opacity-70",
              !isMiniWindow && "hidden @[320px]:inline",
            )}
          />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="min-w-60 rounded-lg border border-border bg-popover p-1 shadow-lg ring-0"
      >
        <div className="px-2 pb-1 pt-1 text-[11px] font-medium text-muted-foreground">
          Built-in
        </div>
        {builtIn.map((a) => {
          const Icon = ICONS[a.icon] ?? SparklesIcon;
          return (
            <DropdownMenuItem
              key={a.id}
              onSelect={() => setActiveId(a.id)}
              className={cn(
                "flex items-start gap-2 rounded-md px-2 py-1.5 text-[13px] font-normal focus:bg-accent/60",
                a.id === activeId && "bg-accent",
              )}
            >
              <HugeiconsIcon
                icon={Icon}
                size={14}
                strokeWidth={1.75}
                className={cn(
                  "mt-0.5 shrink-0",
                  a.id === activeId
                    ? "text-foreground"
                    : "text-muted-foreground",
                )}
              />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate leading-snug text-foreground">
                  {a.name}
                </span>
                <span className="line-clamp-1 text-[11px] text-muted-foreground">
                  {a.description}
                </span>
              </span>
              {a.id === activeId ? (
                <HugeiconsIcon
                  icon={Tick02Icon}
                  size={14}
                  strokeWidth={2}
                  className="mt-0.5 shrink-0 text-foreground"
                />
              ) : null}
            </DropdownMenuItem>
          );
        })}
        {custom.length > 0 ? (
          <>
            <DropdownMenuSeparator className="my-1 bg-border" />
            <div className="px-2 pb-1 pt-1 text-[11px] font-medium text-muted-foreground">
              Custom
            </div>
            {custom.map((a) => {
              const Icon = ICONS[a.icon] ?? SparklesIcon;
              return (
                <DropdownMenuItem
                  key={a.id}
                  onSelect={() => setActiveId(a.id)}
                  className={cn(
                    "flex items-start gap-2 rounded-md px-2 py-1.5 text-[13px] font-normal focus:bg-accent/60",
                    a.id === activeId && "bg-accent",
                  )}
                >
                  <HugeiconsIcon
                    icon={Icon}
                    size={14}
                    strokeWidth={1.75}
                    className={cn(
                      "mt-0.5 shrink-0",
                      a.id === activeId
                        ? "text-foreground"
                        : "text-muted-foreground",
                    )}
                  />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate leading-snug text-foreground">
                      {a.name}
                    </span>
                    {a.description ? (
                      <span className="line-clamp-1 text-[11px] text-muted-foreground">
                        {a.description}
                      </span>
                    ) : null}
                  </span>
                  {a.id === activeId ? (
                    <HugeiconsIcon
                      icon={Tick02Icon}
                      size={14}
                      strokeWidth={2}
                      className="mt-0.5 shrink-0 text-foreground"
                    />
                  ) : null}
                </DropdownMenuItem>
              );
            })}
          </>
        ) : null}
        <DropdownMenuSeparator className="my-1 bg-border" />
        <DropdownMenuItem
          onSelect={() => void openSettingsWindow("agents")}
          className="h-7 gap-2 rounded-md px-2 py-0 text-[12px] font-normal text-muted-foreground focus:bg-accent/60 focus:text-foreground"
        >
          <HugeiconsIcon icon={Settings01Icon} size={14} strokeWidth={1.75} />
          Manage agents...
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export { ICONS as AGENT_ICONS };
