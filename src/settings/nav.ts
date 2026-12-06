import type { SettingsTab } from "@/modules/settings/openSettingsWindow";
import {
  AiScanIcon,
  InformationCircleIcon,
  KeyboardIcon,
  PaintBoardIcon,
  Settings01Icon,
  SourceCodeIcon,
  UserMultiple02Icon,
  ZapIcon,
} from "@hugeicons/core-free-icons";

export type NavItem = {
  id: SettingsTab;
  label: string;
  icon: typeof Settings01Icon;
  keywords: string;
};

export type NavGroup = { label: string; items: NavItem[] };

export const NAV_GROUPS: NavGroup[] = [
  {
    label: "General",
    items: [
      {
        id: "general",
        label: "General",
        icon: Settings01Icon,
        keywords:
          "appearance zoom terminal font shell cursor scrollback notifications startup autostart explorer hidden files",
      },
      {
        id: "editor",
        label: "Editor",
        icon: SourceCodeIcon,
        keywords:
          "vim word wrap auto save format formatter lsp language server code",
      },
      {
        id: "themes",
        label: "Themes",
        icon: PaintBoardIcon,
        keywords: "theme color background image vibrancy mica dark light",
      },
      {
        id: "shortcuts",
        label: "Shortcuts",
        icon: KeyboardIcon,
        keywords: "keyboard keybindings hotkeys keys",
      },
    ],
  },
  {
    label: "AI",
    items: [
      {
        id: "models",
        label: "Providers",
        icon: AiScanIcon,
        keywords:
          "models endpoint api key openai anthropic openrouter ollama autocomplete llm provider acp coding agent claude code codex gemini opencode default chat model",
      },
      {
        id: "agents",
        label: "Agents",
        icon: UserMultiple02Icon,
        keywords: "persona snippets instructions prompt",
      },
    ],
  },
  {
    label: "Connections",
    items: [
      {
        id: "iroh",
        label: "Iroh",
        icon: ZapIcon,
        keywords: "relay p2p peer ssh transport n0",
      },
    ],
  },
];

export const FOOTER_ITEMS: NavItem[] = [
  {
    id: "about",
    label: "About",
    icon: InformationCircleIcon,
    keywords: "version update license build",
  },
];

export const ALL_NAV_ITEMS: NavItem[] = [
  ...NAV_GROUPS.flatMap((g) => g.items),
  ...FOOTER_ITEMS,
];

export const VALID_TABS: SettingsTab[] = ALL_NAV_ITEMS.map((i) => i.id);

/** Maps a raw tab string (including legacy names) to a valid tab. */
export function normalizeTab(raw: string | null | undefined): SettingsTab | null {
  if (!raw) return null;
  if (raw === "ai" || raw === "connections") return "models";
  return (VALID_TABS as string[]).includes(raw) ? (raw as SettingsTab) : null;
}

export function matchesQuery(item: NavItem, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return (
    item.label.toLowerCase().includes(q) ||
    item.keywords.toLowerCase().includes(q)
  );
}
