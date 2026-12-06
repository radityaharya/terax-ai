export type ApiPresetId =
  | "openai"
  | "anthropic"
  | "openrouter"
  | "groq"
  | "google"
  | "xai"
  | "cerebras"
  | "ollama"
  | "lmstudio"
  | "custom";

export type ApiPreset = {
  id: ApiPresetId;
  label: string;
  baseURL: string;
  /** Secondary line on the picker tile. */
  hint: string;
  /** Local servers usually need no key. */
  local?: boolean;
};

export const API_PRESETS: readonly ApiPreset[] = [
  {
    id: "openai",
    label: "OpenAI",
    baseURL: "https://api.openai.com/v1",
    hint: "api.openai.com",
  },
  {
    id: "anthropic",
    label: "Anthropic",
    baseURL: "https://api.anthropic.com/v1",
    hint: "api.anthropic.com",
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    baseURL: "https://openrouter.ai/api/v1",
    hint: "openrouter.ai",
  },
  {
    id: "groq",
    label: "Groq",
    baseURL: "https://api.groq.com/openai/v1",
    hint: "api.groq.com",
  },
  {
    id: "google",
    label: "Google",
    baseURL: "https://generativelanguage.googleapis.com/v1beta/openai",
    hint: "Gemini API",
  },
  {
    id: "xai",
    label: "xAI",
    baseURL: "https://api.x.ai/v1",
    hint: "api.x.ai",
  },
  {
    id: "cerebras",
    label: "Cerebras",
    baseURL: "https://api.cerebras.ai/v1",
    hint: "api.cerebras.ai",
  },
  {
    id: "ollama",
    label: "Ollama",
    baseURL: "http://localhost:11434/v1",
    hint: "Local",
    local: true,
  },
  {
    id: "lmstudio",
    label: "LM Studio",
    baseURL: "http://localhost:1234/v1",
    hint: "Local",
    local: true,
  },
  {
    id: "custom",
    label: "Custom",
    baseURL: "",
    hint: "Any OpenAI-compatible URL",
  },
];

export function hostOf(url: string): string {
  try {
    return new URL(url.trim()).host;
  } catch {
    return url.trim();
  }
}

export function isValidBaseUrl(value: string): boolean {
  try {
    const u = new URL(value.trim());
    return (u.protocol === "http:" || u.protocol === "https:") && !!u.host;
  } catch {
    return false;
  }
}
