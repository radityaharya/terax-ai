import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { ShieldCheckIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useState } from "react";
import { scanKeys } from "./lib/hostStore";
import type { ScannedKey, SshHost } from "./lib/types";

type Props = {
  host: SshHost;
  onOpenChange: (open: boolean) => void;
  /** User accepted after seeing fingerprints: proceed to auth probe. */
  onAccept: () => void;
};

export function HostKeyDialog({ host, onOpenChange, onAccept }: Props) {
  const [keys, setKeys] = useState<ScannedKey[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setKeys(null);
    setError(null);
    void scanKeys(host.hostname, host.port).then(
      (found) => {
        if (!cancelled) setKeys(found);
      },
      (e) => {
        if (!cancelled) setError(String(e));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [host]);

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="gap-4 rounded-xl border border-border bg-popover p-5 shadow-lg ring-0 sm:max-w-[440px]">
        <DialogHeader className="gap-1.5 pr-8">
          <DialogTitle className="flex items-center gap-2 text-[15px] font-semibold leading-snug tracking-tight text-foreground">
            <HugeiconsIcon
              icon={ShieldCheckIcon}
              size={16}
              strokeWidth={1.75}
              className="text-muted-foreground"
            />
            Trust this host?
          </DialogTitle>
          <DialogDescription className="text-[13px] leading-relaxed text-muted-foreground">
            <span className="font-mono text-[12px] text-foreground">
              {host.hostname}
            </span>{" "}
            is not in your known_hosts. Verify the fingerprint out of band
            before continuing. Terax never skips this check.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-2 rounded-lg border border-border bg-muted/40 p-3 font-mono text-[12px]">
          {keys === null && !error ? (
            <div className="flex items-center gap-2 font-sans text-[12px] text-muted-foreground">
              <Spinner className="size-3.5 text-muted-foreground" />
              <span>Scanning host keys...</span>
            </div>
          ) : error ? (
            <span className="font-sans text-[12px] text-destructive">
              {error}
            </span>
          ) : keys && keys.length > 0 ? (
            keys.map((k) => (
              <div
                key={`${k.keyType}-${k.fingerprint}`}
                className="flex flex-col gap-0.5"
              >
                <span className="text-[11px] font-medium text-foreground">
                  {k.keyType}
                </span>
                <span className="break-all text-[11px] text-muted-foreground select-text">
                  {k.fingerprint}
                </span>
              </div>
            ))
          ) : (
            <span className="font-sans text-[12px] text-muted-foreground">
              No keys returned. The host may be unreachable.
            </span>
          )}
        </div>

        <DialogFooter className="gap-2 border-t border-border pt-3.5 sm:justify-end">
          <Button
            variant="ghost"
            className="h-8 rounded-md px-3 text-[13px]"
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            className="h-8 rounded-md px-3.5 text-[13px]"
            disabled={keys === null || keys.length === 0}
            onClick={() => {
              onOpenChange(false);
              onAccept();
            }}
          >
            Trust and continue
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
