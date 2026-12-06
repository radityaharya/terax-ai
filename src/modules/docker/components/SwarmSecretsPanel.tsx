import { Delete02Icon, Refresh01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useState } from "react";
import { confirmDockerAction } from "../lib/dockerConfirmStore";
import { useDockerStore } from "../lib/dockerStore";

type Props = {
  hostId: string;
};

/** Swarm secrets + configs: list, create (values never stored), remove. */
export function SwarmSecretsPanel({ hostId }: Props) {
  const swarm = useDockerStore((s) => s.byHost[hostId]?.swarm);
  const refreshSwarmSecrets = useDockerStore((s) => s.refreshSwarmSecrets);
  const secretCreate = useDockerStore((s) => s.secretCreate);
  const secretRemove = useDockerStore((s) => s.secretRemove);
  const configCreate = useDockerStore((s) => s.configCreate);
  const configRemove = useDockerStore((s) => s.configRemove);
  const [tab, setTab] = useState<"secrets" | "configs">("secrets");
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const [file, setFile] = useState("");

  useEffect(() => {
    void refreshSwarmSecrets(hostId);
  }, [hostId, refreshSwarmSecrets]);

  const submit = () => {
    if (tab === "secrets") {
      if (!name.trim() || !value) return;
      void secretCreate(hostId, name.trim(), value).then(() => {
        setName("");
        setValue("");
      });
    } else {
      if (!name.trim() || !file.trim()) return;
      void configCreate(hostId, name.trim(), file.trim()).then(() => {
        setName("");
        setFile("");
      });
    }
  };

  const handleRemove = async (item: { id: string; name: string }) => {
    const isSecret = tab === "secrets";
    const confirmed = await confirmDockerAction({
      title: `Remove swarm ${isSecret ? "secret" : "config"}`,
      actionLabel: "Remove",
      actionVariant: "destructive",
      resourceKind: isSecret ? "Secret" : "Config",
      resourceName: item.name,
      resourceDetails: `ID: ${item.id}`,
      hostAlias: hostId,
      description: `Permanently deletes this ${isSecret ? "secret" : "config"} from the swarm manager. Services referencing it will fail if restarted.`,
    });
    if (!confirmed) return;
    if (isSecret) void secretRemove(hostId, item.name);
    else void configRemove(hostId, item.name);
  };

  const items =
    tab === "secrets"
      ? (swarm?.secrets ?? []).map((s) => ({ id: String(s.ID ?? s.Name ?? "?"), name: String(s.Name ?? "?") }))
      : (swarm?.configs ?? []).map((c) => ({ id: String(c.ID ?? c.Name ?? "?"), name: String(c.Name ?? "?") }));

  return (
    <div className="rounded-lg border border-border p-2.5">
      <div className="flex items-center gap-1">
        {(["secrets", "configs"] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            aria-pressed={tab === t}
            className={
              tab === t
                ? "h-7 cursor-pointer rounded-md bg-accent px-2 text-xs font-medium text-foreground"
                : "h-7 cursor-pointer rounded-md px-2 text-xs text-muted-foreground hover:bg-accent/60 hover:text-foreground"
            }
          >
            {t === "secrets" ? "Secrets" : "Configs"}
          </button>
        ))}
        <button
          type="button"
          onClick={() => void refreshSwarmSecrets(hostId)}
          title="Refresh secrets and configs"
          className="ml-auto flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-accent/60 hover:text-foreground"
        >
          <HugeiconsIcon icon={Refresh01Icon} size={13} strokeWidth={1.75} />
        </button>
      </div>
      {items.length === 0 ? (
        <div className="py-2 text-center text-xs text-muted-foreground">
          No {tab} on this swarm.
        </div>
      ) : (
        <div className="mt-1.5 flex flex-col gap-0.5">
          {items.map((item) => (
            <div
              key={item.id}
              className="group flex h-7 items-center gap-1.5 rounded-md px-2 hover:bg-accent/60"
            >
              <span className="min-w-0 flex-1 truncate font-mono text-xs">
                {item.name}
              </span>
              <button
                type="button"
                aria-label={`Remove ${tab === "secrets" ? "secret" : "config"} ${item.name}`}
                onClick={() => void handleRemove(item)}
                className="hidden size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-destructive group-hover:flex"
              >
                <HugeiconsIcon icon={Delete02Icon} size={13} strokeWidth={1.75} />
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="mt-2 flex flex-col gap-1.5 border-t border-border pt-2">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={tab === "secrets" ? "Secret name" : "Config name"}
          className="h-7 rounded-md border border-border bg-background px-2 font-mono text-xs outline-none placeholder:text-muted-foreground focus:border-ring"
        />
        {tab === "secrets" ? (
          <input
            type="password"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="Secret value (never stored)"
            autoComplete="off"
            onKeyDown={(e) => {
              if (e.key === "Enter") submit();
            }}
            className="h-7 rounded-md border border-border bg-background px-2 font-mono text-xs outline-none placeholder:text-muted-foreground focus:border-ring"
          />
        ) : (
          <input
            value={file}
            onChange={(e) => setFile(e.target.value)}
            placeholder="/path/on/host/to/file"
            onKeyDown={(e) => {
              if (e.key === "Enter") submit();
            }}
            className="h-7 rounded-md border border-border bg-background px-2 font-mono text-xs outline-none placeholder:text-muted-foreground focus:border-ring"
          />
        )}
        <button
          type="button"
          onClick={submit}
          disabled={
            tab === "secrets" ? !name.trim() || !value : !name.trim() || !file.trim()
          }
          className="h-8 cursor-pointer rounded-md bg-primary px-2.5 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
        >
          Create {tab === "secrets" ? "secret" : "config"}
        </button>
        <div className="text-[11px] text-muted-foreground">
          {tab === "secrets"
            ? "Values pipe straight into `docker secret create` and are never stored or logged."
            : "The file must live under the agent's authorized root on the host."}
        </div>
      </div>
    </div>
  );
}
