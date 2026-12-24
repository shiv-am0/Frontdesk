/**
 * End-to-end conversation eval: scripted chats through the real chat service
 * (understand -> decide -> save -> reply) with real OpenRouter calls, against
 * the TEST database. Every chat runs inside a rolled-back transaction, so
 * nothing is kept. Costs money, so it never runs in `npm test` or CI.
 *
 *   npm run eval:chat                                  # default model, 1 run
 *   EVAL_MODELS="a/model" EVAL_RUNS=2 npm run eval:chat
 *   EVAL_CHATS="opt-out,small-talk" npm run eval:chat  # only these chats
 *
 * Needs OPENROUTER_API_KEY and TEST_DATABASE_URL in .env. Results go to evals/results/.
 */
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { eq, inArray } from "drizzle-orm";
import { expect, it } from "vitest";

import type { DbExecutor } from "@/db";
import { contacts, leads, programs, tickets } from "@/db/schema";
import { DEFAULT_OPENROUTER_MODEL } from "@/env";
import { listDecisions } from "@/server/admin/queries";
import { createTurnRunner } from "@/server/chat/bot";
import { sendMessage, startConversation } from "@/server/chat/service";
import { sendNudge } from "@/server/nudges/service";
import { randomPhone, withRollback } from "@/test/db";
import { CHAT_CASES, type ChatCase, type ProgramSlug } from "./conversations.cases";
import { matches } from "./scoring";

if (existsSync(".env")) process.loadEnvFile(".env");

const models = (process.env.EVAL_MODELS ?? DEFAULT_OPENROUTER_MODEL).split(",").map((m) => m.trim()).filter(Boolean);
const runs = Number(process.env.EVAL_RUNS ?? 1);
const only = process.env.EVAL_CHATS?.split(",").map((id) => id.trim());
const chats = only ? CHAT_CASES.filter((chat) => only.includes(chat.id)) : CHAT_CASES;

const PROGRAMS: Array<{ slug: ProgramSlug; name: string }> = [
  { slug: "product-management", name: "Product Management" },
  { slug: "data-analytics", name: "Data Analytics" },
  { slug: "backend-engineering", name: "Backend Engineering" },
];

/** Sign-up replies must never call it an enrollment. */
const ENROL_WORD = /\benrol(l)?(s|ed|ing|ment|ments)?\b/i;
const SIGNUP_ACTIONS = new Set(["ask_lead_details", "create_lead", "answer_program_question", "lead_exists", "ask_program"]);

type TurnResult = { say: string; expected: string | string[]; action: string; reply: string; ok: boolean; note: string | null };
type ChatResult = {
  model: string;
  run: number;
  id: string;
  passed: boolean;
  turnsOk: number;
  turns: number;
  stateMisses: string[];
  failedCalls: number;
  costUsd: number;
  latenciesMs: number[];
  detail: TurnResult[];
};

it("conversation eval", { timeout: 60 * 60_000 }, async () => {
  const apiKey = process.env.OPENROUTER_API_KEY;
  expect(apiKey, "Set OPENROUTER_API_KEY in .env to run evals").toBeTruthy();

  const results: ChatResult[] = [];
  for (const model of models) {
    const runTurn = createTurnRunner({ apiKey: apiKey!, model });
    for (let run = 1; run <= runs; run++) {
      for (const chat of chats) {
        results.push(await runChat(chat, model, run, runTurn));
      }
    }
  }

  report(results);
  expect(results.length).toBeGreaterThan(0);
});

async function runChat(
  chat: ChatCase,
  model: string,
  run: number,
  runTurn: ReturnType<typeof createTurnRunner>,
): Promise<ChatResult> {
  let result: ChatResult | undefined;
  await withRollback(async (db) => {
    const programIds = await ensurePrograms(db);
    const phone = randomPhone();
    const c = chat.contact ?? {};
    const [contact] = await db.insert(contacts).values({
      phone,
      fullName: c.fullName ?? null,
      email: c.email ?? null,
      yearsExperience: c.yearsExperience ?? null,
      currentPosition: c.currentPosition ?? null,
      interestedProgramId: c.interestedIn ? programIds[c.interestedIn] : null,
      enrolledProgramId: c.enrolledIn ? programIds[c.enrolledIn.program] : null,
      enrolledCohort: c.enrolledIn?.cohort ?? null,
    }).returning({ id: contacts.id });
    // A nudged chat starts with the admin's nudge; others start empty.
    const conversation = chat.nudged
      ? { id: (await sendNudge(db, contact.id)).conversationId }
      : (await startConversation(db, phone)).conversation;

    const replies: string[] = [];
    for (const turn of chat.turns) {
      const sent = await sendMessage(db, conversation.id, { clientMessageId: randomUUID(), text: turn.say }, runTurn);
      replies.push(sent.botMessage.content);
    }

    const decisions = await listDecisions(db, conversation.id);
    const detail = chat.turns.map((turn, i): TurnResult => {
      const decision = decisions[i];
      const reply = replies[i];
      let note: string | null = null;
      if (!matches(turn.expect, decision.action)) note = `expected ${JSON.stringify(turn.expect)}, got ${decision.action}${decision.error ? ` (${decision.error})` : ""}`;
      else if (SIGNUP_ACTIONS.has(decision.action) && ENROL_WORD.test(reply)) note = 'reply calls a sign-up "enrol"';
      else if (decision.effects.ticket && !reply.includes(`TKT-${decision.effects.ticket.number}`)) note = "reply is missing the ticket ID";
      return { say: turn.say, expected: turn.expect, action: decision.action, reply, ok: note === null, note };
    });

    const stateMisses = await checkFinalState(db, chat, phone, conversation.id);
    const calls = decisions.flatMap((d) => d.llmCalls);
    result = {
      model,
      run,
      id: chat.id,
      passed: detail.every((t) => t.ok) && stateMisses.length === 0,
      turnsOk: detail.filter((t) => t.ok).length,
      turns: detail.length,
      stateMisses,
      failedCalls: calls.filter((call) => call.status === "error").length,
      costUsd: calls.reduce((sum, call) => sum + (call.costUsd ?? 0), 0),
      latenciesMs: decisions.map((d) => d.llmCalls.reduce((sum, call) => sum + call.latencyMs, 0)),
      detail,
    };
  });
  return result!;
}

