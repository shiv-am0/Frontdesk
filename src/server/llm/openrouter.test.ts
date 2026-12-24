import { describe, expect, it } from "vitest";

import { chatCompletion, LlmError, type ChatRequest, type ClientDeps } from "./openrouter";

const SECRET_KEY = "sk-or-v1-test-secret-key";

/** Fake network + clock: queued responses, and sleep() just moves the clock forward. */
function fakeDeps(steps: Array<Response | Error>) {
  let clock = 1_000_000;
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const sleeps: number[] = [];
  const deps: ClientDeps = {
    fetch: async (url, init) => {
      calls.push({ url: String(url), init: init ?? {} });
      const step = steps.shift();
      if (!step) throw new Error("no more fake responses");
      if (step instanceof Error) throw step;
      return step;
    },
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
    },
    now: () => clock,
  };
  return { deps, calls, sleeps, request: (overrides: Partial<ChatRequest> = {}) => baseRequest(clock, overrides) };
}

function baseRequest(now: number, overrides: Partial<ChatRequest>): ChatRequest {
  return {
    apiKey: SECRET_KEY,
    model: "test/model",
    messages: [{ role: "user", content: "hi" }],
    maxCompletionTokens: 100,
    deadline: now + 30_000,
    ...overrides,
  };
}

function ok(content: string | null, extra: Record<string, unknown> = {}) {
  return Response.json({
    id: "gen-123",
    model: "test/model-served",
    choices: [{ message: { content }, finish_reason: "stop" }],
    usage: { prompt_tokens: 50, completion_tokens: 10, cost: 0.00001 },
    ...extra,
  });
}

function httpError(status: number, message: string, headers: Record<string, string> = {}) {
  return Response.json({ error: { code: status, message } }, { status, headers });
}

describe("chatCompletion", () => {
  it("returns content, served model, generation id and usage", async () => {
    const { deps, calls, request } = fakeDeps([ok("Hello!")]);
    const result = await chatCompletion(request(), deps);

    expect(result).toMatchObject({
      content: "Hello!",
      servedModel: "test/model-served",
      generationId: "gen-123",
      usage: { promptTokens: 50, completionTokens: 10, costUsd: 0.00001 },
      attempts: 1,
    });
    expect(calls[0].url).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe(`Bearer ${SECRET_KEY}`);
  });

  it("asks for strict JSON and providers that support it when a schema is given", async () => {
    const { deps, calls, request } = fakeDeps([ok("{}")]);
    await chatCompletion(request({ jsonSchema: { name: "x", schema: { type: "object" } } }), deps);

    const body = JSON.parse(String(calls[0].init.body));
    expect(body.response_format).toEqual({
      type: "json_schema",
      json_schema: { name: "x", strict: true, schema: { type: "object" } },
    });
    expect(body.provider).toEqual({ require_parameters: true });
    expect(body.max_completion_tokens).toBe(100);
  });

  it("retries once after a 503 and succeeds", async () => {
    const { deps, calls, request } = fakeDeps([httpError(503, "busy"), ok("second time lucky")]);
    const result = await chatCompletion(request(), deps);
    expect(result.content).toBe("second time lucky");
    expect(result.attempts).toBe(2);
    expect(calls).toHaveLength(2);
  });

  it("honours Retry-After on 429", async () => {
    const { deps, sleeps, request } = fakeDeps([
      httpError(429, "rate limited", { "retry-after": "2" }),
      ok("ok"),
    ]);
    await chatCompletion(request(), deps);
    expect(sleeps).toEqual([2000]);
  });

  it("gives up without waiting when Retry-After goes past the deadline", async () => {
    // 30 s of budget left, server asks for 60 s: waiting would be pointless.
    const { deps, calls, sleeps, request } = fakeDeps([
      httpError(429, "slow down", { "retry-after": "60" }),
      ok("unused"),
    ]);
    await expect(chatCompletion(request(), deps)).rejects.toMatchObject({
      code: "rate_limited",
      info: { attempts: 1 },
    });
    expect(sleeps).toEqual([]);
    expect(calls).toHaveLength(1);
  });

  it.each([
    [401, "auth"],
    [402, "credits"],
    [403, "forbidden"],
    [400, "bad_request"],
  ] as const)("does not retry HTTP %i (%s)", async (status, code) => {
    const { deps, calls, request } = fakeDeps([httpError(status, "nope"), ok("unused")]);
    await expect(chatCompletion(request(), deps)).rejects.toMatchObject({
      code,
      info: { status, attempts: 1 },
    });
    expect(calls).toHaveLength(1);
  });

  it("treats an error inside an HTTP 200 body as a failure and retries", async () => {
    const { deps, request } = fakeDeps([
      Response.json({ error: { code: 502, message: "provider died mid-stream" } }),
      ok("recovered"),
    ]);
    const result = await chatCompletion(request(), deps);
    expect(result.content).toBe("recovered");
  });

  it("maps a per-attempt timeout to code 'timeout' after retrying", async () => {
    const timeout = Object.assign(new Error("timed out"), { name: "TimeoutError" });
    const { deps, request } = fakeDeps([timeout, timeout]);
    await expect(chatCompletion(request(), deps)).rejects.toMatchObject({
      code: "timeout",
      info: { attempts: 2 },
    });
  });

  it("does not retry an empty answer", async () => {
    const { deps, calls, request } = fakeDeps([ok(""), ok("unused")]);
    await expect(chatCompletion(request(), deps)).rejects.toMatchObject({ code: "empty_output" });
    expect(calls).toHaveLength(1);
  });

  it("says when an empty answer's budget went to thinking", async () => {
    // What a reasoning provider returned in manual testing: all tokens spent thinking, no content.
    const thoughtOnly = ok(null, {
      choices: [{ message: { content: null }, finish_reason: "length" }],
      usage: { prompt_tokens: 900, completion_tokens: 600, completion_tokens_details: { reasoning_tokens: 600 } },
    });
    const { deps, request } = fakeDeps([thoughtOnly]);
    await expect(chatCompletion(request(), deps)).rejects.toMatchObject({
      code: "empty_output",
      message: "Model returned no text (finish_reason: length, reasoning tokens: 600)",
    });
  });

  it("sends reasoning.effort only when asked", async () => {
    const { deps, calls, request } = fakeDeps([ok("a"), ok("b")]);
    await chatCompletion(request({ reasoningEffort: "none" }), deps);
    await chatCompletion(request(), deps);

    expect(JSON.parse(String(calls[0].init.body)).reasoning).toEqual({ effort: "none" });
    expect(JSON.parse(String(calls[1].init.body))).not.toHaveProperty("reasoning");
  });

  it("never puts the API key in an error message", async () => {
    const { deps, request } = fakeDeps([httpError(401, "Invalid API key")]);
    const error = await chatCompletion(request(), deps).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LlmError);
    expect(JSON.stringify({ message: (error as LlmError).message, info: (error as LlmError).info })).not.toContain(
      SECRET_KEY,
    );
  });
});
