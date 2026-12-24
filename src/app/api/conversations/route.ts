import { connection } from "next/server";

import { getDb } from "@/db";
import { listConversationsQuery, startConversationRequest } from "@/lib/chat/contracts";
import { listConversations, startConversation } from "@/server/chat/service";
import { ValidationError } from "@/server/errors";
import { handleRoute, parseJsonBody } from "@/server/http";

/** GET /api/conversations?limit=50 -> most recent conversations first */
export async function GET(request: Request) {
  await connection(); // run per request, never prerendered (Cache Components)
  return handleRoute("GET /api/conversations", async () => {
    const query = listConversationsQuery.safeParse(
      Object.fromEntries(new URL(request.url).searchParams),
    );
    if (!query.success) throw new ValidationError("limit must be a whole number from 1 to 100");

    const conversations = await listConversations(getDb(), query.data.limit);
    return Response.json({ conversations });
  });
}

/**
 * POST /api/conversations { phone } -> the chat for that phone number:
 * 201 with a new empty chat, or 200 with the person's existing chat.
 */
export async function POST(request: Request) {
  return handleRoute("POST /api/conversations", async () => {
    const { phone } = await parseJsonBody(request, startConversationRequest);
    const { conversation, created } = await startConversation(getDb(), phone);
    return Response.json({ conversation }, { status: created ? 201 : 200 });
  });
}
