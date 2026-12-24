/**
 * Minimal OpenRouter chat-completions client (plain fetch, no SDK).
 *
 * Behaviour follows OpenRouter's docs as read on 2026-12-23:
 * - POST {base}/chat/completions with `Authorization: Bearer <key>`.
 * - Errors look like { error: { code, message } }. They can also arrive inside
 *   an HTTP 200 body (top-level `error` or `choices[0].error`).
 * - 429/5xx/timeouts are worth retrying; 400/401/402/403 are not.
 * - `usage.cost` (USD) is returned by default.
 *
 * The API key is only ever placed in the Authorization header. It is never
 * logged, stored, or included in error messages.
 */
import { z } from "zod";

export const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";

const PER_ATTEMPT_TIMEOUT_MS = 15_000;
const MAX_ATTEMPTS = 2; // first try + one retry
const BASE_BACKOFF_MS = 500;

export type LlmMessage = { role: "system" | "user" | "assistant"; content: string };

export type ChatRequest = {
  apiKey: string;
  model: string;
  messages: LlmMessage[];
  /** When set, the model must answer with JSON matching this schema (structured outputs). */
  jsonSchema?: { name: string; schema: Record<string, unknown> };
  /**
   * Output budget. Reasoning ("thinking") tokens count against it too, so a
   * model that thinks at length can use it all and return no answer.
   */
  maxCompletionTokens: number;
  temperature?: number;
  /**
   * OpenRouter's `reasoning.effort`. "none" turns thinking off; some models
   * (e.g. the default one) think at "high" effort unless told otherwise.
   */
  reasoningEffort?: "none" | "low" | "high";
  /** Absolute time (ms since epoch) after which no new attempt or wait starts. */
  deadline: number;
};

export type ChatUsage = {
  promptTokens: number | null;
  completionTokens: number | null;
  costUsd: number | null;
};

export type ChatResult = {
  content: string;
  servedModel: string | null;
  generationId: string | null;
  usage: ChatUsage;
  attempts: number;
  latencyMs: number;
};

export type LlmErrorCode =
  | "auth" // 401: key missing, invalid or expired
  | "credits" // 402: account out of credits
  | "forbidden" // 403: moderation, guardrail or permission block
  | "bad_request" // 400/404/413/422: our request was wrong
  | "rate_limited" // 429
  | "timeout" // 408/504/524 or our own per-attempt timeout
  | "unavailable" // 5xx, malformed response, error inside a 200
  | "network" // fetch itself failed (DNS, connection reset...)
  | "empty_output"; // 200 OK but no text came back

export class LlmError extends Error {
  constructor(
    readonly code: LlmErrorCode,
    message: string,
    readonly info: {
      status?: number;
      attempts: number;
      latencyMs: number;
      rawOutput?: string;
      servedModel?: string | null;
      usage?: ChatUsage;
    },
  ) {
    super(message);
    this.name = "LlmError";
  }
}

/** Dependencies that tests replace (no real network or waiting in unit tests). */
export type ClientDeps = {
  fetch: typeof fetch;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
};

const defaultDeps: ClientDeps = {
  fetch: (...args) => fetch(...args),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now: () => Date.now(),
};

// Only the parts of the response we use. Everything else is ignored.
const errorBody = z.object({
  code: z.union([z.number(), z.string()]).optional(),
  message: z.string().optional(),
});
const responseBody = z.object({
  id: z.string().optional(),
  model: z.string().optional(),
  error: errorBody.optional(),
  choices: z
    .array(
      z.object({
        message: z.object({ content: z.string().nullable().optional() }).optional(),
        finish_reason: z.string().nullable().optional(),
        error: errorBody.optional(),
      }),
    )
    .optional(),
  usage: z
    .object({
      prompt_tokens: z.number().optional(),
      completion_tokens: z.number().optional(),
      cost: z.number().optional(),
      completion_tokens_details: z
        .object({ reasoning_tokens: z.number().nullable().optional() })
        .nullable()
        .optional(),
    })
    .optional(),
});

