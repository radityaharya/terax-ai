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
import type { CustomEndpoint } from "@/modules/ai/config";
import {
  ArrowDown01Icon,
  CheckmarkCircle02Icon,
  Loading03Icon,
  ViewIcon,
  ViewOffIcon,
  AlertCircleIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useRef, useState } from "react";
import { SETTINGS_SCOPE } from "../../components/scope";
import { API_PRESETS, hostOf, isValidBaseUrl, type ApiPreset } from "./apiPresets";
import { Field, INPUT_CLASS, MONO_INPUT_CLASS, PresetTile } from "./Field";
import { ProviderLogo } from "./ProviderLogo";
import { type TestResult, testEndpoint } from "./testEndpoint";

const DEFAULT_CONTEXT = 128_000;

export type ApiProviderSubmit = {
  name: string;
  baseURL: string;
  contextLimit: number;
  /** Empty string removes the stored key. */
  apiKey: string;
};

type Props = {
  /** Present when editing. */
  endpoint?: CustomEndpoint;
  apiKey?: string | null;
  onSave: (value: ApiProviderSubmit) => Promise<void>;
  onClose: () => void;
};

type TestState =
  | { status: "idle" }
  | { status: "testing" }
  | { status: "done"; result: TestResult };

export function ApiProviderDialog({ endpoint, apiKey, onSave, onClose }: Props) {
  const editing = !!endpoint;
  const [presetId, setPresetId] = useState<ApiPreset["id"] | null>(
    editing ? null : "openai",
  );
  const initial = editing ? null : API_PRESETS[0];
  const [name, setName] = useState(endpoint?.name ?? initial?.label ?? "");
  const [baseURL, setBaseURL] = useState(
    endpoint?.baseURL ?? initial?.baseURL ?? "",
  );
  const [key, setKey] = useState(apiKey ?? "");
  const [context, setContext] = useState(
    String(endpoint?.contextLimit ?? DEFAULT_CONTEXT),
  );
  const [showKey, setShowKey] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [test, setTest] = useState<TestState>({ status: "idle" });
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const nameTouched = useRef(editing);
  const testRun = useRef(0);

  const urlOk = isValidBaseUrl(baseURL);
  const preset = API_PRESETS.find((p) => p.id === presetId) ?? null;

  const invalidateTest = () => {
    testRun.current++;
    setTest({ status: "idle" });
  };

  const pickPreset = (p: ApiPreset) => {
    setPresetId(p.id);
    setBaseURL(p.baseURL);
    if (!nameTouched.current) setName(p.id === "custom" ? "" : p.label);
    invalidateTest();
  };

  const runTest = async () => {
    const run = ++testRun.current;
    setTest({ status: "testing" });
    const result = await testEndpoint(baseURL, key.trim() || null);
    if (run !== testRun.current) return;
    setTest({ status: "done", result });
  };

  const submit = async () => {
    if (!urlOk || saving) return;
    const parsed = parseInt(context, 10);
    setSaving(true);
    setSaveError(null);
    try {
      await onSave({
        name: name.trim() || preset?.label.replace(/^Custom$/, "") || hostOf(baseURL),
        baseURL: baseURL.trim(),
        contextLimit:
          Number.isFinite(parsed) && parsed >= 1000
            ? parsed
            : (endpoint?.contextLimit ?? DEFAULT_CONTEXT),
        apiKey: key.trim(),
      });
      onClose();
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : String(e));
      setSaving(false);
    }
  };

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
            {editing ? "Edit provider" : "Add provider"}
          </DialogTitle>
          <DialogDescription className="text-[13px]">
            {editing
              ? "Changes apply to new requests right away."
              : "Pick a service, or use Custom for any OpenAI-compatible URL."}
          </DialogDescription>
        </DialogHeader>

        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          {!editing ? (
            <div className="grid grid-cols-3 gap-2">
              {API_PRESETS.map((p) => (
                <PresetTile
                  key={p.id}
                  selected={presetId === p.id}
                  onClick={() => pickPreset(p)}
                  label={p.label}
                  title={p.hint}
                  icon={<ProviderLogo baseURL={p.baseURL} size={14} />}
                />
              ))}
            </div>
          ) : null}

          <Field label="Name" htmlFor="provider-name">
            <Input
              id="provider-name"
              value={name}
              onChange={(e) => {
                nameTouched.current = true;
                setName(e.target.value);
              }}
              placeholder="OpenAI"
              spellCheck={false}
              autoComplete="off"
              className={INPUT_CLASS}
            />
          </Field>

          <Field
            label="Base URL"
            htmlFor="provider-url"
            helper={
              baseURL.trim() && !urlOk
                ? "Enter a full URL starting with http:// or https://."
                : "Models are listed from {Base URL}/models."
            }
          >
            <Input
              id="provider-url"
              value={baseURL}
              onChange={(e) => {
                setBaseURL(e.target.value);
                invalidateTest();
              }}
              placeholder="https://api.example.com/v1"
              spellCheck={false}
              autoComplete="off"
              aria-invalid={baseURL.trim() !== "" && !urlOk}
              className={MONO_INPUT_CLASS}
            />
          </Field>

          <Field
            label="API key"
            htmlFor="provider-key"
            optional
            helper={
              preset?.local
                ? "Local servers usually don't need a key. Stored in your OS keychain."
                : "Stored in your OS keychain."
            }
          >
            <div className="relative">
              <Input
                id="provider-key"
                type={showKey ? "text" : "password"}
                value={key}
                onChange={(e) => {
                  setKey(e.target.value);
                  invalidateTest();
                }}
                placeholder="Paste your API key"
                spellCheck={false}
                autoComplete="off"
                className={cn(MONO_INPUT_CLASS, "pr-9")}
              />
              <button
                type="button"
                onClick={() => setShowKey((v) => !v)}
                aria-label={showKey ? "Hide API key" : "Show API key"}
                className="absolute top-1/2 right-1.5 grid size-6 -translate-y-1/2 place-items-center rounded text-muted-foreground transition-colors hover:text-foreground"
              >
                <HugeiconsIcon
                  icon={showKey ? ViewOffIcon : ViewIcon}
                  size={14}
                  strokeWidth={1.75}
                />
              </button>
            </div>
          </Field>

          <div className="flex flex-col gap-3">
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              aria-expanded={showAdvanced}
              className="flex w-fit items-center gap-1 text-[12px] text-muted-foreground transition-colors hover:text-foreground"
            >
              <HugeiconsIcon
                icon={ArrowDown01Icon}
                size={12}
                strokeWidth={2}
                className={cn(
                  "transition-transform",
                  !showAdvanced && "-rotate-90",
                )}
              />
              Advanced
            </button>
            {showAdvanced ? (
              <Field
                label="Context window"
                htmlFor="provider-context"
                helper="Tokens. Used only when the provider doesn't report a limit."
              >
                <Input
                  id="provider-context"
                  inputMode="numeric"
                  value={context}
                  onChange={(e) => setContext(e.target.value)}
                  placeholder="128000"
                  spellCheck={false}
                  className={cn(MONO_INPUT_CLASS, "w-40")}
                />
              </Field>
            ) : null}
          </div>

          {saveError ? (
            <p className="text-[12px] text-destructive">{saveError}</p>
          ) : null}

          <DialogFooter className="items-center sm:justify-between">
            <div className="flex min-w-0 items-center gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => void runTest()}
                disabled={!urlOk || test.status === "testing"}
              >
                Test connection
              </Button>
              <TestStatus state={test} />
            </div>
            <div className="flex items-center justify-end gap-2">
              <Button type="button" variant="ghost" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={!urlOk || saving}>
                Save
              </Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function TestStatus({ state }: { state: TestState }) {
  if (state.status === "idle") return null;
  if (state.status === "testing") {
    return (
      <span className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
        <HugeiconsIcon
          icon={Loading03Icon}
          size={13}
          strokeWidth={2}
          className="animate-spin"
        />
        Testing…
      </span>
    );
  }
  const { result } = state;
  if (result.ok) {
    return (
      <span className="flex min-w-0 items-center gap-1.5 text-[12px] text-foreground">
        <HugeiconsIcon
          icon={CheckmarkCircle02Icon}
          size={14}
          strokeWidth={2}
          className="shrink-0"
        />
        <span className="truncate">
          Connected · {result.models}{" "}
          {result.models === 1 ? "model" : "models"}
        </span>
      </span>
    );
  }
  return (
    <span
      className="flex min-w-0 items-center gap-1.5 text-[12px] text-destructive"
      title={result.error}
    >
      <HugeiconsIcon
        icon={AlertCircleIcon}
        size={14}
        strokeWidth={2}
        className="shrink-0"
      />
      <span className="line-clamp-2">{result.error}</span>
    </span>
  );
}
