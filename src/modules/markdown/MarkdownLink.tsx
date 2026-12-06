import { isExternalUrl, openExternalUrl } from "@/lib/external-link";
import { cn } from "@/lib/utils";
import type { ComponentProps, MouseEventHandler } from "react";

export type MarkdownLinkProps = ComponentProps<"a"> & {
  node?: unknown;
  onSettled?: () => void;
};

export function MarkdownLink({
  children,
  className,
  href,
  node: _node,
  onClick,
  onSettled,
  ...props
}: MarkdownLinkProps) {
  const handleClick: MouseEventHandler<HTMLAnchorElement> = (event) => {
    onClick?.(event);
    if (event.defaultPrevented || !href || !isExternalUrl(href)) return;

    event.preventDefault();
    void openExternalUrl(href, onSettled);
  };

  return (
    <a
      {...props}
      href={href}
      onClick={handleClick}
      rel="noreferrer"
      target="_blank"
      className={cn(
        "text-foreground underline decoration-muted-foreground/50 underline-offset-3 transition-colors hover:decoration-foreground",
        className,
      )}
    >
      {children}
    </a>
  );
}