type AttemptFailure = {
  code: LlmErrorCode;
  message: string;
  status?: number;
  retryable: boolean;
  waitMs?: number; // server-suggested wait before retrying
  rawOutput?: string;
};

export async function chatCompletion(
  request: ChatRequest,
  deps: ClientDeps = defaultDeps,
): Promise<ChatResult> {
  const started = deps.now();
  let attempts = 0;
  let lastFailure: AttemptFailure | undefined;

  while (attempts < MAX_ATTEMPTS) {
    const remaining = request.deadline - deps.now();
    if (remaining <= 0) break;

    attempts++;
    const outcome = await attemptOnce(request, Math.min(PER_ATTEMPT_TIMEOUT_MS, remaining), deps);
    if (outcome.ok) {
      return { ...outcome.result, attempts, latencyMs: deps.now() - started };
    }

    lastFailure = outcome.failure;
    if (!lastFailure.retryable || attempts === MAX_ATTEMPTS) break;

    // Whole milliseconds: latency_ms is an integer column, and timings are summed from these waits.
    const backoff = lastFailure.waitMs ?? BASE_BACKOFF_MS * 2 ** (attempts - 1) + Math.round(Math.random() * 250);
    // Don't start a wait that would end after the deadline: fail now instead.
    if (deps.now() + backoff >= request.deadline) break;
    await deps.sleep(backoff);
  }

  const failure: AttemptFailure = lastFailure ?? {
    code: "timeout",
    message: "No time left to call the model",
    retryable: false,
  };
  throw new LlmError(failure.code, failure.message, {
    status: failure.status,
    attempts,
    latencyMs: deps.now() - started,
    rawOutput: failure.rawOutput,
  });
}

async function attemptOnce(
  request: ChatRequest,
  timeoutMs: number,
  deps: ClientDeps,
): Promise<
  | { ok: true; result: Omit<ChatResult, "attempts" | "latencyMs"> }
  | { ok: false; failure: AttemptFailure }
> {
  let response: Response;
  try {
    response = await deps.fetch(`${OPENROUTER_BASE_URL}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${request.apiKey}`,
        "Content-Type": "application/json",
        "X-OpenRouter-Title": "Frontdesk", // optional attribution header
      },
      body: JSON.stringify(buildBody(request)),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    return {
      ok: false,
      failure: timedOut
        ? { code: "timeout", message: `No response within ${timeoutMs} ms`, retryable: true }
        : { code: "network", message: "Could not reach OpenRouter", retryable: true },
    };
  }

  const text = await response.text();
  const parsed = responseBody.safeParse(safeJson(text));

  if (!response.ok) {
    const message = parsed.success ? parsed.data.error?.message : undefined;
    return { ok: false, failure: classifyStatus(response, message, text, deps.now()) };
  }

  if (!parsed.success) {
    return {
      ok: false,
      failure: { code: "unavailable", message: "Unexpected response shape", retryable: true, rawOutput: truncate(text) },
    };
  }

  const body = parsed.data;
  const choice = body.choices?.[0];
  const inBodyError = body.error ?? choice?.error;
  if (inBodyError) {
    // Errors can arrive with HTTP 200 (e.g. the provider failed mid-generation).
    return {
      ok: false,
      failure: {
        code: "unavailable",
        message: describe(inBodyError.message, "Model returned an error"),
        retryable: true,
        rawOutput: truncate(text),
      },
    };
  }

  const content = choice?.message?.content?.trim() ?? "";
  if (!content) {
    return {
      ok: false,
      failure: {
        code: "empty_output",
        // Say where the budget went: an empty answer with "length" usually means it was spent thinking.
        message: `Model returned no text (finish_reason: ${choice?.finish_reason ?? "unknown"}, reasoning tokens: ${body.usage?.completion_tokens_details?.reasoning_tokens ?? "unknown"})`,
        retryable: false, // OpenRouter docs: retrying an empty/length-exhausted answer doesn't help
        rawOutput: truncate(text),
      },
    };
  }

  return {
    ok: true,
    result: {
      content,
      servedModel: body.model ?? null,
      generationId: body.id ?? null,
      usage: {
        promptTokens: body.usage?.prompt_tokens ?? null,
        completionTokens: body.usage?.completion_tokens ?? null,
        costUsd: body.usage?.cost ?? null,
      },
    },
  };
}

