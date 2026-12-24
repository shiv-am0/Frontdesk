/**
 * A fake OpenRouter for tests: each request gets the next queued response.
 * No network and no real waiting (sleep only moves a fake clock), so tests
 * that run the real bot pipeline stay fast and free.
 */
import type { ClientDeps } from "@/server/llm/openrouter";

export function fakeOpenRouter(responses: Response[]): ClientDeps {
  let clock = 0;
  return {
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
}

/** A successful chat completion whose message text is `content`. */
export const answer = (content: string) =>
  Response.json({
    id: "gen-1",
    model: "test/model",
    choices: [{ message: { content }, finish_reason: "stop" }],
    usage: { prompt_tokens: 100, completion_tokens: 20, cost: 0.00002 },
  });

/** An OpenRouter error response with this HTTP status. */
export const failure = (status: number) =>
  Response.json({ error: { code: status, message: "nope" } }, { status });
