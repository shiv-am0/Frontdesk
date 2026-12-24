import { describe, expect, it } from "vitest";

import type { DbExecutor } from "@/db";
import { botDecisions, llmCalls, messages } from "@/db/schema";
import { createConversationFixture, withRollback } from "@/test/db";
import { getUsageReport } from "./usage";

const NOW = new Date("2026-12-25T12:00:00Z"); // 17:30 IST
const HOUR = 60 * 60 * 1000;

/** One turn (user message + decision) with the given LLM calls, at `at`. */
async function turn(
  db: DbExecutor,
  conversationId: string,
  at: Date,
  action: string,
  calls: Array<{ purpose: "understand" | "reply"; costUsd: number | null; status?: "ok" | "error"; model?: string }>,
) {
  const [message] = await db.insert(messages).values({ conversationId, role: "user", content: "hi" }).returning();
  const [decision] = await db
    .insert(botDecisions)
    .values({ conversationId, messageId: message.id, action, createdAt: at })
    .returning();
  for (const call of calls) {
    await db.insert(llmCalls).values({
      decisionId: decision.id,
      purpose: call.purpose,
      promptVersion: "test.v1",
      requestedModel: call.model ?? "test/model-a",
      servedModel: call.model ?? "test/model-a",
      status: call.status ?? "ok",
      attempts: 1,
      latencyMs: 100,
      promptTokens: 100,
      completionTokens: 20,
      costUsd: call.costUsd,
      createdAt: at,
    });
  }
}

const find = <T extends { key?: string; action?: string }>(rows: T[], key: string) =>
  rows.find((r) => r.key === key || r.action === key);

describe("getUsageReport", () => {
  it("adds up turns, calls, tokens and cost by window, purpose, model, action, day and chat", () =>
    withRollback(async (db) => {
      const before = await getUsageReport(db, NOW);
      const { conversation } = await createConversationFixture(db);

      // 2 hours ago: a sign-up turn with both calls.
      await turn(db, conversation.id, new Date(NOW.getTime() - 2 * HOUR), "test_create_lead", [
        { purpose: "understand", costUsd: 0.25 },
        { purpose: "reply", costUsd: 0.5, model: "test/model-b" },
      ]);
      // 3 days ago: the understand call failed, so no cost.
      await turn(db, conversation.id, new Date(NOW.getTime() - 72 * HOUR), "test_fallback", [
        { purpose: "understand", costUsd: null, status: "error" },
      ]);
      // 30 days ago: outside the 7-day window and the 14-day chart.
      await turn(db, conversation.id, new Date(NOW.getTime() - 30 * 24 * HOUR), "test_create_lead", [
        { purpose: "understand", costUsd: 1 },
      ]);

      const after = await getUsageReport(db, NOW);
      const delta = (i: number) => {
        const [a, b] = [after.windows[i].totals, before.windows[i].totals];
        return {
          turns: a.turns - b.turns,
          calls: a.calls - b.calls,
          failedCalls: a.failedCalls - b.failedCalls,
          promptTokens: a.promptTokens - b.promptTokens,
          costUsd: Number((a.costUsd - b.costUsd).toFixed(6)),
        };
      };
      expect(after.windows.map((w) => w.label)).toEqual(["Last 24 hours", "Last 7 days", "All time"]);
      expect(delta(0)).toEqual({ turns: 1, calls: 2, failedCalls: 0, promptTokens: 200, costUsd: 0.75 });
      expect(delta(1)).toEqual({ turns: 2, calls: 3, failedCalls: 1, promptTokens: 300, costUsd: 0.75 });
      expect(delta(2)).toEqual({ turns: 3, calls: 4, failedCalls: 1, promptTokens: 400, costUsd: 1.75 });

      expect(find(after.byAction, "test_create_lead")).toEqual({
        action: "test_create_lead",
        turns: 2,
        costUsd: 1.75,
        avgCostUsd: 0.875,
      });
      expect(find(after.byAction, "test_fallback")).toMatchObject({ turns: 1, costUsd: 0 });
      expect(find(after.byModel, "test/model-b")).toEqual({ key: "test/model-b", calls: 1, tokens: 120, costUsd: 0.5 });

      const purposeDelta = (key: string) =>
        Number(((find(after.byPurpose, key)?.costUsd ?? 0) - (find(before.byPurpose, key)?.costUsd ?? 0)).toFixed(6));
      expect(purposeDelta("understand")).toBe(1.25);
      expect(purposeDelta("reply")).toBe(0.5);

      expect(after.byDay).toHaveLength(14);
      expect(after.byDay.at(-1)?.day).toBe("2026-12-25");
      const dayDelta = (day: string) => {
        const a = after.byDay.find((d) => d.day === day)!;
        const b = before.byDay.find((d) => d.day === day)!;
        return { turns: a.turns - b.turns, costUsd: Number((a.costUsd - b.costUsd).toFixed(6)) };
      };
      expect(dayDelta("2026-12-25")).toEqual({ turns: 1, costUsd: 0.75 });
      expect(dayDelta("2026-12-22")).toEqual({ turns: 1, costUsd: 0 });

      const chat = after.topChats.find((c) => c.conversationId === conversation.id);
      expect(chat).toMatchObject({ turns: 3, costUsd: 1.75 });
    }));
});
