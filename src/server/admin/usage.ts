/**
 * LLM cost report for /admin/usage. Every number is a SQL aggregate over
 * bot_decisions (one row per turn) and llm_calls (one row per LLM call, with
 * the cost OpenRouter reported). A handful of grouped queries, none per row.
 * Takes a DbExecutor so DB tests can run it inside a rolled-back transaction.
 */
import { desc, eq, gte, sql, type SQL } from "drizzle-orm";

import type { DbExecutor } from "@/db";
import { botDecisions, contacts, conversations, llmCalls } from "@/db/schema";
import type { UsageGroup, UsageReport, UsageTotals } from "@/lib/admin/contracts";

const DAY_MS = 24 * 60 * 60 * 1000;
const DAYS_SHOWN = 14;
const TOP_CHATS = 10;

// Postgres returns sum()/count() as strings (numeric/bigint); cast so node-postgres gives numbers.
const callCount = sql<number>`count(${llmCalls.id})::int`;
const failedCount = sql<number>`(count(${llmCalls.id}) filter (where ${llmCalls.status} = 'error'))::int`;
const promptTokens = sql<number>`coalesce(sum(${llmCalls.promptTokens}), 0)::int`;
const completionTokens = sql<number>`coalesce(sum(${llmCalls.completionTokens}), 0)::int`;
const tokens = sql<number>`(coalesce(sum(${llmCalls.promptTokens}), 0) + coalesce(sum(${llmCalls.completionTokens}), 0))::int`;
const cost = sql<number>`coalesce(sum(${llmCalls.costUsd}), 0)::float8`;
const turnCount = sql<number>`count(distinct ${botDecisions.id})::int`;
/** Calendar day in India, where the learners are; the admin pages show IST too. */
const istDay = sql<string>`to_char(${botDecisions.createdAt} at time zone 'Asia/Kolkata', 'YYYY-MM-DD')`;

export async function getUsageReport(db: DbExecutor, now: Date = new Date()): Promise<UsageReport> {
  const windows = [
    { label: "Last 24 hours", since: new Date(now.getTime() - DAY_MS) },
    { label: "Last 7 days", since: new Date(now.getTime() - 7 * DAY_MS) },
    { label: "All time", since: null },
  ];
  const firstDay = new Date(now.getTime() - (DAYS_SHOWN - 1) * DAY_MS);

  const [totals, byPurpose, byModel, byAction, byDay, topChats] = await Promise.all([
    Promise.all(windows.map((w) => totalsSince(db, w.since))),
    groupCalls(db, sql`${llmCalls.purpose}::text`),
    groupCalls(db, sql`coalesce(${llmCalls.servedModel}, ${llmCalls.requestedModel})`),
    db
      .select({ action: botDecisions.action, turns: turnCount, costUsd: cost })
      .from(botDecisions)
      .leftJoin(llmCalls, eq(llmCalls.decisionId, botDecisions.id))
      .groupBy(botDecisions.action)
      .orderBy(desc(cost), botDecisions.action),
    db
      .select({ day: istDay, turns: turnCount, costUsd: cost })
      .from(botDecisions)
      .leftJoin(llmCalls, eq(llmCalls.decisionId, botDecisions.id))
      .where(gte(botDecisions.createdAt, startOfIstDay(firstDay)))
      .groupBy(istDay),
    db
      .select({
        conversationId: conversations.id,
        fullName: contacts.fullName,
        phone: contacts.phone,
        turns: turnCount,
        costUsd: cost,
      })
      .from(botDecisions)
      .innerJoin(llmCalls, eq(llmCalls.decisionId, botDecisions.id))
      .innerJoin(conversations, eq(conversations.id, botDecisions.conversationId))
      .innerJoin(contacts, eq(contacts.id, conversations.contactId))
      .groupBy(conversations.id, contacts.fullName, contacts.phone)
      .orderBy(desc(cost))
      .limit(TOP_CHATS),
  ]);

  return {
    windows: windows.map((w, i) => ({ label: w.label, totals: totals[i] })),
    byPurpose,
    byModel,
    byAction: byAction.map((row) => ({ ...row, avgCostUsd: row.turns > 0 ? row.costUsd / row.turns : 0 })),
    byDay: fillDays(byDay, firstDay),
    topChats,
  };
}

async function totalsSince(db: DbExecutor, since: Date | null): Promise<UsageTotals> {
  const [turns] = await db
    .select({ turns: sql<number>`count(*)::int` })
    .from(botDecisions)
    .where(since ? gte(botDecisions.createdAt, since) : undefined);
  const [calls] = await db
    .select({ calls: callCount, failedCalls: failedCount, promptTokens, completionTokens, costUsd: cost })
    .from(llmCalls)
    .where(since ? gte(llmCalls.createdAt, since) : undefined);
  return {
    turns: turns.turns,
    ...calls,
    avgCostPerTurnUsd: turns.turns > 0 ? calls.costUsd / turns.turns : null,
  };
}

function groupCalls(db: DbExecutor, key: SQL): Promise<UsageGroup[]> {
  const keyed = sql<string>`${key}`;
  return db
    .select({ key: keyed, calls: callCount, tokens, costUsd: cost })
    .from(llmCalls)
    .groupBy(keyed)
    .orderBy(desc(cost));
}

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000; // India has no daylight saving

function istDate(date: Date): string {
  return new Date(date.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** Midnight IST of the given moment's IST day, as a UTC instant. */
function startOfIstDay(date: Date): Date {
  return new Date(`${istDate(date)}T00:00:00+05:30`);
}

/** One row per day from `firstDay` for DAYS_SHOWN days, zeros where nothing happened. */
function fillDays(rows: Array<{ day: string; turns: number; costUsd: number }>, firstDay: Date) {
  const byDay = new Map(rows.map((row) => [row.day, row]));
  return Array.from({ length: DAYS_SHOWN }, (_, i) => {
    const day = istDate(new Date(firstDay.getTime() + i * DAY_MS));
    return byDay.get(day) ?? { day, turns: 0, costUsd: 0 };
  });
}
