import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { AlertCircleIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type AgentMeta, useChatStore } from "../store/chatStore";

type Props = {
  onClick: () => void;
};

export function AgentStatusPill({ onClick }: Props) {
  const meta = useChatStore((s) => s.agentMeta);

  // awaiting-approval is surfaced by the notification + auto-opened mini window.
  if (meta.status === "awaiting-approval") return null;
  if (meta.status === "idle" && !meta.error) return null;

  const { tone, icon, label } = describe(meta);

  return (
    <button
      key={`${meta.status}:${label}`}
      type="button"
      onClick={onClick}
      className={cn(
        "flex h-6 items-center gap-1.5 rounded-md border px-2 text-[11px] transition-colors",
        "animate-in fade-in-0 slide-in-from-top-1 duration-150 ease-out",
        tone,
      )}
      title="Open AI log"
    >
      {icon}
      <span className="max-w-[180px] truncate">{label}</span>
    </button>
  );
}

function describe(meta: AgentMeta): {
  tone: string;
  icon: React.ReactNode;
  label: string;
} {
  if (meta.status === "error") {
    return {
      tone: "border-destructive/30 bg-card text-destructive hover:bg-accent/60",
      icon: (
        <HugeiconsIcon icon={AlertCircleIcon} size={13} strokeWidth={1.75} />
      ),
      label: meta.error ?? "Error",
    };
  }
  return {
    tone: "border-border bg-card text-muted-foreground hover:bg-accent/60 hover:text-foreground",
    icon: <Spinner className="size-3" />,
    label: meta.step ?? "Thinking...",
  };
}
