import { getDb } from "@/db";
import { conversationIdParam, sendMessageRequest } from "@/lib/chat/contracts";
import { createTurnRunner, type BotTurn, type TurnRunner } from "@/server/chat/bot";
import { sendMessage } from "@/server/chat/service";
import { NotFoundError } from "@/server/errors";
import { handleRoute, parseJsonBody } from "@/server/http";
import { llmSettingsFor } from "@/server/llm/settings";

/**
 * Longest this route may run on Vercel, in seconds. A turn's own budget is
 * 40 s (src/server/chat/bot.ts); this stops a stuck request well before the
 * platform's 300 s limit.
 */
export const maxDuration = 60;

/**
 * POST /api/conversations/:conversationId/messages { clientMessageId, text }
 * Optional header x-openrouter-key: the browser's own OpenRouter key (BYOK).
 * -> { userMessage, botMessage, duplicate }
 */
export async function POST(
  request: Request,
  ctx: RouteContext<"/api/conversations/[conversationId]/messages">,
) {
  return handleRoute("POST /api/conversations/:id/messages", async (requestId) => {
    const id = conversationIdParam.safeParse((await ctx.params).conversationId);
    if (!id.success) throw new NotFoundError("Conversation");

    const input = await parseJsonBody(request, sendMessageRequest);
    const settings = llmSettingsFor(request);

    // Keep a reference to the turn so it can be logged after it is saved.
    let turn: BotTurn | undefined;
    const baseRunner = createTurnRunner(settings);
    const runTurn: TurnRunner = async (context, apply) => (turn = await baseRunner(context, apply));

    const result = await sendMessage(getDb(), id.data, input, runTurn);

    if (turn) logTurn(requestId, id.data, settings.keySource, turn);
    return Response.json(result, { status: result.duplicate ? 200 : 201 });
  });
}

function turnCost(turn: BotTurn): number | null {
  const costs = turn.llmCalls.map((call) => call.costUsd).filter((cost) => cost !== null);
  return costs.length === 0 ? null : costs.reduce((sum, cost) => sum + cost, 0);
}

/** One structured line per turn. No message text, no personal details, no key. */
function logTurn(requestId: string, conversationId: string, keySource: string, turn: BotTurn) {
  console.info(
    JSON.stringify({
      event: "chat.turn",
      requestId,
      conversationId,
      keySource,
      intent: turn.decision.intent,
      action: turn.decision.action,
      error: turn.decision.error,
      // Field names and ids only, never the values.
      savedFields: turn.applied.savedFields,
      leadCreated: turn.applied.leadId !== null,
      ticket: turn.applied.ticket,
      // What this turn cost in total (null when no call reported a cost), so log search can sum spend.
      turnCostUsd: turnCost(turn),
      llmCalls: turn.llmCalls.map((call) => ({
        purpose: call.purpose,
        status: call.status,
        model: call.servedModel ?? call.requestedModel,
        latencyMs: call.latencyMs,
        attempts: call.attempts,
        tokens: (call.promptTokens ?? 0) + (call.completionTokens ?? 0),
        costUsd: call.costUsd,
        errorCode: call.errorCode,
      })),
    }),
  );
}