function buildBody(request: ChatRequest): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: request.model,
    messages: request.messages,
    max_completion_tokens: request.maxCompletionTokens,
    temperature: request.temperature ?? 0,
  };
  if (request.reasoningEffort) {
    body.reasoning = { effort: request.reasoningEffort };
  }
  if (request.jsonSchema) {
    body.response_format = {
      type: "json_schema",
      json_schema: { name: request.jsonSchema.name, strict: true, schema: request.jsonSchema.schema },
    };
    // Without this, providers that don't support structured outputs silently ignore the schema.
    body.provider = { require_parameters: true };
  }
  return body;
}

function classifyStatus(
  response: Response,
  apiMessage: string | undefined,
  rawText: string,
  now: number,
): AttemptFailure {
  const status = response.status;
  const message = describe(apiMessage, `HTTP ${status}`);
  const base = { status, message, rawOutput: truncate(rawText) };
  const waitMs = suggestedWait(response, now);

  if (status === 401) return { ...base, code: "auth", retryable: false };
  if (status === 402) return { ...base, code: "credits", retryable: false };
  if (status === 403) return { ...base, code: "forbidden", retryable: false };
  if (status === 429) return { ...base, code: "rate_limited", retryable: true, waitMs };
  if (status === 408 || status === 504 || status === 524) return { ...base, code: "timeout", retryable: true };
  if (status >= 500) return { ...base, code: "unavailable", retryable: true, waitMs };
  return { ...base, code: "bad_request", retryable: false };
}

/** Retry-After (seconds) first, then X-RateLimit-Reset (ms since epoch). */
function suggestedWait(response: Response, now: number): number | undefined {
  const retryAfter = Number(response.headers.get("retry-after"));
  if (Number.isFinite(retryAfter) && retryAfter > 0) return retryAfter * 1000;
  const reset = Number(response.headers.get("x-ratelimit-reset"));
  if (Number.isFinite(reset) && reset > 0) return Math.max(0, reset - now);
  return undefined;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function describe(message: string | undefined, fallback: string): string {
  return truncate(message?.trim() || fallback, 300);
}

function truncate(text: string, max = 4000): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

// ---------- key check ----------

const keyInfoBody = z.object({
  data: z.object({
    label: z.string().nullable().optional(),
    is_free_tier: z.boolean().optional(),
    free_model_daily_requests: z
      .object({ remaining: z.number().nullable().optional() })
      .nullable()
      .optional(),
  }),
});

export type KeyCheck =
  | { valid: true; label: string | null; isFreeTier: boolean | null; freeRequestsLeftToday: number | null }
  | { valid: false; reason: "rejected" | "unreachable" };

/** Asks OpenRouter whether a key works (GET /key). Never throws; never logs the key. */
export async function checkApiKey(apiKey: string, deps: Pick<ClientDeps, "fetch"> = defaultDeps): Promise<KeyCheck> {
  try {
    const response = await deps.fetch(`${OPENROUTER_BASE_URL}/key`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 401 || response.status === 403) return { valid: false, reason: "rejected" };
    if (!response.ok) return { valid: false, reason: "unreachable" };
    const parsed = keyInfoBody.safeParse(await response.json().catch(() => null));
    if (!parsed.success) return { valid: false, reason: "unreachable" };
    const info = parsed.data.data;
    return {
      valid: true,
      label: info.label ?? null,
      isFreeTier: info.is_free_tier ?? null,
      freeRequestsLeftToday: info.free_model_daily_requests?.remaining ?? null,
    };
  } catch {
    return { valid: false, reason: "unreachable" };
  }
}
