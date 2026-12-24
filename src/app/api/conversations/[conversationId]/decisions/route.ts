import { connection } from "next/server";

import { getDb } from "@/db";
import { conversationIdParam } from "@/lib/chat/contracts";
import { listDecisions } from "@/server/admin/queries";
import { NotFoundError } from "@/server/errors";
import { handleRoute } from "@/server/http";

/**
 * GET /api/conversations/:conversationId/decisions
 * -> { decisions }: why the bot sent each reply (intent, action, what it
 * saved, every LLM call with model, latency, tokens, cost and errors).
 */
export async function GET(
  _request: Request,
  ctx: RouteContext<"/api/conversations/[conversationId]/decisions">,
) {
  await connection();
  return handleRoute("GET /api/conversations/:id/decisions", async () => {
    const id = conversationIdParam.safeParse((await ctx.params).conversationId);
    if (!id.success) throw new NotFoundError("Conversation");

    const decisions = await listDecisions(getDb(), id.data);
    return Response.json({ decisions });
  });
}
