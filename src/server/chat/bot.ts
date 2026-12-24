/**
 * Runs one bot turn: understand (LLM) -> decide (code) -> apply the decided
 * database changes (code, via the service) -> reply (LLM).
 *
 * Changes are applied before the reply so the reply can state what really
 * happened (a new ticket's ID, a created lead).
 *
 * Never throws for LLM problems: missing key, bad key, no credits, rate
 * limits, timeouts and invalid output all end in a sensible reply plus a
 * decision log entry explaining what happened.
 */
import { ticketRef } from "@/lib/ticket-ref";
import type { ClientDeps } from "@/server/llm/openrouter";
import {
  understandMessage,
  writeReply,
  type LlmCallRecord,
  type StepErrorCode,
} from "@/server/llm/steps";
import {
  decide,
  NOTHING_APPLIED,
  TICKET_TOKEN,
  type AppliedEffects,
  type TurnEffects,
} from "./decide";
import type { TurnContext } from "./turn-context";

export type BotTurn = {
  reply: string;
  decision: {
    intent: string | null;
    action: string;
    extracted: Record<string, unknown>;
    error: string | null;
  };
  llmCalls: LlmCallRecord[];
  /** What the turn changed in the database (nothing for fallback turns). */
  applied: AppliedEffects;
};

/** Saves the decided changes in the turn's transaction. Provided by the chat service; call once. */
export type ApplyEffects = (effects: TurnEffects) => Promise<AppliedEffects>;

export type TurnRunner = (ctx: TurnContext, applyEffects: ApplyEffects) => Promise<BotTurn>;

/** Whole turn must finish within this; the understand step gets the first part. */
const TURN_BUDGET_MS = 40_000;
const UNDERSTAND_BUDGET_MS = 25_000;

export const FALLBACK_REPLIES: Record<StepErrorCode | "no_api_key", string> = {
  no_api_key:
    "I can't reply yet: no OpenRouter API key is set. Add one in Settings (the key icon at the top left), then send your message again.",
  auth: "The OpenRouter API key was rejected. Please check it in Settings (the key icon at the top left) and try again.",
  credits:
    "The OpenRouter account behind this API key is out of credits. Please top it up, or use another key in Settings.",
  rate_limited: "I'm getting too many messages right now. Please try again in a minute.",
  forbidden: "Sorry, I can't respond to that message. Could you rephrase it?",
  timeout: "Sorry, that took too long on my side. Could you send your message again?",
  unavailable: "Sorry, I couldn't process that just now. Could you send it again?",
  network: "Sorry, I couldn't process that just now. Could you send it again?",
  bad_request: "Sorry, I couldn't process that just now. Could you send it again?",
  empty_output: "Sorry, I couldn't process that just now. Could you send it again?",
  invalid_output: "Sorry, I didn't quite get that. Could you say it another way?",
};

export function createTurnRunner(
  settings: { apiKey: string | null; model: string },
  deps?: ClientDeps,
): TurnRunner {
  const now = deps?.now ?? Date.now;

  return async (ctx, applyEffects) => {
    if (!settings.apiKey) {
      return fallbackTurn("no_api_key", []);
    }
    const llm = { apiKey: settings.apiKey, model: settings.model };
    const turnDeadline = now() + TURN_BUDGET_MS;

    const understood = await understandMessage(
      ctx,
      llm,
      Math.min(now() + UNDERSTAND_BUDGET_MS, turnDeadline),
      deps,
    );
    if (!understood.ok) {
      return fallbackTurn(understood.errorCode, [understood.call]);
    }

    const decision = decide(understood.value, ctx.contact, ctx.programs, {
      latest: ctx.latest,
      tickets: ctx.tickets,
      lastAction: ctx.lastAction,
      hasHistory: ctx.history.length > 0,
    });
    const applied = await applyEffects(decision.effects);
    const withTicket = (text: string) =>
      text.replaceAll(TICKET_TOKEN, applied.ticket ? ticketRef(applied.ticket.number) : "your ticket");

    const replied = await writeReply(ctx, withTicket(decision.instruction), llm, turnDeadline, deps);

    return {
      // If the reply call fails, the decided action still stands; only the wording is canned.
      reply: replied.ok ? replied.value : withTicket(decision.fallbackReply),
      decision: {
        intent: understood.value.intent,
        action: decision.action,
        extracted: understood.value,
        error: replied.ok ? null : `reply_${replied.errorCode}`,
      },
      llmCalls: [understood.call, replied.call],
      applied,
    };
  };
}

function fallbackTurn(code: StepErrorCode | "no_api_key", llmCalls: LlmCallRecord[]): BotTurn {
  return {
    reply: FALLBACK_REPLIES[code],
    decision: { intent: null, action: "fallback", extracted: {}, error: code },
    llmCalls,
    applied: NOTHING_APPLIED,
  };
}
