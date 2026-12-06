import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { type AcpAgentConfig, acpAgentsStore, useAcpAgents } from "@/modules/acp/config";
import {
  type CustomEndpoint,
  DEFAULT_COMPAT_ENDPOINT_NAME,
  endpointIdForSelection,
} from "@/modules/ai/config";
import { useEndpointCatalog } from "@/modules/ai/lib/endpointCatalog";
import {
  clearCustomEndpointKey,
  type CustomEndpointKeys,
  getAllCustomEndpointKeys,
  setCustomEndpointKey,
} from "@/modules/ai/lib/keyring";
import { useChatStore } from "@/modules/ai/store/chatStore";
import { usePreferencesStore } from "@/modules/settings/preferences";
import {
  emitKeysChanged,
  setAutocompleteEndpointId,
  setAutocompleteModelId,
  setCustomEndpoints,
} from "@/modules/settings/store";
import { Add01Icon, ArrowDown01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useState } from "react";
import { SectionHeader } from "../components/SectionHeader";
import { SettingsGroup } from "../components/SettingRow";
import { AcpAgentDialog } from "./providers/AcpAgentDialog";
import {
  ApiProviderDialog,
  type ApiProviderSubmit,
} from "./providers/ApiProviderDialog";
import { ConfirmRemoveDialog } from "./providers/ConfirmRemoveDialog";
import { DefaultsGroup } from "./providers/DefaultsGroup";
import { endpointStatus } from "./providers/endpointStatus";
import {
  AcpAgentRow,
  ApiProviderRow,
  EmptyGroup,
} from "./providers/ProviderRows";

type ApiDialog = { mode: "add" } | { mode: "edit"; id: string } | null;
type AcpDialog = { mode: "add" } | { mode: "edit"; id: string } | null;
type Removal =
  | { kind: "api"; endpoint: CustomEndpoint }
  | { kind: "acp"; agent: AcpAgentConfig }
  | null;

const endpointLabel = (ep: CustomEndpoint) =>
  ep.name || ep.baseURL || DEFAULT_COMPAT_ENDPOINT_NAME;

