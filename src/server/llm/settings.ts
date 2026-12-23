import { getEnv } from "@/env";
import { OPENROUTER_KEY_HEADER } from "@/lib/chat/contracts";

const MAX_KEY_LENGTH = 300;

/**
 * Which key and model to use for this request: the browser's own key (BYOK)
 * when it sends one, otherwise the server's optional key from the environment.
 */
export function llmSettingsFor(request: Request): { apiKey: string | null; model: string; keySource: "browser" | "server" | "none" } {
  const env = getEnv();
  const browserKey = request.headers.get(OPENROUTER_KEY_HEADER)?.trim();
  if (browserKey && browserKey.length <= MAX_KEY_LENGTH) {
    return { apiKey: browserKey, model: env.OPENROUTER_MODEL, keySource: "browser" };
  }
  if (env.OPENROUTER_API_KEY) {
    return { apiKey: env.OPENROUTER_API_KEY, model: env.OPENROUTER_MODEL, keySource: "server" };
  }
  return { apiKey: null, model: env.OPENROUTER_MODEL, keySource: "none" };
}
