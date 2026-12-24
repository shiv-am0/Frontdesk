import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { contacts, leads, tickets } from "@/db/schema";
import { NotFoundError } from "@/server/errors";
import type { TurnRunner } from "@/server/chat/bot";
import { NO_EFFECTS, NOTHING_APPLIED } from "@/server/chat/decide";
import { sendMessage } from "@/server/chat/service";
import { createConversationFixture, randomPhone, withRollback } from "@/test/db";
import { listDecisions, listLeads, listTickets } from "./queries";

const leadValues = {
  fullName: "Priya Nair",
  email: "priya@example.com",
  yearsExperience: 0,
  currentPosition: "Student",
};

describe("listLeads", () => {
  it("lists leads newest first with the program name, up to the limit", () =>
    withRollback(async (db) => {
      const { program, contact, conversation } = await createConversationFixture(db);
      const base = { ...leadValues, contactId: contact.id, conversationId: conversation.id, phone: contact.phone };
      const [other] = await db.insert(contacts).values({ phone: randomPhone() }).returning();

      await db.insert(leads).values([
        { ...base, programId: program.id, createdAt: new Date("2026-12-20T10:00:00Z") },
        { ...base, contactId: other.id, programId: program.id, fullName: "Kunal", createdAt: new Date("2026-12-21T10:00:00Z") },
      ]);

      const rows = await listLeads(db, 10);
      expect(rows.map((r) => r.fullName)).toEqual(["Kunal", "Priya Nair"]);
      expect(rows[1]).toMatchObject({
        program: "Test Program",
        email: "priya@example.com",
        yearsExperience: 0,
        conversationId: conversation.id,
        createdAt: "2026-12-20T10:00:00.000Z",
      });
      expect(await listLeads(db, 1)).toHaveLength(1);
    }));
});

describe("listTickets", () => {
  it("lists tickets newest first with the learner's details", () =>
    withRollback(async (db) => {
      const { program, contact, conversation } = await createConversationFixture(db);
      await db
        .update(contacts)
        .set({ fullName: "Aarav Sharma", enrolledProgramId: program.id, enrolledCohort: "Cohort 12" })
        .where(eq(contacts.id, contact.id));
      const ticket = { contactId: contact.id, conversationId: conversation.id };
      await db.insert(tickets).values([
        { ...ticket, category: "login", summary: "OTP never arrives", details: "Tried resetting\nUses Android" },
        { ...ticket, category: "recording", summary: "Recording missing" },
      ]);

      const rows = await listTickets(db, 10);
      expect(rows.map((r) => r.category)).toEqual(["recording", "login"]);
      expect(rows[1]).toMatchObject({
        status: "open",
        summary: "OTP never arrives",
        details: "Tried resetting\nUses Android",
        conversationId: conversation.id,
        learner: {
          fullName: "Aarav Sharma",
          phone: contact.phone,
          enrollment: { program: "Test Program", cohort: "Cohort 12" },
        },
      });
      expect(rows[0].ticketNumber).toBeGreaterThan(rows[1].ticketNumber);
    }));
});

describe("listDecisions", () => {
  const call = {
    purpose: "understand" as const,
    promptVersion: "understand.v1",
    requestedModel: "test/model",
    servedModel: "test/model",
    status: "ok" as const,
    attempts: 1,
    latencyMs: 900,
    promptTokens: 900,
    completionTokens: 80,
    costUsd: 0.00015,
    generationId: "gen-1",
    errorCode: null,
    errorMessage: null,
    rawOutput: '{"intent":"greeting"}',
  };

  /** A turn with two LLM calls that "saved" a lead field. */
  const greetTurn: TurnRunner = async (_ctx, apply) => ({
    reply: "Hi!",
    decision: { intent: "greeting", action: "greet", extracted: { intent: "greeting" }, error: null },
    // Listed reply-first on purpose: the trace must still show understand first.
    llmCalls: [{ ...call, purpose: "reply", promptVersion: "reply.v1", rawOutput: "Hi!" }, call],
    applied: await apply(NO_EFFECTS),
  });
  /** A fallback turn: no key, so no LLM calls and nothing saved. */
  const noKeyTurn: TurnRunner = async () => ({
    reply: "No key",
    decision: { intent: null, action: "fallback", extracted: {}, error: "no_api_key" },
    llmCalls: [],
    applied: NOTHING_APPLIED,
  });

  it("returns each turn in message order with its LLM calls", () =>
    withRollback(async (db) => {
      const { conversation } = await createConversationFixture(db);
      const first = await sendMessage(db, conversation.id, { clientMessageId: randomUUID(), text: "hi" }, greetTurn);
      await sendMessage(db, conversation.id, { clientMessageId: randomUUID(), text: "hello?" }, noKeyTurn);

      const traces = await listDecisions(db, conversation.id);

      expect(traces.map((t) => t.action)).toEqual(["greet", "fallback"]);
      expect(traces[0]).toMatchObject({
        messageId: first.userMessage.id,
        replyMessageId: first.botMessage.id,
        intent: "greeting",
        effects: NOTHING_APPLIED,
      });
      expect(traces[0].llmCalls.map((c) => [c.purpose, c.promptVersion, c.costUsd])).toEqual([
        ["understand", "understand.v1", 0.00015],
        ["reply", "reply.v1", 0.00015],
      ]);
      expect(traces[1]).toMatchObject({ intent: null, error: "no_api_key", llmCalls: [] });
    }));

  it("returns an empty list for a conversation without messages", () =>
    withRollback(async (db) => {
      const { conversation } = await createConversationFixture(db);
      expect(await listDecisions(db, conversation.id)).toEqual([]);
    }));

  it("reports an unknown conversation as not found", () =>
    withRollback(async (db) => {
      await expect(listDecisions(db, randomUUID())).rejects.toBeInstanceOf(NotFoundError);
    }));
});
