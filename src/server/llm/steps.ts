/**
 * The two LLM steps of a turn. Each returns a record for the llm_calls table
 * whether it succeeded or not, so every call can be debugged later.
 */
import type { TurnContext } from "@/server/chat/turn-context";
import { chatCompletion, LlmError, type ChatResult, type ClientDeps, type LlmErrorCode } from "./openrouter";
import { buildReplyMessages, REPLY_PROMPT_VERSION } from "./prompts/reply.v2";
import { buildUnderstandMessages, UNDERSTAND_PROMPT_VERSION } from "./prompts/understand.v4";
import { parseUnderstanding, understandingJsonSchema, type Understanding } from "./understanding";

/** Re-exported so evals label their results with the prompt version these steps really use. */
export { REPLY_PROMPT_VERSION, UNDERSTAND_PROMPT_VERSION };

export type LlmSettings = { apiKey: string; model: string };

/** One llm_calls row, minus the decision id (added when saved). */
export type LlmCallRecord = {
  purpose: "understand" | "reply";
  promptVersion: string;
  requestedModel: string;
  servedModel: string | null;
  status: "ok" | "error";
  attempts: number;
  latencyMs: number;
  promptTokens: number | null;
  completionTokens: number | null;
  costUsd: number | null;
  generationId: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  rawOutput: string | null;
};

export type StepErrorCode = LlmErrorCode | "invalid_output";

export type StepResult<T> =
  | { ok: true; value: T; call: LlmCallRecord }
  | { ok: false; errorCode: StepErrorCode; call: LlmCallRecord };

const MAX_REPLY_CHARS = 700;

export async function understandMessage(
  ctx: TurnContext,
  settings: LlmSettings,
  deadline: number,
  deps?: ClientDeps,
): Promise<StepResult<Understanding>> {
  const base = { purpose: "understand" as const, promptVersion: UNDERSTAND_PROMPT_VERSION, model: settings.model };
  try {
    const result = await chatCompletion(
      {
        apiKey: settings.apiKey,
        model: settings.model,
        messages: buildUnderstandMessages(ctx),
        jsonSchema: { name: "understanding", schema: understandingJsonSchema() },
        // Filling a form needs no thinking; thinking also uses the output budget
        // and once left an answer empty (see docs/decisions.md).
        reasoningEffort: "none",
        // The JSON answer needs ~150-250 tokens. The headroom only matters if a
        // provider thinks anyway; worst case ~$0.0005 at the default model's price.
        maxCompletionTokens: 1500,
        deadline,
      },
      deps,
    );
    const understanding = parseUnderstanding(result.content);
    if (!understanding) {
      return {
        ok: false,
        errorCode: "invalid_output",
        call: { ...successRecord(base, result), status: "error", errorCode: "invalid_output", errorMessage: "Answer did not match the schema" },
      };
    }
    return { ok: true, value: understanding, call: successRecord(base, result) };
  } catch (error) {
    return failure(base, error);
  }
}

export async function writeReply(
  ctx: TurnContext,
  instruction: string,
  settings: LlmSettings,
  deadline: number,
  deps?: ClientDeps,
): Promise<StepResult<string>> {
  const base = { purpose: "reply" as const, promptVersion: REPLY_PROMPT_VERSION, model: settings.model };
  try {
    const result = await chatCompletion(
      {
        apiKey: settings.apiKey,
        model: settings.model,
        messages: buildReplyMessages(ctx, instruction),
        reasoningEffort: "none",
        maxCompletionTokens: 800, // a reply is ~100 tokens; headroom in case a provider thinks anyway
        temperature: 0.4, // a little variety so replies don't sound canned
        deadline,
      },
      deps,
    );
    const reply = cleanReply(result.content);
    if (!reply) {
      return {
        ok: false,
        errorCode: "invalid_output",
        call: { ...successRecord(base, result), status: "error", errorCode: "invalid_output", errorMessage: "Reply empty or too long" },
      };
    }
    return { ok: true, value: reply, call: successRecord(base, result) };
  } catch (error) {
    return failure(base, error);
  }
}

/** Removes wrapping quotes some models add; rejects empty or overly long replies. */
export function cleanReply(raw: string): string | null {
  const text = raw.trim().replace(/^["“]([\s\S]*)["”]$/, "$1").trim();
  if (!text || text.length > MAX_REPLY_CHARS) return null;
  return text;
}

type RecordBase = { purpose: LlmCallRecord["purpose"]; promptVersion: string; model: string };

function successRecord(base: RecordBase, result: ChatResult): LlmCallRecord {
  return {
    purpose: base.purpose,
    promptVersion: base.promptVersion,
    requestedModel: base.model,
    servedModel: result.servedModel,
    status: "ok",
    attempts: result.attempts,
    latencyMs: result.latencyMs,
    promptTokens: result.usage.promptTokens,
    completionTokens: result.usage.completionTokens,
    costUsd: result.usage.costUsd,
    generationId: result.generationId,
    errorCode: null,
    errorMessage: null,
    rawOutput: result.content,
  };
}

function failure<T>(base: RecordBase, error: unknown): StepResult<T> {
  const llm = error instanceof LlmError ? error : null;
  const errorCode: StepErrorCode = llm?.code ?? "unavailable";
  return {
    ok: false,
    errorCode,
    call: {
      purpose: base.purpose,
      promptVersion: base.promptVersion,
      requestedModel: base.model,
      servedModel: null,
      status: "error",
      attempts: llm?.info.attempts ?? 1,
      latencyMs: llm?.info.latencyMs ?? 0,
      promptTokens: null,
      completionTokens: null,
      costUsd: null,
      generationId: null,
      errorCode,
      errorMessage: error instanceof Error ? error.message : String(error),
      rawOutput: llm?.info.rawOutput ?? null,
    },
  };
}
