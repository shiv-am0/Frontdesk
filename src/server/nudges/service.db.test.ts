import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import type { DbExecutor } from "@/db";
import { contacts, conversations, leads, messages, nudges, programs } from "@/db/schema";
import { getConversation, sendMessage, startConversation } from "@/server/chat/service";
import type { TurnRunner } from "@/server/chat/bot";
import { NO_EFFECTS, NOTHING_APPLIED } from "@/server/chat/decide";
import { ConflictError } from "@/server/errors";
import { PG, randomPhone, withRollback } from "@/test/db";
import { listNudgeCandidates, sendNudge } from "./service";

/** A past visitor interested in a fresh program, with whatever else the test sets. */
async function pastContact(db: DbExecutor, values: Partial<typeof contacts.$inferInsert> = {}) {
  const [program] = await db
    .insert(programs)
    .values({ slug: `test-${randomUUID()}`, name: "Data Analytics" })
    .returning();
  const [contact] = await db
    .insert(contacts)
    .values({ phone: randomPhone(), fullName: "Riya Patel", interestedProgramId: program.id, ...values })
    .returning();
  return { program, contact };
}

const quietRunner: TurnRunner = async () => ({
  reply: "ok",
  decision: { intent: null, action: "echo", extracted: {}, error: null },
  llmCalls: [],
  applied: NOTHING_APPLIED,
});

/** What the real bot does for "no": the opt_out decision's effect. */
const optOutRunner: TurnRunner = async (_ctx, apply) => ({
  reply: "No problem, we won't message you again.",
  decision: { intent: "opt_out", action: "opt_out", extracted: {}, error: null },
  llmCalls: [],
  applied: await apply({ ...NO_EFFECTS, markNotInterested: true }),
});

function reply(db: DbExecutor, conversationId: string, text: string, runner: TurnRunner = quietRunner) {
  return sendMessage(db, conversationId, { clientMessageId: randomUUID(), text }, runner);
}

