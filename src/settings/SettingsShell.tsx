import { cn } from "@/lib/utils";
import { IS_MAC } from "@/lib/platform";
import type { SettingsTab } from "@/modules/settings/openSettingsWindow";
import { Cancel01Icon, Search01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  type JSX,
  type KeyboardEvent as ReactKeyboardEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { SETTINGS_SCOPE } from "./components/scope";
import {
  ALL_NAV_ITEMS,
  FOOTER_ITEMS,
  matchesQuery,
  NAV_GROUPS,
  type NavItem,
} from "./nav";
import { AboutSection } from "./sections/AboutSection";
import { AgentsSection } from "./sections/AgentsSection";
import { EditorSection } from "./sections/EditorSection";
import { GeneralSection } from "./sections/GeneralSection";
import { IrohSection } from "./sections/IrohSection";
import { ModelsSection } from "./sections/ModelsSection";
import { ShortcutsSection } from "./sections/ShortcutsSection";
import { ThemesSection } from "./sections/ThemesSection";

const SECTIONS: Record<SettingsTab, () => JSX.Element> = {
  general: GeneralSection,
  editor: EditorSection,
  themes: ThemesSection,
  shortcuts: ShortcutsSection,
  models: ModelsSection,
  agents: AgentsSection,
  iroh: IrohSection,
  about: AboutSection,
};

type Props = {
  active: SettingsTab;
  onSelect: (tab: SettingsTab) => void;
  onClose: () => void;
  /** "window" adds drag regions and macOS traffic-light clearance. */
  variant?: "dialog" | "window";
};

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT"
  );
}

export function SettingsShell({
  active,
  onSelect,
  onClose,
  variant = "dialog",
}: Props) {
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const isWindow = variant === "window";

  const groups = useMemo(
    () =>
      NAV_GROUPS.map((g) => ({
        ...g,
        items: g.items.filter((i) => matchesQuery(i, query)),
      })).filter((g) => g.items.length > 0),
    [query],
  );
  const footer = useMemo(
    () => FOOTER_ITEMS.filter((i) => matchesQuery(i, query)),
    [query],
  );
  const firstMatch = groups[0]?.items[0] ?? footer[0];
  const noMatches = !firstMatch;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return;
      if (isTypingTarget(e.target)) return;
      e.preventDefault();
      searchRef.current?.focus();
      searchRef.current?.select();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const onSearchKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && firstMatch) {
      e.preventDefault();
      onSelect(firstMatch.id);
      e.currentTarget.blur();
    }
  };

  const ActiveSection = SECTIONS[active];
  const activeItem = ALL_NAV_ITEMS.find((i) => i.id === active);

  return (
    <div
      className={cn(
        "flex min-h-0 bg-background text-foreground",
        isWindow ? "h-screen overflow-hidden select-none" : "h-full",
        SETTINGS_SCOPE,
      )}
    >
      <aside className="flex w-60 shrink-0 flex-col border-r border-border/60 bg-sidebar text-sidebar-foreground">
        {isWindow && IS_MAC ? (
          <div data-tauri-drag-region className="h-9 shrink-0" />
        ) : null}
        <div
          className="p-3 pb-2"
          {...(isWindow ? { "data-tauri-drag-region": true } : {})}
        >
          <label className="relative block">
            <HugeiconsIcon
              icon={Search01Icon}
              size={14}
              strokeWidth={2}
              className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground"
            />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={onSearchKeyDown}
              placeholder="Search"
              aria-label="Search settings"
              spellCheck={false}
              className="h-8 w-full rounded-md border border-border/60 bg-background/60 pr-8 pl-8 text-[13px] outline-none placeholder:text-muted-foreground focus:border-foreground/30"
            />
            {query ? (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => {
                  setQuery("");
                  searchRef.current?.focus();
                }}
                className="absolute top-1/2 right-1.5 grid size-5 -translate-y-1/2 place-items-center rounded text-muted-foreground hover:text-foreground"
              >
                <HugeiconsIcon icon={Cancel01Icon} size={11} strokeWidth={2} />
              </button>
            ) : (
              <kbd className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 rounded border border-border/60 bg-muted/50 px-1.5 font-mono text-[10px] leading-4 text-muted-foreground">
                /
              </kbd>
            )}
          </label>
        </div>

        <nav
          aria-label="Settings sections"
          className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-3 py-2"
        >
          {groups.map((g) => (
            <div key={g.label} className="flex flex-col gap-0.5">
              <div className="px-2.5 pb-1 text-[11px] font-medium tracking-wide text-muted-foreground/80">
                {g.label}
              </div>
              {g.items.map((item) => (
                <NavButton
                  key={item.id}
                  item={item}
                  active={item.id === active}
                  onSelect={onSelect}
                />
              ))}
            </div>
          ))}
          {noMatches ? (
            <p className="px-2.5 py-2 text-[12px] text-muted-foreground">
              No matching settings.
            </p>
          ) : null}
        </nav>

        {footer.length > 0 ? (
          <div className="flex flex-col gap-0.5 border-t border-border/60 p-3">
            {footer.map((item) => (
              <NavButton
                key={item.id}
                item={item}
                active={item.id === active}
                onSelect={onSelect}
              />
            ))}
          </div>
        ) : null}
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header
          {...(isWindow ? { "data-tauri-drag-region": true } : {})}
          className="flex h-12 shrink-0 items-center justify-between border-b border-border/60 pr-3 pl-6"
        >
          <div className="flex items-center gap-1.5 text-[13px]">
            <span className="text-muted-foreground">Settings</span>
            <span className="text-muted-foreground/50">/</span>
            <span className="font-medium">{activeItem?.label}</span>
          </div>
          <button
            type="button"
            aria-label="Close settings"
            title="Close (Esc)"
            onClick={onClose}
            className="grid size-7 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <HugeiconsIcon icon={Cancel01Icon} size={14} strokeWidth={2} />
          </button>
        </header>

        <main
          key={active}
          className="min-h-0 flex-1 overflow-y-auto [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          <div className="mx-auto w-full max-w-3xl px-8 pt-6 pb-10">
            <ActiveSection />
          </div>
        </main>
      </div>
    </div>
  );
}

function NavButton({
  item,
  active,
  onSelect,
}: {
  item: NavItem;
  active: boolean;
  onSelect: (tab: SettingsTab) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onSelect(item.id)}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex h-8 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-[13px] transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
        active
          ? "bg-accent font-medium text-accent-foreground"
          : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
      )}
    >
      <HugeiconsIcon
        icon={item.icon}
        size={16}
        strokeWidth={1.75}
        className="shrink-0"
      />
      <span className="truncate">{item.label}</span>
    </button>
  );
}
