import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import type { AcpAgentConfig } from "@/modules/acp/config";
import { AgentIcon } from "@/modules/agents/lib/agentIcon";
import {
  type CustomEndpoint,
  DEFAULT_COMPAT_ENDPOINT_NAME,
} from "@/modules/ai/config";
import {
  Delete02Icon,
  Edit02Icon,
  MoreHorizontalIcon,
  RefreshIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { joinArgs } from "./shellArgs";
import type { EndpointStatus } from "./endpointStatus";
import { IconTile, ProviderLogo } from "./ProviderLogo";

const MENU_ITEM = "rounded-md px-2.5 py-1.5 text-[13px]";

function RowMenu({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={label}
          className="text-muted-foreground data-[state=open]:bg-muted"
        >
          <HugeiconsIcon icon={MoreHorizontalIcon} size={16} strokeWidth={2} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-44 rounded-lg p-1">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function ApiProviderRow({
  endpoint,
  status,
  testing,
  onEdit,
  onTest,
  onRemove,
}: {
  endpoint: CustomEndpoint;
  status: EndpointStatus;
  testing: boolean;
  onEdit: () => void;
  onTest: () => void;
  onRemove: () => void;
}) {
  const title =
    endpoint.name || endpoint.baseURL || DEFAULT_COMPAT_ENDPOINT_NAME;
  return (
    <div className="flex items-center gap-3 px-4 py-3">
      <IconTile>
        <ProviderLogo baseURL={endpoint.baseURL} size={18} />
      </IconTile>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-[13px] leading-snug font-medium">
          {title}
        </span>
        <span
          className={cn(
            "truncate text-[12px] leading-snug",
            status.tone === "error"
              ? "text-destructive"
              : "text-muted-foreground",
          )}
        >
          {status.text}
        </span>
      </div>
      <Button variant="ghost" onClick={onEdit} className="text-[13px]">
        Edit
      </Button>
      <RowMenu label={`More actions for ${title}`}>
        <DropdownMenuItem
          className={MENU_ITEM}
          disabled={testing}
          onSelect={onTest}
        >
          <HugeiconsIcon icon={RefreshIcon} size={14} strokeWidth={1.75} />
          Test connection
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          className={MENU_ITEM}
          variant="destructive"
          onSelect={onRemove}
        >
          <HugeiconsIcon icon={Delete02Icon} size={14} strokeWidth={1.75} />
          Remove
        </DropdownMenuItem>
      </RowMenu>
    </div>
  );
}

export function AcpAgentRow({
  agent,
  onToggle,
  onEdit,
  onRemove,
}: {
  agent: AcpAgentConfig;
  onToggle: (enabled: boolean) => void;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const title = agent.name || agent.command;
  const commandLine = [agent.command, joinArgs(agent.args)]
    .filter(Boolean)
    .join(" ");
  return (
    <div className="flex items-center gap-3 px-4 py-3">
      <IconTile>
        <AgentIcon agent={title} size={18} />
      </IconTile>
      <div
        className={cn(
          "flex min-w-0 flex-1 flex-col gap-0.5",
          !agent.enabled && "opacity-60",
        )}
      >
        <span className="truncate text-[13px] leading-snug font-medium">
          {title}
        </span>
        <span
          title={commandLine}
          className="truncate font-mono text-[12px] leading-snug text-muted-foreground"
        >
          {commandLine}
        </span>
      </div>
      <Switch
        checked={agent.enabled}
        onCheckedChange={onToggle}
        aria-label={`${agent.enabled ? "Disable" : "Enable"} ${title}`}
      />
      <RowMenu label={`More actions for ${title}`}>
        <DropdownMenuItem className={MENU_ITEM} onSelect={onEdit}>
          <HugeiconsIcon icon={Edit02Icon} size={14} strokeWidth={1.75} />
          Edit
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          className={MENU_ITEM}
          variant="destructive"
          onSelect={onRemove}
        >
          <HugeiconsIcon icon={Delete02Icon} size={14} strokeWidth={1.75} />
          Remove
        </DropdownMenuItem>
      </RowMenu>
    </div>
  );
}

export function EmptyGroup({
  text,
  actionLabel,
  onAction,
}: {
  text: string;
  actionLabel: string;
  onAction: () => void;
}) {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-7 text-center">
      <p className="max-w-sm text-[13px] leading-relaxed text-muted-foreground">
        {text}
      </p>
      <Button variant="outline" onClick={onAction} className="text-[13px]">
        {actionLabel}
      </Button>
    </div>
  );
}