export function ModelsSection() {
  const endpoints = usePreferencesStore((s) => s.customEndpoints);
  const agents = useAcpAgents();
  const catalog = useEndpointCatalog((s) => s.entries);
  const loading = useEndpointCatalog((s) => s.loading);
  const loadCatalog = useEndpointCatalog((s) => s.load);
  const [epKeys, setEpKeys] = useState<CustomEndpointKeys>({});
  const [apiDialog, setApiDialog] = useState<ApiDialog>(null);
  const [acpDialog, setAcpDialog] = useState<AcpDialog>(null);
  const [removal, setRemoval] = useState<Removal>(null);

  useEffect(() => {
    void getAllCustomEndpointKeys(endpoints).then(setEpKeys);
  }, [endpoints]);

  useEffect(() => {
    for (const ep of endpoints) {
      void loadCatalog(ep, epKeys[ep.id] ?? null);
    }
  }, [endpoints, epKeys, loadCatalog]);

  const saveEndpoint = async (id: string | null, v: ApiProviderSubmit) => {
    const endpointId = id ?? crypto.randomUUID().slice(0, 8);
    const existing = endpoints.find((e) => e.id === endpointId);
    const next: CustomEndpoint = {
      id: endpointId,
      name: v.name,
      baseURL: v.baseURL,
      contextLimit: v.contextLimit,
    };
    const previousKey = epKeys[endpointId] ?? null;
    if (v.apiKey) {
      if (v.apiKey !== previousKey) {
        await setCustomEndpointKey(endpointId, v.apiKey);
        await emitKeysChanged();
      }
    } else if (previousKey) {
      await clearCustomEndpointKey(endpointId);
      await emitKeysChanged();
    }
    setEpKeys((prev) => ({ ...prev, [endpointId]: v.apiKey || null }));
    await setCustomEndpoints(
      existing
        ? endpoints.map((e) => (e.id === endpointId ? next : e))
        : [...endpoints, next],
    );
    void loadCatalog(next, v.apiKey || null, true);
  };

  const removeEndpoint = async (id: string) => {
    await clearCustomEndpointKey(id);
    setEpKeys((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    const { selectedModelId, setSelectedModelId } = useChatStore.getState();
    if (endpointIdForSelection(selectedModelId) === id) {
      setSelectedModelId("");
    }
    const prefs = usePreferencesStore.getState();
    if (prefs.autocompleteEndpointId === id) {
      void setAutocompleteEndpointId("");
      void setAutocompleteModelId("");
    }
    await setCustomEndpoints(endpoints.filter((e) => e.id !== id));
  };

  const editingEndpoint =
    apiDialog?.mode === "edit"
      ? endpoints.find((e) => e.id === apiDialog.id)
      : undefined;
  const editingAgent =
    acpDialog?.mode === "edit"
      ? agents.find((a) => a.id === acpDialog.id)
      : undefined;

  const openAddApi = () => setApiDialog({ mode: "add" });
  const openAddAcp = () => setAcpDialog({ mode: "add" });

  return (
    <div className="flex flex-col gap-7">
      <SectionHeader
        title="Providers"
        description="Connect model APIs or local coding agents. Keys are stored in your OS keychain."
        action={
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button className="gap-1.5 text-[13px]">
                <HugeiconsIcon icon={Add01Icon} size={14} strokeWidth={2} />
                Add provider
                <HugeiconsIcon
                  icon={ArrowDown01Icon}
                  size={12}
                  strokeWidth={2}
                  className="opacity-70"
                />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-56 rounded-lg p-1">
              <DropdownMenuItem
                className="flex-col items-start gap-0 rounded-md px-2.5 py-1.5"
                onSelect={openAddApi}
              >
                <span className="text-[13px]">API provider</span>
                <span className="text-[12px] font-normal text-muted-foreground">
                  OpenAI, OpenRouter, Ollama, any compatible URL
                </span>
              </DropdownMenuItem>
              <DropdownMenuItem
                className="flex-col items-start gap-0 rounded-md px-2.5 py-1.5"
                onSelect={openAddAcp}
              >
                <span className="text-[13px]">Coding agent</span>
                <span className="text-[12px] font-normal text-muted-foreground">
                  Claude Code, Codex, Gemini CLI, OpenCode
                </span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        }
      />

      <SettingsGroup title="API providers">
        {endpoints.length === 0 ? (
          <EmptyGroup
            text="Connect OpenAI, Anthropic, OpenRouter or a local server like Ollama to chat with models."
            actionLabel="Add provider"
            onAction={openAddApi}
          />
        ) : (
          endpoints.map((ep) => (
            <ApiProviderRow
              key={ep.id}
              endpoint={ep}
              testing={!!loading[ep.id]}
              status={endpointStatus({
                baseURL: ep.baseURL,
                hasKey: !!epKeys[ep.id],
                loading: !!loading[ep.id],
                entry: catalog[ep.id]
                  ? {
                      models: catalog[ep.id].models.length,
                      error: catalog[ep.id].error,
                    }
                  : undefined,
              })}
              onEdit={() => setApiDialog({ mode: "edit", id: ep.id })}
              onTest={() =>
                void loadCatalog(ep, epKeys[ep.id] ?? null, true)
              }
              onRemove={() => setRemoval({ kind: "api", endpoint: ep })}
            />
          ))
        )}
      </SettingsGroup>

      <SettingsGroup title="Coding agents (ACP)">
        {agents.length === 0 ? (
          <EmptyGroup
            text="Run local agents like Claude Code, Codex, Gemini CLI or OpenCode over the Agent Client Protocol."
            actionLabel="Add agent"
            onAction={openAddAcp}
          />
        ) : (
          agents.map((agent) => (
            <AcpAgentRow
              key={agent.id}
              agent={agent}
              onToggle={(enabled) =>
                acpAgentsStore.getState().update(agent.id, { enabled })
              }
              onEdit={() => setAcpDialog({ mode: "edit", id: agent.id })}
              onRemove={() => setRemoval({ kind: "acp", agent })}
            />
          ))
        )}
      </SettingsGroup>

      {endpoints.length > 0 || agents.length > 0 ? <DefaultsGroup /> : null}

      {apiDialog && (apiDialog.mode === "add" || editingEndpoint) ? (
        <ApiProviderDialog
          key={editingEndpoint?.id ?? "new"}
          endpoint={editingEndpoint}
          apiKey={editingEndpoint ? (epKeys[editingEndpoint.id] ?? null) : null}
          onSave={(v) => saveEndpoint(editingEndpoint?.id ?? null, v)}
          onClose={() => setApiDialog(null)}
        />
      ) : null}

      {acpDialog && (acpDialog.mode === "add" || editingAgent) ? (
        <AcpAgentDialog
          key={editingAgent?.id ?? "new"}
          agent={editingAgent}
          onSave={(v) => {
            const store = acpAgentsStore.getState();
            if (editingAgent) store.update(editingAgent.id, v);
            else store.add({ ...v, enabled: true });
          }}
          onClose={() => setAcpDialog(null)}
        />
      ) : null}

      {removal ? (
        <ConfirmRemoveDialog
          title={
            removal.kind === "api"
              ? `Remove ${endpointLabel(removal.endpoint)}?`
              : `Remove ${removal.agent.name || removal.agent.command}?`
          }
          description={
            removal.kind === "api"
              ? "Its API key is deleted from your keychain. Chats already saved are kept."
              : "The agent is removed from Terax. The program itself is not uninstalled."
          }
          onCancel={() => setRemoval(null)}
          onConfirm={() => {
            if (removal.kind === "api") void removeEndpoint(removal.endpoint.id);
            else acpAgentsStore.getState().remove(removal.agent.id);
            setRemoval(null);
          }}
        />
      ) : null}
    </div>
  );
}
