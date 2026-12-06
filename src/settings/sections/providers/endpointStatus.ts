import { hostOf } from "./apiPresets";

export type EndpointStatus = {
  text: string;
  tone: "muted" | "error";
};

export type CatalogSnapshot = {
  models: number;
  error: string | null;
};

const AUTH_RE = /\b(401|403)\b/;

export function endpointStatus(input: {
  baseURL: string;
  hasKey: boolean;
  entry?: CatalogSnapshot;
  loading: boolean;
}): EndpointStatus {
  const host = hostOf(input.baseURL);
  const { entry } = input;
  if (input.loading) return { text: `${host} · Checking…`, tone: "muted" };
  if (!entry) return { text: host, tone: "muted" };
  if (entry.error) {
    if (AUTH_RE.test(entry.error)) {
      return {
        text: input.hasKey ? "API key was rejected" : "No API key",
        tone: "error",
      };
    }
    return { text: "Couldn't reach endpoint", tone: "error" };
  }
  if (entry.models === 0) return { text: `${host} · No models listed`, tone: "muted" };
  return {
    text: `${host} · ${entry.models} ${entry.models === 1 ? "model" : "models"}`,
    tone: "muted",
  };
}

/** Model count of an OpenAI-style `/models` payload (`data`, `models` or a bare array). */
export function countModels(payload: unknown): number {
  const root = payload as { data?: unknown; models?: unknown } | null;
  const arr = Array.isArray(root?.data)
    ? root.data
    : Array.isArray(root?.models)
      ? root.models
      : Array.isArray(payload)
        ? payload
        : [];
  return arr.length;
}

/** Turns a catalog error into one sentence a person can act on. */
export function friendlyEndpointError(message: string): string {
  if (AUTH_RE.test(message)) return "Authentication failed. Check the API key.";
  if (/\b404\b/.test(message)) {
    return "Not found. Check the base URL, it usually ends in /v1.";
  }
  if (/\bHTTP \d{3}\b/.test(message)) return message;
  return `Couldn't reach the endpoint. ${message}`.trim();
}
