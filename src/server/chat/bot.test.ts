import { describe, expect, it } from "vitest";

import type { ClientDeps } from "@/server/llm/openrouter";
import { createTurnRunner, FALLBACK_REPLIES } from "./bot";
import type { TurnContext } from "./turn-context";

const ctx: TurnContext = {
  contact: {
    phone: "+919800000005",
    fullName: null,
    email: null,
    yearsExperience: null,
    currentPosition: null,
    enrollment: null,
  },
  history: [],
  latest: "hi",
  programs: [{ slug: "product-management", name: "Product Management" }],
};

const greeting = {
  intent: "greeting",
  program_slug: null,
  program_text: null,
  details: { full_name: null, email: null, phone: null, years_experience: null, current_position: null },
  issue: { summary: null, category: null, is_vague: false },
};

/** Fake OpenRouter: each call takes the next queued response. No network, no waiting. */
function fakeOpenRouter(responses: Response[]) {
  let clock = 0;
  const deps: ClientDeps = {
    fetch: async () => {
      const next = responses.shift();
      if (!next) throw new Error("unexpected extra LLM call");
      return next;
    },
    sleep: async (ms) => {
      clock += ms;
    },
    now: () => clock,
  };
  return deps;
}

const answer = (content: string) =>
  Response.json({
    id: "gen-1",
    model: "test/model",
    choices: [{ message: { content }, finish_reason: "stop" }],
    usage: { prompt_tokens: 100, completion_tokens: 20, cost: 0.00002 },
  });
const failure = (status: number) => Response.json({ error: { code: status, message: "nope" } }, { status });

const settings = { apiKey: "sk-or-v1-test", model: "test/model" };

describe("bot turn", () => {
  it("understands, decides and replies with two logged LLM calls", async () => {
    const run = createTurnRunner(
      settings,
      fakeOpenRouter([answer(JSON.stringify(greeting)), answer("Hi there! How can I help?")]),
    );
    const turn = await run(ctx);

    expect(turn.reply).toBe("Hi there! How can I help?");
    expect(turn.decision).toMatchObject({ intent: "greeting", action: "greet", error: null });
    expect(turn.llmCalls.map((c) => [c.purpose, c.status])).toEqual([
      ["understand", "ok"],
      ["reply", "ok"],
    ]);
  });

  it("asks for a key when none is configured, without calling the LLM", async () => {
    const run = createTurnRunner({ apiKey: null, model: "test/model" }, fakeOpenRouter([]));
    const turn = await run(ctx);
    expect(turn.reply).toBe(FALLBACK_REPLIES.no_api_key);
    expect(turn.decision).toMatchObject({ action: "fallback", error: "no_api_key" });
    expect(turn.llmCalls).toEqual([]);
  });

  it("explains a rejected key and logs the failed call", async () => {
    const run = createTurnRunner(settings, fakeOpenRouter([failure(401)]));
    const turn = await run(ctx);
    expect(turn.reply).toBe(FALLBACK_REPLIES.auth);
    expect(turn.decision).toMatchObject({ intent: null, action: "fallback", error: "auth" });
    expect(turn.llmCalls).toHaveLength(1);
    expect(turn.llmCalls[0]).toMatchObject({ purpose: "understand", status: "error", errorCode: "auth" });
  });

  it("falls back safely when the model returns something that isn't the expected JSON", async () => {
    const run = createTurnRunner(settings, fakeOpenRouter([answer("Sure! The user said hi.")]));
    const turn = await run(ctx);
    expect(turn.reply).toBe(FALLBACK_REPLIES.invalid_output);
    expect(turn.llmCalls[0]).toMatchObject({ errorCode: "invalid_output", rawOutput: "Sure! The user said hi." });
  });

  it("keeps the decided action but uses canned wording when only the reply call fails", async () => {
    const run = createTurnRunner(
      settings,
      fakeOpenRouter([answer(JSON.stringify(greeting)), failure(503), failure(503)]),
    );
    const turn = await run(ctx);
    expect(turn.decision).toMatchObject({ action: "greet", error: "reply_unavailable" });
    expect(turn.reply).toMatch(/^Hi! I'm Frontdesk/);
  });

  it("passes the opt-out effect through", async () => {
    const run = createTurnRunner(
      settings,
      fakeOpenRouter([answer(JSON.stringify({ ...greeting, intent: "opt_out" })), answer("Okay, we won't message you again.")]),
    );
    const turn = await run(ctx);
    expect(turn.effects.markNotInterested).toBe(true);
  });
});
