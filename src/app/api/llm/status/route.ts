import { connection } from "next/server";

import { getEnv } from "@/env";
import type { LlmStatus } from "@/lib/chat/contracts";
import { handleRoute } from "@/server/http";

/** GET /api/llm/status -> which model the bot uses and whether the server has its own key (never the key). */
export async function GET() {
  await connection();
  return handleRoute("GET /api/llm/status", async () => {
    const env = getEnv();
    const status: LlmStatus = { model: env.OPENROUTER_MODEL, serverKeyConfigured: Boolean(env.OPENROUTER_API_KEY) };
    return Response.json(status);
  });
}
