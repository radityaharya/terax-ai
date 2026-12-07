import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import {
  ArrowDown01Icon,
  ArrowRight01Icon,
  Folder01Icon,
  Key01Icon,
  ServerStack03Icon,
  ZapIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useId, useMemo, useState } from "react";
import { IrohPairDialog } from "./IrohPairDialog";
import {
  HOST_COLOR_PALETTE,
  hostDotStyle,
  hostIdSeed,
  suggestHostColor,
} from "./lib/hostColor";
import { disableIroh, saveHost, useHostStore } from "./lib/hostStore";
import { listFolders, normalizeFolder } from "./lib/hostTree";
import type { SshHost, SshHostInput } from "./lib/types";

type Props = {
  host: SshHost | null;
  onOpenChange: (open: boolean) => void;
  onSaved: (host: SshHost) => void;
};

const COMMON_IDENTITY_FILES = [
  { label: "Ed25519 (recommended)", path: "~/.ssh/id_ed25519" },
  { label: "Ed25519 hardware key", path: "~/.ssh/id_ed25519_sk" },
  { label: "RSA", path: "~/.ssh/id_rsa" },
  { label: "ECDSA", path: "~/.ssh/id_ecdsa" },
] as const;

const INPUT_CLASS =
  "h-9 rounded-md border border-border bg-background px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground/70 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25";

