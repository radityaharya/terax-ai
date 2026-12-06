import { modelsUrl } from "@/modules/ai/config";
import { createProxyFetch } from "@/modules/ai/lib/proxyFetch";
import { countModels, friendlyEndpointError } from "./endpointStatus";

const proxyFetch = createProxyFetch({ allowPrivateNetwork: true });
const TIMEOUT_MS = 12_000;

export type TestResult =
  | { ok: true; models: number }
  | { ok: false; error: string };

/** Same request the model catalog makes, so a passing test means the models will load. */
export async function testEndpoint(
  baseURL: string,
  apiKey: string | null,
): Promise<TestResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await proxyFetch(modelsUrl(baseURL.trim()), {
      method: "GET",
      headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : undefined,
      signal: controller.signal,
    });
    if (!res.ok) {
      return {
        ok: false,
        error: friendlyEndpointError(
          `HTTP ${res.status} ${res.statusText}`.trim(),
        ),
      };
    }
    const payload = (await res.json().catch(() => null)) as unknown;
    return { ok: true, models: countModels(payload) };
  } catch (e) {
    if (controller.signal.aborted) {
      return { ok: false, error: "Timed out waiting for the endpoint." };
    }
    return {
      ok: false,
      error: friendlyEndpointError(e instanceof Error ? e.message : String(e)),
    };
  } finally {
    clearTimeout(timer);
  }
}