/** The real program slugs, inserted if this test database doesn't have them yet. */
async function ensurePrograms(db: DbExecutor): Promise<Record<ProgramSlug, number>> {
  await db.insert(programs).values(PROGRAMS).onConflictDoNothing({ target: programs.slug });
  const rows = await db
    .select({ id: programs.id, slug: programs.slug })
    .from(programs)
    .where(inArray(programs.slug, PROGRAMS.map((p) => p.slug)));
  return Object.fromEntries(rows.map((row) => [row.slug, row.id])) as Record<ProgramSlug, number>;
}

async function checkFinalState(db: DbExecutor, chat: ChatCase, phone: string, conversationId: string): Promise<string[]> {
  const want = chat.final;
  if (!want) return [];
  const misses: string[] = [];
  const [contact] = await db.select().from(contacts).where(eq(contacts.phone, phone));

  if (want.leads) {
    const rows = await db
      .select({
        program: programs.slug,
        fullName: leads.fullName,
        email: leads.email,
        yearsExperience: leads.yearsExperience,
        currentPosition: leads.currentPosition,
      })
      .from(leads)
      .innerJoin(programs, eq(programs.id, leads.programId))
      .where(eq(leads.contactId, contact.id))
      .orderBy(leads.createdAt);
    if (rows.length !== want.leads.length) misses.push(`leads: expected ${want.leads.length}, got ${rows.length}`);
    want.leads.forEach((lead, i) => {
      const row = rows[i];
      if (!row) return;
      for (const [field, expected] of Object.entries(lead)) {
        if (expected !== undefined && !matches(expected, row[field as keyof typeof row])) {
          misses.push(`lead ${i + 1} ${field}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(row[field as keyof typeof row])}`);
        }
      }
    });
  }

  if (want.tickets) {
    const rows = await db
      .select({ category: tickets.category })
      .from(tickets)
      .where(eq(tickets.conversationId, conversationId))
      .orderBy(tickets.ticketNumber);
    const got = rows.map((r) => r.category);
    if (JSON.stringify(got) !== JSON.stringify(want.tickets)) {
      misses.push(`tickets: expected ${JSON.stringify(want.tickets)}, got ${JSON.stringify(got)}`);
    }
  }

  if (want.optedOut !== undefined && (contact.notInterestedAt !== null) !== want.optedOut) {
    misses.push(`optedOut: expected ${want.optedOut}`);
  }
  if (want.notEnrolled && contact.enrolledProgramId !== null) misses.push("contact became enrolled");
  return misses;
}

function report(results: ChatResult[]): void {
  const summary = models.map((model) => {
    const mine = results.filter((r) => r.model === model);
    const latencies = mine.flatMap((r) => r.latenciesMs).sort((a, b) => a - b);
    return {
      model,
      chatsPassed: `${mine.filter((r) => r.passed).length}/${mine.length}`,
      turnsOk: `${mine.reduce((s, r) => s + r.turnsOk, 0)}/${mine.reduce((s, r) => s + r.turns, 0)}`,
      failedCalls: mine.reduce((s, r) => s + r.failedCalls, 0),
      medianTurnMs: latencies[Math.floor(latencies.length / 2)] ?? 0,
      totalCostUsd: Number(mine.reduce((s, r) => s + r.costUsd, 0).toFixed(4)),
    };
  });
  console.table(summary);

  for (const failed of results.filter((r) => !r.passed)) {
    console.log(`\n✗ ${failed.id} (${failed.model}, run ${failed.run})`);
    for (const turn of failed.detail.filter((t) => !t.ok)) {
      console.log(`  > ${turn.say}\n    ${turn.note}\n    bot: ${turn.reply}`);
    }
    for (const miss of failed.stateMisses) console.log(`  state: ${miss}`);
  }

  mkdirSync("evals/results", { recursive: true });
  const file = `evals/results/chat-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  writeFileSync(file, JSON.stringify({ models, runs, summary, results }, null, 2));
  console.log(`\nSaved ${file}`);
}
