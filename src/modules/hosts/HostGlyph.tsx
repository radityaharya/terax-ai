import { cn } from "@/lib/utils";
import { ServerStack03Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import type { ReactNode } from "react";
import { resolveHostColor } from "./lib/hostColor";
import type { ConnectionStatus } from "./lib/hostStore";
import type { SshHost } from "./lib/types";

export function statusDot(status: ConnectionStatus | undefined): {
  className: string;
  label: string;
  /** Unknown carries no dot at all: absence reads as "not checked yet". */
  visible: boolean;
} {
  switch (status?.state) {
    case "online":
      return { className: "bg-emerald-500", label: "Connected", visible: true };
    case "checking":
      return {
        className: "bg-amber-500 animate-pulse",
        label: "Checking",
        visible: true,
      };
    case "needs-auth":
    case "host-key":
      return {
        className: "bg-amber-500",
        label: "Needs attention",
        visible: true,
      };
    case "offline":
      return { className: "bg-destructive", label: "Offline", visible: true };
    default:
      return { className: "", label: "Unknown", visible: false };
  }
}

/** `user@hostname[:port]`, port omitted when it is the default 22. */
export function hostTarget(host: SshHost): string {
  return `${host.user}@${host.hostname}${host.port === 22 ? "" : `:${host.port}`}`;
}

/**
 * Quiet meta line: when the alias already is the hostname (typically an IP)
 * only the user (and non-default port) is shown, otherwise `user@host[:port]`.
 */
export function hostMeta(host: {
  alias: string;
  hostname?: string | null;
  user?: string | null;
  port?: number | null;
}): string {
  const hostname = host.hostname || host.alias;
  const port = host.port && host.port !== 22 ? `:${host.port}` : "";
  const user = host.user ?? "";
  if (hostname === host.alias)
    return user ? `${user}${port}` : `${hostname}${port}`;
  return `${user ? `${user}@` : ""}${hostname}${port}`;
}

function avatarInitial(alias: string): string | null {
  const first = alias.trim().charAt(0);
  if (!first || /[0-9]/.test(first)) return null;
  return first.toUpperCase();
}

const AVATAR_SIZES = {
  sm: {
    tile: "size-[18px] rounded-[5px] text-[10px]",
    icon: 11,
    dot: "size-[7px] ring-[1.5px] -bottom-[2px] -right-[2px]",
  },
  md: {
    tile: "size-6 rounded-md text-[11px]",
    icon: 13,
    dot: "size-2 ring-2 -bottom-[3px] -right-[3px]",
  },
} as const;

/**
 * One leading visual per host: a tile tinted with the host color showing the
 * alias initial (server icon for IP-like aliases) with the connection status
 * as a small dot on its corner. `muted` drops the accent for not-yet-imported
 * rows.
 */
export function HostAvatar({
  host,
  status,
  size = "md",
  muted = false,
  ringClassName = "ring-sidebar",
  className,
}: {
  host: { id?: string | null; alias: string; color?: string | null };
  status?: ConnectionStatus | undefined;
  size?: keyof typeof AVATAR_SIZES;
  muted?: boolean;
  ringClassName?: string;
  className?: string;
}) {
  const dims = AVATAR_SIZES[size];
  const color = resolveHostColor(host);
  const initial = avatarInitial(host.alias);
  const dot = statusDot(status);
  return (
    <span className={cn("relative flex shrink-0", className)}>
      <span
        aria-hidden
        className={cn(
          "flex items-center justify-center font-semibold leading-none",
          dims.tile,
          muted && "bg-muted text-muted-foreground",
        )}
        style={
          muted
            ? undefined
            : {
                color,
                backgroundColor: `color-mix(in oklab, ${color} 15%, transparent)`,
              }
        }
      >
        {initial ?? (
          <HugeiconsIcon
            icon={ServerStack03Icon}
            size={dims.icon}
            strokeWidth={1.75}
          />
        )}
      </span>
      {dot.visible && (
        <span
          role="img"
          aria-label={dot.label}
          title={dot.label}
          className={cn(
            "absolute rounded-full",
            dims.dot,
            ringClassName,
            dot.className,
          )}
        />
      )}
    </span>
  );
}

export function P2pBadge() {
  return (
    <span
      title="P2P fallback enabled"
      className="shrink-0 rounded border border-border px-1 text-[10.5px] font-medium leading-4 text-muted-foreground"
    >
      P2P
    </span>
  );
}

/**
 * Presentation shared by the Hosts panel and the environment picker: avatar,
 * alias (with the P2P marker) and a muted meta line. `stacked` puts the meta
 * under the name, `inline` keeps a single compact line.
 */
export function HostIdentity({
  host,
  status,
  subtitle,
  layout = "stacked",
  ringClassName,
  className,
}: {
  host: SshHost;
  status: ConnectionStatus | undefined;
  subtitle: ReactNode;
  layout?: "stacked" | "inline";
  ringClassName?: string;
  className?: string;
}) {
  const p2p = host.irohEndpointId ? <P2pBadge /> : null;

  if (layout === "inline") {
    return (
      <span className={cn("flex min-w-0 flex-1 items-center gap-2", className)}>
        <HostAvatar
          host={host}
          status={status}
          size="sm"
          ringClassName={ringClassName}
        />
        <span className="max-w-[60%] shrink-0 truncate text-[13px] font-medium">
          {host.alias}
        </span>
        {p2p}
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
          {subtitle}
        </span>
      </span>
    );
  }

  return (
    <span className={cn("flex min-w-0 flex-1 items-center gap-2.5", className)}>
      <HostAvatar host={host} status={status} ringClassName={ringClassName} />
      <span className="flex min-w-0 flex-1 flex-col gap-px">
        <span className="flex min-w-0 items-center gap-1.5 text-[13px] font-medium leading-[18px]">
          <span className="truncate">{host.alias}</span>
          {p2p}
        </span>
        <span className="truncate text-xs leading-4 text-muted-foreground">
          {subtitle}
        </span>
      </span>
    </span>
  );
}
