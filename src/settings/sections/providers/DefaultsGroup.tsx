import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import {
  type CustomEndpoint,
  type EndpointModel,
  endpointConfigured,
  endpointIdForSelection,
  modelIdForSelection,
  modelSelectionKey,
} from "@/modules/ai/config";
import { useEndpointCatalog } from "@/modules/ai/lib/endpointCatalog";
import { pushRecentModel } from "@/modules/ai/lib/modelPrefs";
import { useChatStore } from "@/modules/ai/store/chatStore";
import { usePreferencesStore } from "@/modules/settings/preferences";
import {
  type AutocompleteTrigger,
  setAutocompleteEnabled,
  setAutocompleteEndpointId,
  setAutocompleteModelId,
  setAutocompleteTrigger,
  setDefaultModel,
} from "@/modules/settings/store";
import { ArrowDown01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect } from "react";
import { ProviderIcon } from "../../components/ProviderIcon";
import { SettingRow, SettingsGroup } from "../../components/SettingRow";

const NO_MODEL = "No model selected";

function ModelPricingLine({ model }: { model: EndpointModel }) {
  if (!model.pricing) return null;
  return (
    <span className="text-[10px] text-muted-foreground">
      ${model.pricing.input}/M in · ${model.pricing.output}/M out
    </span>
  );
}

export function DefaultsGroup() {
  const endpoints = usePreferencesStore((s) => s.customEndpoints);
  const catalog = useEndpointCatalog((s) => s.entries);
  const configured = endpoints.filter(endpointConfigured);

  return (
    <SettingsGroup title="Defaults">
      {configured.length === 0 ? (
        <div className="px-4 py-3 text-[13px] text-muted-foreground">
          Add an API provider to choose a default chat model and enable
          autocomplete.
        </div>
      ) : (
        <>
          <ChatModelRow endpoints={endpoints} catalog={catalog} />
          <AutocompleteRows endpoints={endpoints} catalog={catalog} />
        </>
      )}
    </SettingsGroup>
  );
}

type Catalog = ReturnType<typeof useEndpointCatalog.getState>["entries"];

function ChatModelRow({
  endpoints,
  catalog,
}: {
  endpoints: CustomEndpoint[];
  catalog: Catalog;
}) {
  const defaultModel = usePreferencesStore((s) => s.defaultModelId);
  const setSelected = useChatStore((s) => s.setSelectedModelId);
  const configured = endpoints.filter(endpointConfigured);
  const defaultEndpointId = endpointIdForSelection(defaultModel);
  const selectedModel = modelIdForSelection(defaultModel);
  const defaultEndpointExists = endpoints.some(
    (e) => e.id === defaultEndpointId,
  );
  const label =
    defaultEndpointExists && selectedModel ? selectedModel : NO_MODEL;

  // Auto-select the first model of the first configured endpoint so the main
  // window has a usable default without a manual pick.
  useEffect(() => {
    if (label !== NO_MODEL) return;
    const first = configured[0];
    if (!first) return;
    const model = (catalog[first.id]?.models ?? [])[0];
    if (!model) return;
    const id = modelSelectionKey(first.id, model.id);
    void setDefaultModel(id);
    setSelected(id);
  }, [label, configured, catalog, setSelected]);

  const pick = async (ep: CustomEndpoint, model: EndpointModel) => {
    const id = modelSelectionKey(ep.id, model.id);
    await setDefaultModel(id);
    setSelected(id);
    await pushRecentModel(id);
  };

  return (
    <SettingRow
      title="Default chat model"
      description="Used for new chats. You can switch per chat from the input bar."
    >
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="outline"
            className="h-8 w-64 justify-between gap-2 px-2.5 text-[12px]"
          >
            <span className="flex items-center gap-2 truncate">
              <ProviderIcon size={13} />
              <span className="truncate">{label}</span>
            </span>
            <HugeiconsIcon
              icon={ArrowDown01Icon}
              size={11}
              strokeWidth={2}
              className="opacity-70"
            />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          side="bottom"
          sideOffset={6}
          collisionPadding={12}
          className="min-w-70 p-1"
        >
          <div className="max-h-72 overflow-y-auto overscroll-contain pr-1">
            {configured.map((ep) => {
              const models = catalog[ep.id]?.models ?? [];
              return (
                <div key={ep.id} className="px-1 pt-1.5 first:pt-1">
                  <div className="mb-0.5 flex items-center gap-1.5 px-2 text-[10px] font-medium tracking-wide text-muted-foreground uppercase">
                    <ProviderIcon size={11} />
                    <span>{ep.name || ep.baseURL}</span>
                  </div>
                  {models.length === 0 ? (
                    <p className="px-2 py-1 text-[10.5px] text-muted-foreground/70">
                      No models found.
                    </p>
                  ) : (
                    models.map((m) => (
                      <DropdownMenuItem
                        key={m.id}
                        onSelect={() => void pick(ep, m)}
                        className={cn(
                          "flex items-start gap-2 rounded-md text-[12px]",
                          modelSelectionKey(ep.id, m.id) === defaultModel &&
                            "bg-accent/50",
                        )}
                      >
                        <span className="flex flex-1 flex-col">
                          <span>{m.id}</span>
                          <ModelPricingLine model={m} />
                        </span>
                      </DropdownMenuItem>
                    ))
                  )}
                </div>
              );
            })}
          </div>
        </DropdownMenuContent>
      </DropdownMenu>
    </SettingRow>
  );
}

