import { cn } from "@/lib/utils";
import { detectProviderId, providerLogoUrl } from "@/modules/ai/lib/modelMetadata";
import { PlugIcon, ServerStack01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import type { ReactNode } from "react";

function isLocalUrl(baseURL: string): boolean {
  try {
    const host = new URL(baseURL.trim()).hostname.toLowerCase();
    return (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "[::1]" ||
      host.endsWith(".local")
    );
  } catch {
    return false;
  }
}

/** Brand mark for a known host, a server glyph for local servers, else a plug. */
export function ProviderLogo({
  baseURL,
  size = 16,
}: {
  baseURL: string;
  size?: number;
}) {
  const url = providerLogoUrl(detectProviderId(baseURL));
  if (url) {
    // models.dev logos are currentColor SVGs; masking lets them follow the theme.
    return (
      <span
        aria-hidden
        className="shrink-0 bg-current"
        style={{
          width: size,
          height: size,
          WebkitMaskImage: `url("${url}")`,
          maskImage: `url("${url}")`,
          WebkitMaskRepeat: "no-repeat",
          maskRepeat: "no-repeat",
          WebkitMaskPosition: "center",
          maskPosition: "center",
          WebkitMaskSize: "contain",
          maskSize: "contain",
        }}
      />
    );
  }
  return (
    <HugeiconsIcon
      icon={isLocalUrl(baseURL) ? ServerStack01Icon : PlugIcon}
      size={size}
      strokeWidth={1.75}
      className="shrink-0"
    />
  );
}

export function IconTile({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "grid size-9 shrink-0 place-items-center rounded-md border border-border/60 bg-muted/40 text-foreground/80",
        className,
      )}
    >
      {children}
    </span>
  );
}
