import { getDb } from "@/db";
import { conversationIdParam, sendMessageRequest } from "@/lib/chat/contracts";
import { sendMessage } from "@/server/chat/service";
import { NotFoundError } from "@/server/errors";
import { handleRoute, parseJsonBody } from "@/server/http";

/**
 * POST /api/conversations/:conversationId/messages { clientMessageId, text }
 * -> { userMessage, botMessage, duplicate }
 */
export async function POST(
  request: Request,
  ctx: RouteContext<"/api/conversations/[conversationId]/messages">,
) {
  return handleRoute("POST /api/conversations/:id/messages", async () => {
    const id = conversationIdParam.safeParse((await ctx.params).conversationId);
    if (!id.success) throw new NotFoundError("Conversation");

    const input = await parseJsonBody(request, sendMessageRequest);
    const result = await sendMessage(getDb(), id.data, input);
    return Response.json(result, { status: result.duplicate ? 200 : 201 });
  });
}
