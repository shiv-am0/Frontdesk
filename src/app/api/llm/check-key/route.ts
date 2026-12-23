import { OPENROUTER_KEY_HEADER, type KeyCheckResult } from "@/lib/chat/contracts";
import { handleRoute } from "@/server/http";
import { checkApiKey } from "@/server/llm/openrouter";

/**
 * POST /api/llm/check-key with header x-openrouter-key -> is this OpenRouter key usable?
 * POST (not GET) so the key travels in a header of a non-cacheable request.
 */
export async function POST(request: Request) {
  return handleRoute("POST /api/llm/check-key", async () => {
    const key = request.headers.get(OPENROUTER_KEY_HEADER)?.trim();
    const result: KeyCheckResult = key ? await checkApiKey(key) : { valid: false, reason: "missing" };
    return Response.json(result);
  });
}
