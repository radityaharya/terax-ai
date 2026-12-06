import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useStore } from "zustand";
import {
  type AcpAgentConfig,
  acpAgentsStore,
  useAcpAgents,
} from "@/modules/acp/config";
import {
  acpAgentIdForSelection,
  acpModelId,
  hasConfiguredAcpAgent,
  isAcpModelId,
  isEnabledAcpAgent,
} from "@/modules/acp/modelId";
import { firePendingReviewForSession } from "@/modules/agents/lib/review";
import { usePreferencesStore } from "@/modules/settings/preferences";
import { onKeysChanged } from "@/modules/settings/store";
import {
  type CustomEndpoint,
  endpointConfigured,
  parseModelSelectionKey,
} from "../config";
import {
  getAllCustomEndpointKeys,
  hasConfiguredEndpoint,
} from "../lib/keyring";
import { useAgentsStore } from "../store/agentsStore";
import { useChatStore } from "../store/chatStore";
import { useSnippetsStore } from "../store/snippetsStore";

export function computeHasComposer(
  customEndpoints: readonly CustomEndpoint[],
  acpAgents: readonly AcpAgentConfig[],
): boolean {
  return (
    hasConfiguredEndpoint(customEndpoints) || hasConfiguredAcpAgent(acpAgents)
  );
}

export function resolveDefaultSelection(opts: {
  prefDefaultModel: string;
  currentSelectedModelId: string;
  customEndpoints: readonly CustomEndpoint[];
  acpAgents: readonly AcpAgentConfig[];
}): string | null {
  const {
    prefDefaultModel,
    currentSelectedModelId,
    customEndpoints,
    acpAgents,
  } = opts;
  const enabledAgents = acpAgents.filter(isEnabledAcpAgent);

  if (isAcpModelId(prefDefaultModel)) {
    const agentId = acpAgentIdForSelection(prefDefaultModel);
    if (agentId && enabledAgents.some((a) => a.id === agentId)) {
      return currentSelectedModelId === prefDefaultModel
        ? null
        : prefDefaultModel;
    }
  }

  const parsed = parseModelSelectionKey(prefDefaultModel);
  if (parsed) {
    const configured = customEndpoints.filter(endpointConfigured);
    if (configured.some((e) => e.id === parsed.endpointId)) {
      return currentSelectedModelId === prefDefaultModel
        ? null
        : prefDefaultModel;
    }
  }

  if (
    !currentSelectedModelId &&
    !hasConfiguredEndpoint(customEndpoints) &&
    enabledAgents.length > 0
  ) {
    return acpModelId(enabledAgents[0].id);
  }

  return null;
}

/**
 * Startup wiring for the AI subsystem: loads endpoint keys (and keeps them in
 * sync), hydrates the preference store and mirrors the default model, hydrates
 * chat/agents/snippets stores, and fires any pending review for the active
 * session. Returns the two derived flags the shell needs.
 */
export function useAiBootstrap(): {
  hasComposer: boolean;
  keysLoaded: boolean;
} {
  const setCustomEndpointKeys = useChatStore((s) => s.setCustomEndpointKeys);
  const setSelectedModelId = useChatStore((s) => s.setSelectedModelId);
  const activeSessionId = useChatStore((s) => s.activeSessionId);
  const hydrateSessions = useChatStore((s) => s.hydrateSessions);

  useEffect(() => {
    if (activeSessionId) firePendingReviewForSession(activeSessionId);
  }, [activeSessionId]);

  const customEndpoints = usePreferencesStore((s) => s.customEndpoints);
  const acpAgents = useAcpAgents();
  const acpHydrated = useStore(acpAgentsStore, (s) => s.hydrated);
  const hasComposer = computeHasComposer(customEndpoints, acpAgents);

  const prefsHydrated = usePreferencesStore((s) => s.hydrated);
  const [keysLoaded, setKeysLoaded] = useState(false);
  useEffect(() => {
    let alive = true;
    const reload = () => {
      if (!prefsHydrated) return;
      void getAllCustomEndpointKeys(
        usePreferencesStore.getState().customEndpoints,
      ).then((epKeys) => {
        if (!alive) return;
        setCustomEndpointKeys(epKeys);
        setKeysLoaded(true);
      });
    };
    reload();
    const unlistenP = onKeysChanged(reload);
    return () => {
      alive = false;
      void unlistenP.then((fn) => fn());
    };
  }, [setCustomEndpointKeys, prefsHydrated]);

  // Hydrate the cross-window preference store and mirror the default model
  // into chatStore so the dropdown reflects what the user picked in Settings.
  const initPrefs = usePreferencesStore((s) => s.init);
  const prefDefaultModel = usePreferencesStore((s) => s.defaultModelId);
  useEffect(() => {
    void initPrefs();
  }, [initPrefs]);
  useEffect(() => {
    if (!prefsHydrated && !acpHydrated) return;
    const next = resolveDefaultSelection({
      prefDefaultModel,
      currentSelectedModelId: useChatStore.getState().selectedModelId,
      customEndpoints,
      acpAgents,
    });
    if (next) setSelectedModelId(next);
  }, [
    prefsHydrated,
    acpHydrated,
    prefDefaultModel,
    customEndpoints,
    acpAgents,
    setSelectedModelId,
  ]);

  useEffect(() => {
    void hydrateSessions().catch((error: unknown) => {
      toast.error("Could not load chat history", {
        id: "chat-history-load",
        description: String(error),
      });
    });
    void useAgentsStore.getState().hydrate();
    void useSnippetsStore.getState().hydrate();
  }, [hydrateSessions]);

  return { hasComposer, keysLoaded };
}
