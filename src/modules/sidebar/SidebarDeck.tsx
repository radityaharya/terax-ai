import { PanelHeader, PanelIconButton } from "@/components/panel";
import { cn } from "@/lib/utils";
import { ArrowLeft01Icon, Cancel01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import type { ReactNode } from "react";

export type DeckCard = {
  /** Stable key: opening the same key focuses, a new key replaces. */
  key: string;
  title: string;
  badge?: string;
  actions?: ReactNode;
  body: ReactNode;
  /** Narrow cards (confirm prompts, small forms) center instead of filling. */
  narrow?: boolean;
};

/** Detail surface for sidebar views, rendered in its own real
 *  ResizablePanel next to the list (see useSidebarDeckPanel), never an
 *  overlay covering the list. */
export function SidebarDeck({
  card,
  onClose,
  onBack,
  backLabel,
}: {
  card: DeckCard | null;
  onClose: () => void;
  onBack?: () => void;
  backLabel?: string;
}) {
  if (!card) return null;
  return (
    <div
      key={card.key}
      role="dialog"
      aria-label={card.title}
      className="flex h-full min-h-0 flex-col bg-background"
    >
      <PanelHeader
        title={
          <span className="flex min-w-0 items-center gap-1.5">
            {onBack ? (
              <PanelIconButton
                label={backLabel ?? "Back"}
                onClick={onBack}
                className="-ml-1"
              >
                <HugeiconsIcon
                  icon={ArrowLeft01Icon}
                  size={15}
                  strokeWidth={1.75}
                />
              </PanelIconButton>
            ) : null}
            <span className="truncate text-[13px] font-semibold text-foreground">
              {card.title}
            </span>
          </span>
        }
        context={card.badge}
        actions={
          <>
            {card.actions}
            <PanelIconButton
              label={`Close ${card.title}`}
              onClick={onClose}
            >
              <HugeiconsIcon
                icon={Cancel01Icon}
                size={15}
                strokeWidth={1.75}
              />
            </PanelIconButton>
          </>
        }
      />
      <div
        className={cn(
          "flex min-h-0 flex-1 flex-col overflow-y-auto",
          card.narrow ? "mx-auto w-full max-w-72 px-3 py-2" : "px-0 py-0",
        )}
      >
        {card.body}
      </div>
    </div>
  );
}