function AutocompleteRows({
  endpoints,
  catalog,
}: {
  endpoints: CustomEndpoint[];
  catalog: Catalog;
}) {
  const enabled = usePreferencesStore((s) => s.autocompleteEnabled);
  const trigger = usePreferencesStore((s) => s.autocompleteTrigger);
  const endpointId = usePreferencesStore((s) => s.autocompleteEndpointId);
  const modelId = usePreferencesStore((s) => s.autocompleteModelId);
  const currentEp = endpoints.find((e) => e.id === endpointId);
  const models = currentEp ? (catalog[currentEp.id]?.models ?? []) : [];

  const pickEndpoint = (id: string) => {
    void setAutocompleteEndpointId(id);
    void setAutocompleteModelId("");
  };

  return (
    <>
      <SettingRow
        title="Autocomplete"
        description="Inline AI completions in the code editor."
      >
        <Switch
          checked={enabled}
          onCheckedChange={(v) => void setAutocompleteEnabled(v)}
          aria-label="Enable autocomplete"
        />
      </SettingRow>

      {enabled ? (
        <>
          <SettingRow
            title="Autocomplete endpoint"
            description="Where completions are requested."
          >
            <Select value={endpointId} onValueChange={pickEndpoint}>
              <SelectTrigger className="h-8 w-64 text-[12px]">
                <SelectValue placeholder="Select an endpoint" />
              </SelectTrigger>
              <SelectContent>
                {endpoints.map((ep) => (
                  <SelectItem key={ep.id} value={ep.id}>
                    {ep.name || ep.baseURL || "Endpoint"}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </SettingRow>

          <SettingRow
            title="Autocomplete model"
            description="Model used for completions."
          >
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="outline"
                  disabled={!currentEp}
                  className="h-8 w-64 justify-between gap-2 px-2.5 text-[12px]"
                >
                  <span className="flex items-center gap-2 truncate">
                    <ProviderIcon size={12} />
                    <span className="truncate">{modelId || NO_MODEL}</span>
                  </span>
                  <HugeiconsIcon
                    icon={ArrowDown01Icon}
                    size={11}
                    strokeWidth={2}
                    className="opacity-70"
                  />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                collisionPadding={12}
                className="max-h-72 min-w-70 overflow-y-auto"
              >
                {models.length === 0 ? (
                  <p className="px-2 py-1.5 text-[10.5px] text-muted-foreground/70">
                    No models found.
                  </p>
                ) : (
                  models.map((m) => (
                    <DropdownMenuItem
                      key={m.id}
                      onSelect={() => void setAutocompleteModelId(m.id)}
                      className={cn(
                        "rounded-md text-[11.5px]",
                        m.id === modelId && "bg-accent/50",
                      )}
                    >
                      <span className="flex flex-col">
                        <span>{m.id}</span>
                        <ModelPricingLine model={m} />
                      </span>
                    </DropdownMenuItem>
                  ))
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </SettingRow>

          <SettingRow
            title="Autocomplete trigger"
            description="When completions appear."
          >
            <Select
              value={trigger}
              onValueChange={(v) =>
                void setAutocompleteTrigger(v as AutocompleteTrigger)
              }
            >
              <SelectTrigger className="h-8 w-64 text-[12px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="auto">Automatic (as you type)</SelectItem>
                <SelectItem value="manual">Manual (shortcut)</SelectItem>
              </SelectContent>
            </Select>
          </SettingRow>
        </>
      ) : null}
    </>
  );
}
