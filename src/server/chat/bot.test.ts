import { describe, expect, it } from "vitest";

import { answer, failure, fakeOpenRouter } from "@/test/fake-openrouter";
import { createTurnRunner, FALLBACK_REPLIES, type ApplyEffects } from "./bot";
import { NOTHING_APPLIED, type AppliedEffects, type TurnEffects } from "./decide";
import type { TurnContext } from "./turn-context";

const ctx: TurnContext = {
  contact: {
    phone: "+919800000005",
    fullName: null,
    email: null,
    yearsExperience: null,
    currentPosition: null,
    enrollment: null,
    interestedProgram: null,
    leadProgramSlugs: [],
  },
  history: [],
  latest: "hi",
  programs: [{ id: 1, slug: "product-management", name: "Product Management" }],
  tickets: [],
  lastAction: null,
};

/** Stand-in for the service's applyEffects: records what it was asked to apply. */
function recordApply(result: AppliedEffects = NOTHING_APPLIED) {
  const calls: TurnEffects[] = [];
  const apply: ApplyEffects = async (effects) => {
    calls.push(effects);
    return result;
  };
  return { apply, calls };
}

const greeting = {
  intent: "greeting",
  program_slug: null,
  program_text: null,
  details: { full_name: null, email: null, phone: null, years_experience: null, current_position: null },
  issue: { summary: null, category: null, is_vague: false },
};

const settings = { apiKey: "sk-or-v1-test", model: "test/model" };

describe("bot turn", () => {
  it("understands, decides and replies with two logged LLM calls", async () => {
    const run = createTurnRunner(
      settings,
      fakeOpenRouter([answer(JSON.stringify(greeting)), answer("Hi there! How can I help?")]),
    );
    const { apply } = recordApply();
    const turn = await run(ctx, apply);

    expect(turn.reply).toBe("Hi there! How can I help?");
    expect(turn.decision).toMatchObject({ intent: "greeting", action: "greet", error: null });
    expect(turn.llmCalls.map((c) => [c.purpose, c.status])).toEqual([
      ["understand", "ok"],
      ["reply", "ok"],
    ]);
  });

  it("turns thinking off on both LLM calls, so the output budget goes to the answer", async () => {
    const openRouter = fakeOpenRouter([answer(JSON.stringify(greeting)), answer("Hi!")]);
    const { apply } = recordApply();
    await createTurnRunner(settings, openRouter)(ctx, apply);

    expect(openRouter.requests.map((r) => (r as unknown as Record<string, unknown>).reasoning)).toEqual([
      { effort: "none" },
      { effort: "none" },
    ]);
  });

  it("asks for a key when none is configured, without calling the LLM", async () => {
    const run = createTurnRunner({ apiKey: null, model: "test/model" }, fakeOpenRouter([]));
    const { apply, calls } = recordApply();
    const turn = await run(ctx, apply);
    expect(turn.reply).toBe(FALLBACK_REPLIES.no_api_key);
    expect(turn.decision).toMatchObject({ action: "fallback", error: "no_api_key" });
    expect(turn.llmCalls).toEqual([]);
    expect(calls).toEqual([]); // nothing is saved when the bot can't think
  });

  it("explains a rejected key and logs the failed call", async () => {
    const run = createTurnRunner(settings, fakeOpenRouter([failure(401)]));
    const { apply, calls } = recordApply();
    const turn = await run(ctx, apply);
    expect(turn.reply).toBe(FALLBACK_REPLIES.auth);
    expect(turn.decision).toMatchObject({ intent: null, action: "fallback", error: "auth" });
    expect(turn.llmCalls).toHaveLength(1);
    expect(turn.llmCalls[0]).toMatchObject({ purpose: "understand", status: "error", errorCode: "auth" });
    expect(calls).toEqual([]);
  });

  it("falls back safely when the model returns something that isn't the expected JSON", async () => {
    const run = createTurnRunner(settings, fakeOpenRouter([answer("Sure! The user said hi.")]));
    const { apply } = recordApply();
    const turn = await run(ctx, apply);
    expect(turn.reply).toBe(FALLBACK_REPLIES.invalid_output);
    expect(turn.llmCalls[0]).toMatchObject({ errorCode: "invalid_output", rawOutput: "Sure! The user said hi." });
  });

  it("keeps the decided action but uses canned wording when only the reply call fails", async () => {
    const run = createTurnRunner(
      settings,
      fakeOpenRouter([answer(JSON.stringify(greeting)), failure(503), failure(503)]),
    );
    const { apply } = recordApply();
    const turn = await run(ctx, apply);
    expect(turn.decision).toMatchObject({ action: "greet", error: "reply_unavailable" });
    expect(turn.reply).toMatch(/^Hi! I'm Frontdesk/);
  });

  it("passes the opt-out effect through", async () => {
    const run = createTurnRunner(
      settings,
      fakeOpenRouter([answer(JSON.stringify({ ...greeting, intent: "opt_out" })), answer("Okay, we won't message you again.")]),
    );
    const { apply, calls } = recordApply();
    const turn = await run(ctx, apply);
    expect(calls).toHaveLength(1);
    expect(calls[0].markNotInterested).toBe(true);
    expect(turn.applied).toBe(NOTHING_APPLIED); // what the service returned
  });

  describe("ticket ID in the reply", () => {
    const learnerCtx: TurnContext = {
      ...ctx,
      contact: { ...ctx.contact, enrollment: { programSlug: "product-management", program: "Product Management", cohort: "Cohort 8" } },
      latest: "I can't log in, the OTP never arrives",
    };
    const loginIssue = JSON.stringify({
      ...greeting,
      intent: "issue_report",
      issue: { summary: "Learner's login OTP never arrives", category: "login", is_vague: false },
    });
    const saved: AppliedEffects = { ...NOTHING_APPLIED, ticket: { number: 1042, created: true } };

    it("saves the ticket first, then tells the reply LLM its real ID", async () => {
      const openRouter = fakeOpenRouter([answer(loginIssue), answer("Raised TKT-1042 for you.")]);
      const { apply, calls } = recordApply(saved);

      const turn = await createTurnRunner(settings, openRouter)(learnerCtx, apply);

      expect(calls[0].ticket).toMatchObject({ kind: "create", category: "login" });
      const replyPrompt = openRouter.requests[1].messages.at(-1)?.content ?? "";
      expect(replyPrompt).toContain("support ticket TKT-1042");
      expect(replyPrompt).not.toContain("{ticket}");
      expect(turn.applied).toBe(saved);
    });

    it("puts the real ID in the canned reply when the reply call fails", async () => {
      const openRouter = fakeOpenRouter([answer(loginIssue), failure(503), failure(503)]);
      const { apply } = recordApply(saved);

      const turn = await createTurnRunner(settings, openRouter)(learnerCtx, apply);

      expect(turn.reply).toContain("TKT-1042");
      expect(turn.decision).toMatchObject({ action: "create_ticket", error: "reply_unavailable" });
    });
  });
});