describe("sendNudge", () => {
  it("opens a chat started by the nudge when the person has none, with the nudge as its first message", () =>
    withRollback(async (db) => {
      const { contact, program } = await pastContact(db);

      const sent = await sendNudge(db, contact.id);

      expect(sent.createdChat).toBe(true);
      const [chat] = await db.select().from(conversations).where(eq(conversations.id, sent.conversationId));
      expect(chat.origin).toBe("nudge");
      const detail = await getConversation(db, sent.conversationId);
      expect(detail.messages).toHaveLength(1);
      expect(detail.messages[0]).toMatchObject({ role: "bot", nudge: true, id: sent.messageId });
      expect(detail.messages[0].content).toMatch(/^Hi Riya! You were looking at our Data Analytics program/);
      const [row] = await db.select().from(nudges).where(eq(nudges.id, sent.nudgeId));
      expect(row).toMatchObject({ contactId: contact.id, programId: program.id, repliedAt: null });
    }));

  it("adds the nudge to the person's existing chat (one chat per person)", () =>
    withRollback(async (db) => {
      const { contact } = await pastContact(db);
      const { conversation } = await startConversation(db, contact.phone);
      await reply(db, conversation.id, "hi");

      const sent = await sendNudge(db, contact.id);

      expect(sent).toMatchObject({ createdChat: false, conversationId: conversation.id });
      const detail = await getConversation(db, conversation.id);
      expect(detail.messages.map((m) => m.nudge)).toEqual([false, false, true]);
    }));

  it.each([
    ["opted out", { notInterestedAt: new Date() }, /not interested/],
    ["has no program", { interestedProgramId: null }, /don't know which program/],
  ] as const)("refuses someone who %s, saving nothing", (_case, values, reason) =>
    withRollback(async (db) => {
      const { contact } = await pastContact(db, values);

      await expect(sendNudge(db, contact.id)).rejects.toThrow(reason);
      await expect(sendNudge(db, contact.id)).rejects.toBeInstanceOf(ConflictError);
      expect(await db.select().from(nudges).where(eq(nudges.contactId, contact.id))).toEqual([]);
      expect(await db.select().from(conversations).where(eq(conversations.contactId, contact.id))).toEqual([]);
    }));

  it("refuses an enrolled learner", () =>
    withRollback(async (db) => {
      const { contact, program } = await pastContact(db);
      await db
        .update(contacts)
        .set({ enrolledProgramId: program.id, enrolledCohort: "Cohort 1" })
        .where(eq(contacts.id, contact.id));
      await expect(sendNudge(db, contact.id)).rejects.toThrow(/enrolled learner/);
    }));

  it("refuses someone already signed up for the program they were interested in", () =>
    withRollback(async (db) => {
      const { contact, program } = await pastContact(db);
      const { conversation } = await startConversation(db, contact.phone);
      await db.insert(leads).values({
        contactId: contact.id,
        programId: program.id,
        conversationId: conversation.id,
        fullName: "Riya Patel",
        email: "riya@example.com",
        phone: contact.phone,
        yearsExperience: 1,
        currentPosition: "Analyst",
      });
      await expect(sendNudge(db, contact.id)).rejects.toThrow(/already signed up/);
    }));

  it("refuses a second nudge until the person replies, then allows one", () =>
    withRollback(async (db) => {
      const { contact } = await pastContact(db);
      const first = await sendNudge(db, contact.id);

      await expect(sendNudge(db, contact.id)).rejects.toThrow(/haven't replied/);

      await reply(db, first.conversationId, "maybe next month");
      const [answered] = await db.select().from(nudges).where(eq(nudges.id, first.nudgeId));
      expect(answered.repliedAt).toBeInstanceOf(Date);

      const second = await sendNudge(db, contact.id);
      expect(second.conversationId).toBe(first.conversationId);
    }));

  it("never nudges again after a 'no' reply", () =>
    withRollback(async (db) => {
      const { contact } = await pastContact(db);
      const sent = await sendNudge(db, contact.id);

      await reply(db, sent.conversationId, "no", optOutRunner);

      const [after] = await db.select().from(contacts).where(eq(contacts.id, contact.id));
      expect(after.notInterestedAt).toBeInstanceOf(Date);
      await expect(sendNudge(db, contact.id)).rejects.toThrow(/not interested/);
    }));

  it("lets the database block a second unanswered nudge", () =>
    withRollback(async (db) => {
      const { contact, program } = await pastContact(db);
      const sent = await sendNudge(db, contact.id);
      const [extra] = await db
        .insert(messages)
        .values({ conversationId: sent.conversationId, role: "bot", content: "again" })
        .returning();

      await expect(
        db.insert(nudges).values({
          contactId: contact.id,
          conversationId: sent.conversationId,
          messageId: extra.id,
          programId: program.id,
        }),
      ).rejects.toMatchObject({
        cause: { code: PG.uniqueViolation, constraint: "nudges_one_awaiting_per_contact_uq" },
      });
    }));
});

describe("listNudgeCandidates", () => {
  it("lists past contacts with their status, can-nudge first, and never enrolled learners", () =>
    withRollback(async (db) => {
      const ready = await pastContact(db, { email: "riya@example.com" });
      const optedOut = await pastContact(db, { fullName: "Neha", notInterestedAt: new Date() });
      const waiting = await pastContact(db, { fullName: "Asha" });
      await sendNudge(db, waiting.contact.id);
      const learner = await pastContact(db, { fullName: "Aarav" });
      await db
        .update(contacts)
        .set({ enrolledProgramId: learner.program.id, enrolledCohort: "Cohort 1" })
        .where(eq(contacts.id, learner.contact.id));

      const mine = new Set([ready, optedOut, waiting, learner].map((c) => c.contact.id));
      const rows = (await listNudgeCandidates(db, 200)).filter((row) => mine.has(row.contactId));

      expect(rows.map((row) => [row.fullName, row.status])).toEqual([
        ["Riya Patel", "can_nudge"],
        ["Asha", "awaiting_reply"],
        ["Neha", "not_interested"],
      ]);
      expect(rows[0]).toMatchObject({
        interestedProgram: "Data Analytics",
        detailsKnown: 2,
        lastNudgedAt: null,
        conversationId: null,
      });
      expect(rows[1].lastNudgedAt).toEqual(expect.any(String));
      expect(rows[1].conversationId).toEqual(expect.any(String));
    }));
});
