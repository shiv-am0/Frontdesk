import { connection } from "next/server";

import { getDb } from "@/db";
import { conversationIdParam } from "@/lib/chat/contracts";
import { getConversation } from "@/server/chat/service";
import { NotFoundError } from "@/server/errors";
import { handleRoute } from "@/server/http";

/** GET /api/conversations/:conversationId -> contact + all messages */
export async function GET(
  _request: Request,
  ctx: RouteContext<"/api/conversations/[conversationId]">,
) {
  await connection();
  return handleRoute("GET /api/conversations/:id", async () => {
    const id = conversationIdParam.safeParse((await ctx.params).conversationId);
    // A malformed id can't exist, so it is "not found" rather than a DB error.
    if (!id.success) throw new NotFoundError("Conversation");

    const conversation = await getConversation(getDb(), id.data);
    return Response.json({ conversation });
  });
}
