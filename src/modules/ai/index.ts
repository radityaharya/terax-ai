export {
  AgentPanel,
  AgentRunBridge,
  SelectionAskAi,
} from "./components/lazy";
export {
  AGENT_MAX_SIZE,
  AGENT_MIN_WIDTH,
  useAgentPanel,
} from "./hooks/useAgentPanel";
export { useAiBootstrap } from "./hooks/useAiBootstrap";
export { useSelectionAskAi } from "./hooks/useSelectionAskAi";
export { useAiLiveBridge } from "./lib/useAiLiveBridge";
export { LocalAgentNotificationsBridge } from "./components/LocalAgentNotificationsBridge";
export {
  clearCustomEndpointKey,
  getAllCustomEndpointKeys,
  getCustomEndpointKey,
  hasConfiguredEndpoint,
  setCustomEndpointKey,
  type CustomEndpointKeys,
} from "./lib/keyring";
export {
  getActiveEndpointKey,
  hasKeyForModel,
  useChatStore,
  type AgentMeta,
  type AgentRunStatus,
} from "./store/chatStore";
// Heavy chat runtime (@ai-sdk/react + ai SDK) is intentionally NOT re-exported
// here: this barrel is eagerly imported by App, and a static re-export would
// pull the whole SDK into the startup graph. Import from ./store/chatRuntime.