export function HostEditorDialog({ host, onOpenChange, onSaved }: Props) {
  const [alias, setAlias] = useState(host?.alias ?? "");
  const [user, setUser] = useState(host?.user ?? "");
  const [hostname, setHostname] = useState(host?.hostname ?? "");
  const [port, setPort] = useState(String(host?.port ?? 22));
  const [identityFile, setIdentityFile] = useState(host?.identityFile ?? "");
  const [remoteRoot, setRemoteRoot] = useState(host?.remoteRoot ?? "");
  const [folder, setFolder] = useState(host?.folder ?? "");
  const folderListId = useId();
  const allHosts = useHostStore((s) => s.hosts);
  const knownFolders = useMemo(() => listFolders(allHosts), [allHosts]);
  const [color, setColor] = useState<string | null>(host?.color ?? null);
  const [agentForward, setAgentForward] = useState(host?.agentForward ?? false);
  const [advancedOpen, setAdvancedOpen] = useState(
    Boolean(
      host?.remoteRoot ||
        host?.agentForward ||
        host?.color ||
        host?.irohEndpointId,
    ),
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [irohEndpointId, setIrohEndpointId] = useState(
    host?.irohEndpointId ?? null,
  );
  const [irohPairing, setIrohPairing] = useState(false);
  const [irohBusy, setIrohBusy] = useState(false);

  const agentForwardId = useId();

  useEffect(() => {
    setAlias(host?.alias ?? "");
    setUser(host?.user ?? "");
    setHostname(host?.hostname ?? "");
    setPort(String(host?.port ?? 22));
    setIdentityFile(host?.identityFile ?? "");
    setRemoteRoot(host?.remoteRoot ?? "");
    setColor(host?.color ?? null);
    setFolder(host?.folder ?? "");
    setAgentForward(host?.agentForward ?? false);
    setIrohEndpointId(host?.irohEndpointId ?? null);
    setAdvancedOpen(
      Boolean(
        host?.remoteRoot ||
          host?.agentForward ||
          host?.color ||
          host?.irohEndpointId,
      ),
    );
    setError(null);
    setSaving(false);
  }, [host]);

  const autoHex = suggestHostColor(host?.id || hostIdSeed(alias));

  const submit = async () => {
    const portNum = Number.parseInt(port.trim(), 10);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      setError("Port must be between 1 and 65535.");
      return;
    }
    setSaving(true);
    setError(null);
    const input: SshHostInput = {
      id: host?.id ?? null,
      alias: alias.trim(),
      user: user.trim(),
      hostname: hostname.trim(),
      port: portNum,
      identityFile: identityFile.trim() || null,
      remoteRoot: remoteRoot.trim() || null,
      color,
      agentForward,
      folder: normalizeFolder(folder) || null,
    };
    try {
      const saved = await saveHost(input);
      onSaved(saved);
      onOpenChange(false);
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85vh] flex-col gap-0 overflow-hidden rounded-xl border border-border bg-popover p-0 shadow-lg ring-0 sm:max-w-[460px]">
        <DialogHeader className="shrink-0 gap-1 border-b border-border px-5 py-4 pr-12">
          <DialogTitle className="flex items-center gap-2 text-[15px] font-semibold leading-snug tracking-tight text-foreground">
            <HugeiconsIcon
              icon={ServerStack03Icon}
              size={16}
              strokeWidth={1.75}
              className="text-muted-foreground"
            />
            {host ? "Edit host" : "Add SSH host"}
          </DialogTitle>
          <DialogDescription className="text-[13px] leading-relaxed text-muted-foreground">
            Configure connection details for this SSH host.
          </DialogDescription>
        </DialogHeader>

        <form
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <div className="flex flex-1 flex-col gap-5 overflow-y-auto px-5 py-4">
            <section className="flex flex-col gap-3">
              <h3 className="text-[12px] font-medium text-muted-foreground">
                Connection
              </h3>
              <Field label="Alias" hint="Shown in the Hosts panel and tabs.">
                <Input
                  value={alias}
                  onChange={(e) => setAlias(e.target.value)}
                  placeholder="prod-web"
                  className={INPUT_CLASS}
                />
              </Field>
              <Field
                label="Host"
                hint="IP address or DNS name, not a full ssh command."
              >
                <Input
                  value={hostname}
                  onChange={(e) => setHostname(e.target.value)}
                  placeholder="10.0.0.5"
                  className={INPUT_CLASS}
                />
              </Field>
              <div className="grid grid-cols-[1fr_5.5rem] gap-2.5">
                <Field label="User">
                  <Input
                    value={user}
                    onChange={(e) => setUser(e.target.value)}
                    placeholder="deploy"
                    className={INPUT_CLASS}
                  />
                </Field>
                <Field label="Port">
                  <Input
                    value={port}
                    inputMode="numeric"
                    onChange={(e) => setPort(e.target.value)}
                    placeholder="22"
                    className={cn(INPUT_CLASS, "tabular-nums")}
                  />
                </Field>
              </div>
              <Field
                label="Folder"
                hint="Optional. Use / for subfolders, e.g. Work/Production."
              >
                <Input
                  value={folder}
                  onChange={(e) => setFolder(e.target.value)}
                  list={folderListId}
                  placeholder="No folder"
                  className={INPUT_CLASS}
                />
                <datalist id={folderListId}>
                  {knownFolders.map((f) => (
                    <option key={f} value={f} />
                  ))}
                </datalist>
              </Field>
            </section>

            <section className="flex flex-col gap-3 border-t border-border pt-4">
              <h3 className="text-[12px] font-medium text-muted-foreground">
                Authentication
              </h3>
              <Field
                label="Identity file"
                hint="Optional path to a private key. Leave blank to use your default SSH keys."
              >
                <div className="flex items-center gap-1.5">
                  <Input
                    value={identityFile}
                    onChange={(e) => setIdentityFile(e.target.value)}
                    placeholder="~/.ssh/id_ed25519"
                    className={cn(INPUT_CLASS, "flex-1 font-mono text-[12px]")}
                  />
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        title="Choose common key path"
                        aria-label="Choose identity file"
                        className="size-9 shrink-0 rounded-md border-border text-muted-foreground hover:bg-accent/60 hover:text-foreground"
                      >
                        <HugeiconsIcon
                          icon={Folder01Icon}
                          size={15}
                          strokeWidth={1.75}
                        />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent
                      align="end"
                      className="min-w-56 rounded-lg border border-border bg-popover p-1 shadow-lg ring-0"
                    >
                      {COMMON_IDENTITY_FILES.map((item) => (
                        <DropdownMenuItem
                          key={item.path}
                          onSelect={() => setIdentityFile(item.path)}
                          className="flex h-8 items-center justify-between gap-3 rounded-md px-2 text-[12px]"
                        >
                          <span className="text-foreground">{item.label}</span>
                          <span className="font-mono text-[11px] text-muted-foreground">
                            {item.path}
                          </span>
                        </DropdownMenuItem>
                      ))}
                      {identityFile ? (
                        <>
                          <DropdownMenuSeparator className="my-1 bg-border" />
                          <DropdownMenuItem
                            onSelect={() => setIdentityFile("")}
                            className="h-7 rounded-md px-2 text-[12px] text-muted-foreground"
                          >
                            Use default SSH keys
                          </DropdownMenuItem>
                        </>
                      ) : null}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </Field>

              <div className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/40 px-3 py-2.5">
                <HugeiconsIcon
                  icon={Key01Icon}
                  size={14}
                  strokeWidth={1.75}
                  className="mt-0.5 shrink-0 text-muted-foreground"
                />
                <div className="flex flex-col gap-0.5">
                  <span className="text-[12px] font-medium text-foreground">
                    Password in OS keychain
                  </span>
                  <span className="text-[12px] leading-relaxed text-muted-foreground">
                    Passwords and key passphrases stay in your system keychain
                    and are prompted interactively on connect.
                  </span>
                </div>
              </div>
            </section>

            <Collapsible
              open={advancedOpen}
              onOpenChange={setAdvancedOpen}
              className="border-t border-border pt-3"
            >
              <CollapsibleTrigger asChild>
                <button
                  type="button"
                  className="-mx-2 flex h-8 w-[calc(100%+1rem)] items-center justify-between rounded-md px-2 text-[13px] font-medium text-foreground transition-colors hover:bg-accent/60"
                >
                  <span className="flex items-center gap-1.5">
                    <HugeiconsIcon
                      icon={advancedOpen ? ArrowDown01Icon : ArrowRight01Icon}
                      size={14}
                      strokeWidth={1.75}
                      className="text-muted-foreground"
                    />
                    Advanced
                  </span>
                  <span className="text-[11px] font-normal text-muted-foreground">
                    Color, directory, forwarding
                  </span>
                </button>
              </CollapsibleTrigger>

              <CollapsibleContent className="terax-collapsible-content">
                <div className="flex flex-col gap-3.5 pt-3">
                  <Field
                    label="Accent color"
                    hint="Shown as a small dot in the Hosts panel and tabs."
                  >
                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      <button
                        type="button"
                        aria-pressed={color === null}
                        onClick={() => setColor(null)}
                        title={`Auto (${autoHex})`}
                        className={cn(
                          "inline-flex h-7 items-center gap-1.5 rounded-md border px-2 text-[12px] transition-colors",
                          color === null
                            ? "border-border bg-accent text-foreground"
                            : "border-transparent text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                        )}
                      >
                        <span
                          className="size-2.5 shrink-0 rounded-full"
                          style={hostDotStyle(autoHex)}
                        />
                        Auto
                      </button>
                      <div className="flex items-center gap-1.5">
                        {HOST_COLOR_PALETTE.map((c) => {
                          const selected = color === c.hex;
                          return (
                            <button
                              key={c.hex}
                              type="button"
                              aria-label={`${c.name} (${c.hex})`}
                              aria-pressed={selected}
                              title={c.name}
                              onClick={() => setColor(c.hex)}
                              style={hostDotStyle(c.hex)}
                              className={cn(
                                "size-4 shrink-0 rounded-full outline-none transition-transform hover:scale-110 focus-visible:ring-2 focus-visible:ring-ring",
                                selected
                                  ? "ring-2 ring-foreground ring-offset-2 ring-offset-popover"
                                  : "opacity-85 hover:opacity-100",
                              )}
                            />
                          );
                        })}
                      </div>
                    </div>
                  </Field>

                  <Field
                    label="Remote working directory"
                    hint="Defaults to the remote home directory."
                  >
                    <Input
                      value={remoteRoot}
                      onChange={(e) => setRemoteRoot(e.target.value)}
                      placeholder="/srv/app"
                      className={cn(INPUT_CLASS, "font-mono text-[12px]")}
                    />
                  </Field>

                  <div className="flex items-start gap-2.5 rounded-md py-1">
                    <Checkbox
                      id={agentForwardId}
                      checked={agentForward}
                      onCheckedChange={(checked) =>
                        setAgentForward(checked === true)
                      }
                      className="mt-0.5"
                    />
                    <label
                      htmlFor={agentForwardId}
                      className="flex cursor-pointer flex-col gap-0.5"
                    >
                      <span className="text-[13px] font-medium leading-snug text-foreground">
                        Forward local SSH agent
                      </span>
                      <span className="text-[12px] leading-relaxed text-muted-foreground">
                        Needed for git-over-SSH on the remote. Exposes your
                        loaded keys while connected.
                      </span>
                    </label>
                  </div>

                  <p className="text-[12px] leading-relaxed text-muted-foreground">
                    ProxyJump and keep-alive settings are inherited from your{" "}
                    <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px] text-foreground">
                      ~/.ssh/config
                    </code>{" "}
                    when configured for this host.
                  </p>

                  {host && (
                    <div className="flex items-start justify-between gap-3 rounded-lg border border-border bg-muted/30 p-3">
                      <div className="flex min-w-0 flex-col gap-0.5">
                        <div className="flex items-center gap-1.5 text-[13px] font-medium text-foreground">
                          <HugeiconsIcon
                            icon={ZapIcon}
                            size={14}
                            strokeWidth={1.75}
                            className="text-muted-foreground"
                          />
                          Iroh P2P fallback
                        </div>
                        <span className="text-[12px] leading-relaxed text-muted-foreground">
                          {irohEndpointId
                            ? "Enabled. Falls back to direct peer-to-peer if SSH becomes unreachable."
                            : "Disabled. Requires an open SSH connection to pair."}
                        </span>
                      </div>
                      {irohEndpointId ? (
                        <Button
                          type="button"
                          variant="destructive"
                          size="sm"
                          className="h-7 shrink-0 rounded-md px-2.5 text-[12px]"
                          disabled={irohBusy}
                          onClick={() => {
                            setIrohBusy(true);
                            disableIroh(host.id)
                              .then(() => setIrohEndpointId(null))
                              .catch((e) => setError(String(e)))
                              .finally(() => setIrohBusy(false));
                          }}
                        >
                          {irohBusy ? "Disabling..." : "Disable"}
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 shrink-0 rounded-md border-border px-2.5 text-[12px]"
                          onClick={() => setIrohPairing(true)}
                        >
                          Pair now
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              </CollapsibleContent>
            </Collapsible>

            {error && (
              <div
                role="alert"
                className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-[12px] text-destructive"
              >
                {error}
              </div>
            )}
          </div>

          <DialogFooter className="shrink-0 gap-2 border-t border-border px-5 py-3.5 sm:justify-end">
            <Button
              type="button"
              variant="ghost"
              className="h-8 rounded-md px-3 text-[13px]"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={saving}
              className="h-8 rounded-md px-3.5 text-[13px]"
            >
              {saving ? "Saving..." : host ? "Save changes" : "Add host"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
      {irohPairing && host && (
        <IrohPairDialog
          host={host}
          onOpenChange={setIrohPairing}
          onEnabled={(endpointId) => setIrohEndpointId(endpointId)}
        />
      )}
    </Dialog>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label className="text-[13px] font-medium leading-none text-foreground">
        {label}
      </Label>
      {children}
      {hint && (
        <span className="text-[12px] leading-snug text-muted-foreground">
          {hint}
        </span>
      )}
    </div>
  );
}
