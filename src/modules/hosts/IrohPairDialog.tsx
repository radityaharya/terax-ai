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
import { ZapIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useState } from "react";
import { confirmIrohPin, setupIrohHost } from "./lib/hostStore";
import type { IrohBootstrapResult, SshHost } from "./lib/types";

type Props = {
  host: SshHost;
  onOpenChange: (open: boolean) => void;
  onEnabled: (endpointId: string) => void;
};

/** Pairing dialog for the iroh P2P fallback transport: drives
 *  `iroh_setup_host` over the already-open SSH channel to arm the fallback
 *  daemon, shows the host's iroh identity fingerprint for confirmation
 *  (mirrors `HostKeyDialog`'s SSH host-key TOFU flow), then writes the pin
 *  via `iroh_confirm_pin` only after explicit confirmation. */
export function IrohPairDialog({ host, onOpenChange, onEnabled }: Props) {
  const [result, setResult] = useState<IrohBootstrapResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setResult(null);
    setError(null);
    void setupIrohHost(host.id).then(
      (r) => {
        if (!cancelled) setResult(r);
      },
      (e) => {
        if (!cancelled) setError(String(e));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [host.id]);

  const confirm = async () => {
    if (!result) return;
    setConfirming(true);
    try {
      await confirmIrohPin(host.id, result.endpointId);
      onOpenChange(false);
      onEnabled(result.endpointId);
    } catch (e) {
      setError(String(e));
      setConfirming(false);
    }
  };

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="gap-4 rounded-xl border border-border bg-popover p-5 shadow-lg ring-0 sm:max-w-[440px]">
        <DialogHeader className="gap-1.5 pr-8">
          <DialogTitle className="flex items-center gap-2 text-[15px] font-semibold leading-snug tracking-tight text-foreground">
            <HugeiconsIcon
              icon={ZapIcon}
              size={16}
              strokeWidth={1.75}
              className="text-muted-foreground"
            />
            Enable P2P fallback for {host.alias}?
          </DialogTitle>
          <DialogDescription className="text-[13px] leading-relaxed text-muted-foreground">
            Terax reaches this host over SSH as usual. This adds a peer-to-peer
            fallback (via iroh) if SSH becomes unreachable while the host stays
            online. Verify the identity below before trusting it.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-1.5 rounded-lg border border-border bg-muted/40 p-3 font-mono text-[12px]">
          {result === null && !error ? (
            <div className="flex items-center gap-2 font-sans text-[12px] text-muted-foreground">
              <Spinner className="size-3.5 text-muted-foreground" />
              <span>Arming fallback over SSH...</span>
            </div>
          ) : error ? (
            <span className="font-sans text-[12px] text-destructive">
              {error}
            </span>
          ) : result ? (
            <div className="flex flex-col gap-0.5">
              <span className="text-[11px] font-medium text-foreground">
                Iroh endpoint ID
              </span>
              <span className="break-all text-[11px] text-muted-foreground select-text">
                {result.fingerprint}...
              </span>
            </div>
          ) : null}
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
            disabled={!result || confirming}
            onClick={() => void confirm()}
          >
            {confirming ? "Enabling..." : "Trust and enable"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
