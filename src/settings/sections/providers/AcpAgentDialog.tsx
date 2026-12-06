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
import { cn } from "@/lib/utils";
import { AgentIcon } from "@/modules/agents/lib/agentIcon";
import { ACP_PRESETS, type AcpAgentConfig } from "@/modules/acp/config";
import { Add01Icon, Cancel01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useRef, useState } from "react";
import { SETTINGS_SCOPE } from "../../components/scope";
import { Field, INPUT_CLASS, MONO_INPUT_CLASS, PresetTile } from "./Field";
import { joinArgs, splitArgs } from "./shellArgs";

export type AcpAgentSubmit = Omit<AcpAgentConfig, "id" | "enabled">;

type Props = {
  agent?: AcpAgentConfig;
  onSave: (value: AcpAgentSubmit) => void;
  onClose: () => void;
};

type EnvRow = { key: string; value: string };

function toRows(env: Record<string, string>): EnvRow[] {
  return Object.entries(env).map(([key, value]) => ({ key, value }));
}

function fromRows(rows: EnvRow[]): Record<string, string> {
  const env: Record<string, string> = {};
  for (const r of rows) {
    const k = r.key.trim();
    if (k) env[k] = r.value;
  }
  return env;
}

export function AcpAgentDialog({ agent, onSave, onClose }: Props) {
  const editing = !!agent;
  const first = ACP_PRESETS[0];
  const [preset, setPreset] = useState<AcpAgentConfig["preset"] | null>(
    editing ? (agent.preset ?? "custom") : first.preset,
  );
  const [name, setName] = useState(agent?.name ?? first.name);
  const [command, setCommand] = useState(agent?.command ?? first.command);
  const [args, setArgs] = useState(joinArgs(agent?.args ?? first.args));
  const [env, setEnv] = useState<EnvRow[]>(toRows(agent?.env ?? {}));
  const [cwd, setCwd] = useState(agent?.cwd ?? "");
  const nameTouched = useRef(editing);

  const canSave = command.trim().length > 0;

  const pick = (p: (typeof ACP_PRESETS)[number]) => {
    setPreset(p.preset);
    setCommand(p.command);
    setArgs(joinArgs(p.args));
    if (!nameTouched.current) setName(p.name);
  };

  const setRow = (i: number, patch: Partial<EnvRow>) =>
    setEnv((rows) => rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  const submit = () => {
    if (!canSave) return;
    onSave({
      name: name.trim() || command.trim(),
      command: command.trim(),
      args: splitArgs(args),
      env: fromRows(env),
      cwd: cwd.trim() || null,
      preset: preset ?? "custom",
    });
    onClose();
  };

  const presetDescription = ACP_PRESETS.find((p) => p.preset === preset)
    ?.description;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        showCloseButton={false}
        className={cn(
          "max-h-[calc(100vh-2rem)] gap-5 overflow-y-auto rounded-xl p-5 sm:max-w-lg",
          SETTINGS_SCOPE,
        )}
      >
        <DialogHeader>
          <DialogTitle className="text-[15px] leading-snug">
            {editing ? "Edit agent" : "Add coding agent"}
          </DialogTitle>
          <DialogDescription className="text-[13px]">
            {presetDescription && !editing
              ? presetDescription
              : "Terax starts this command and talks to it over the Agent Client Protocol."}
          </DialogDescription>
        </DialogHeader>

        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          {!editing ? (
            <div className="grid grid-cols-3 gap-2">
              {ACP_PRESETS.map((p) => (
                <PresetTile
                  key={p.preset}
                  selected={preset === p.preset}
                  onClick={() => pick(p)}
                  label={p.preset === "custom" ? "Custom" : p.name}
                  icon={
                    <AgentIcon
                      agent={p.preset === "custom" ? "" : p.name}
                      size={14}
                    />
                  }
                />
              ))}
            </div>
          ) : null}

          <Field label="Name" htmlFor="acp-name">
            <Input
              id="acp-name"
              value={name}
              onChange={(e) => {
                nameTouched.current = true;
                setName(e.target.value);
              }}
              placeholder="Claude Code"
              spellCheck={false}
              autoComplete="off"
              className={INPUT_CLASS}
            />
          </Field>

          <Field label="Command" htmlFor="acp-command">
            <Input
              id="acp-command"
              value={command}
              onChange={(e) => setCommand(e.target.value)}
              placeholder="npx"
              spellCheck={false}
              autoComplete="off"
              className={MONO_INPUT_CLASS}
            />
          </Field>

          <Field
            label="Arguments"
            htmlFor="acp-args"
            optional
            helper='Separated by spaces. Use quotes for values with spaces, like "my folder".'
          >
            <Input
              id="acp-args"
              value={args}
              onChange={(e) => setArgs(e.target.value)}
              placeholder="-y @scope/package"
              spellCheck={false}
              autoComplete="off"
              className={MONO_INPUT_CLASS}
            />
          </Field>

          <Field
            label="Environment variables"
            optional
            helper="Passed to the agent process. Stored unencrypted in the app config, so keep secrets in your shell environment."
          >
            <div className="flex flex-col gap-2">
              {env.map((row, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: rows have no stable identity while typing
                <div key={i} className="flex items-center gap-2">
                  <Input
                    value={row.key}
                    onChange={(e) => setRow(i, { key: e.target.value })}
                    placeholder="NAME"
                    aria-label="Variable name"
                    spellCheck={false}
                    autoComplete="off"
                    className={cn(MONO_INPUT_CLASS, "w-40 shrink-0")}
                  />
                  <Input
                    value={row.value}
                    onChange={(e) => setRow(i, { value: e.target.value })}
                    placeholder="value"
                    aria-label="Variable value"
                    spellCheck={false}
                    autoComplete="off"
                    className={cn(MONO_INPUT_CLASS, "flex-1")}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label="Remove variable"
                    onClick={() =>
                      setEnv((rows) => rows.filter((_, j) => j !== i))
                    }
                    className="shrink-0 text-muted-foreground hover:text-destructive"
                  >
                    <HugeiconsIcon
                      icon={Cancel01Icon}
                      size={14}
                      strokeWidth={1.75}
                    />
                  </Button>
                </div>
              ))}
              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  setEnv((rows) => [...rows, { key: "", value: "" }])
                }
                className="w-fit gap-1.5 text-[13px]"
              >
                <HugeiconsIcon icon={Add01Icon} size={13} strokeWidth={2} />
                Add variable
              </Button>
            </div>
          </Field>

          <Field
            label="Working directory"
            htmlFor="acp-cwd"
            optional
            helper="Leave empty to use the current tab's folder."
          >
            <Input
              id="acp-cwd"
              value={cwd}
              onChange={(e) => setCwd(e.target.value)}
              placeholder="Current tab's folder"
              spellCheck={false}
              autoComplete="off"
              className={MONO_INPUT_CLASS}
            />
          </Field>

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!canSave}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
