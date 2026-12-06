import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Key01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useState } from "react";
import type { SshHost } from "./lib/types";

export type SshAuthChoice =
  | { kind: "terminal-2fa" }
  | { kind: "open-terminal" };

type Props = {
  host: SshHost;
  /** Suggested step from the probe: key | password | terminal-2fa */
  next: string;
  message: string;
  onOpenChange: (open: boolean) => void;
  onChoice: (choice: SshAuthChoice) => void;
};

export function SshAuthDialog({
  host,
  next,
  message,
  onOpenChange,
  onChoice,
}: Props) {
  const [password, setPassword] = useState("");
  const is2fa = next === "terminal-2fa";

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="gap-4 rounded-xl border border-border bg-popover p-5 shadow-lg ring-0 sm:max-w-[440px]">
        <DialogHeader className="gap-1.5 pr-8">
          <DialogTitle className="flex items-center gap-2 text-[15px] font-semibold leading-snug tracking-tight text-foreground">
            <HugeiconsIcon
              icon={Key01Icon}
              size={16}
              strokeWidth={1.75}
              className="text-muted-foreground"
            />
            Authenticate to {host.alias}
          </DialogTitle>
          <DialogDescription className="text-[13px] leading-relaxed text-muted-foreground">
            {message}
          </DialogDescription>
        </DialogHeader>

        {is2fa ? (
          <div className="rounded-lg border border-border bg-muted/40 p-3 text-[12px] leading-relaxed text-muted-foreground">
            This host requires an interactive step (password plus a second
            factor or push approval). Terax opens a terminal tab where you
            complete it directly, then the connection continues automatically.
          </div>
        ) : (
          <div className="flex flex-col gap-3.5">
            <div className="rounded-lg border border-border bg-muted/40 p-3 text-[12px] leading-relaxed text-muted-foreground">
              Inline password entry is not enabled in this build. Authenticate
              once in the terminal and the shared connection will serve files
              and git without re-prompting.
            </div>
            <div className="flex flex-col gap-1.5">
              <Label className="text-[13px] font-medium leading-none text-foreground">
                Password
              </Label>
              <Input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Not stored"
                disabled
                className="h-9 rounded-md border border-border bg-background px-2.5 text-[13px]"
              />
              <span className="text-[12px] text-muted-foreground">
                Kept in memory only for interactive terminal authentication.
              </span>
            </div>
          </div>
        )}

        <DialogFooter className="gap-2 border-t border-border pt-3.5 sm:justify-end">
          <Button
            variant="ghost"
            className="h-8 rounded-md px-3 text-[13px]"
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          {is2fa ? (
            <Button
              className="h-8 rounded-md px-3.5 text-[13px]"
              onClick={() => {
                onOpenChange(false);
                onChoice({ kind: "terminal-2fa" });
              }}
            >
              Authenticate in terminal
            </Button>
          ) : (
            <Button
              className="h-8 rounded-md px-3.5 text-[13px]"
              onClick={() => {
                onOpenChange(false);
                onChoice({ kind: "open-terminal" });
              }}
            >
              Open terminal to connect
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
