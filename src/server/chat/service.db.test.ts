import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import type { DbExecutor } from "@/db";
import { botDecisions, contacts, llmCalls, messages, programs } from "@/db/schema";
import { NotFoundError, ValidationError } from "@/server/errors";
import { randomPhone, withRollback } from "@/test/db";
import type { BotTurn, TurnRunner } from "./bot";
import { getConversation, listConversations, sendMessage, startConversation } from "./service";
import type { TurnContext } from "./turn-context";

/** Stand-in for the LLM-backed runner: answers instantly and predictably. */
const echoRunner: TurnRunner = async (ctx) => ({
  reply: `You said: "${ctx.latest}"`,
  decision: { intent: null, action: "echo", extracted: {}, error: null },
  llmCalls: [],
  effects: { markNotInterested: false },
});

function send(
  db: DbExecutor,
  conversationId: string,
  input: { clientMessageId: string; text: string },
  runner: TurnRunner = echoRunner,
) {
  return sendMessage(db, conversationId, input, runner);
}

describe("startConversation", () => {
  it("creates a contact with the normalized phone and an empty conversation", () =>
    withRollback(async (db) => {
      const local = randomPhone().slice(3); // "+9199xxxxxxxx" -> "99xxxxxxxx" (10-digit local form)
      const result = await startConversation(db, local);

      expect(result.contact).toEqual({ phone: `+91${local}`, fullName: null, enrollment: null });
      expect(result.messages).toEqual([]);
    }));

  it("reuses the same contact when the number is typed differently, with a new conversation", () =>
    withRollback(async (db) => {
      const phone = randomPhone();
      const first = await startConversation(db, phone);
      const second = await startConversation(db, `${phone.slice(0, 3)} ${phone.slice(3)}`);

      expect(second.id).not.toBe(first.id);
      const rows = await db.select().from(contacts).where(eq(contacts.phone, phone));
      expect(rows).toHaveLength(1);
    }));

  it("reports enrollment for enrolled learners", () =>
    withRollback(async (db) => {
      const [program] = await db
        .insert(programs)
        .values({ slug: `test-${randomUUID()}`, name: "Data Analytics" })
        .returning();
      const phone = randomPhone();
      await db.insert(contacts).values({
        phone,
        fullName: "Aarav Sharma",
        enrolledProgramId: program.id,
        enrolledCohort: "Cohort 12",
      });

      const result = await startConversation(db, phone);

      expect(result.contact).toEqual({
        phone,
        fullName: "Aarav Sharma",
        enrollment: { program: "Data Analytics", cohort: "Cohort 12" },
      });
    }));

  it("rejects an invalid phone number and saves nothing", () =>
    withRollback(async (db) => {
      const before = await db.select().from(contacts);
      await expect(startConversation(db, "12345")).rejects.toBeInstanceOf(ValidationError);
      const after = await db.select().from(contacts);
      expect(after).toHaveLength(before.length);
    }));
});

describe("sendMessage", () => {
  it("saves the user message, the bot reply and the decision log", () =>
    withRollback(async (db) => {
      const chat = await startConversation(db, randomPhone());
      const result = await send(db, chat.id, {
        clientMessageId: randomUUID(),
        text: "Hi there",
      });

      expect(result.duplicate).toBe(false);
      expect(result.userMessage).toMatchObject({ role: "user", content: "Hi there" });
      expect(result.botMessage).toMatchObject({ role: "bot", content: 'You said: "Hi there"' });

      const [decision] = await db
        .select()
        .from(botDecisions)
        .where(eq(botDecisions.messageId, result.userMessage.id));
      expect(decision).toMatchObject({
        action: "echo",
        intent: null,
        replyMessageId: result.botMessage.id,
      });
    }));

  it("keeps user and bot messages in order even though they share a timestamp", () =>
    withRollback(async (db) => {
      const chat = await startConversation(db, randomPhone());
      const first = await send(db, chat.id, { clientMessageId: randomUUID(), text: "one" });
      await send(db, chat.id, { clientMessageId: randomUUID(), text: "two" });

      // Inside one transaction now() never changes, so created_at alone can't order these.
      expect(first.userMessage.createdAt).toBe(first.botMessage.createdAt);

      const detail = await getConversation(db, chat.id);
      expect(detail.messages.map((m) => `${m.role}:${m.content}`)).toEqual([
        "user:one",
        'bot:You said: "one"',
        "user:two",
        'bot:You said: "two"',
      ]);
    }));

  it("returns the original reply for a repeated clientMessageId and saves nothing new", () =>
    withRollback(async (db) => {
      const chat = await startConversation(db, randomPhone());
      const input = { clientMessageId: randomUUID(), text: "Hello" };

      const first = await send(db, chat.id, input);
      const repeat = await send(db, chat.id, input);

      expect(repeat.duplicate).toBe(true);
      expect(repeat.userMessage.id).toBe(first.userMessage.id);
      expect(repeat.botMessage.id).toBe(first.botMessage.id);

      const saved = await db.select().from(messages).where(eq(messages.conversationId, chat.id));
      expect(saved).toHaveLength(2);
    }));

  it("throws NotFoundError for an unknown conversation", () =>
    withRollback(async (db) => {
      await expect(
        send(db, randomUUID(), { clientMessageId: randomUUID(), text: "Hi" }),
      ).rejects.toBeInstanceOf(NotFoundError);
    }));
});

describe("listConversations / getConversation", () => {
  it("lists the most recently active conversation first, with a last-message preview", () =>
    withRollback(async (db) => {
      const older = await startConversation(db, randomPhone());
      const newer = await startConversation(db, randomPhone());
      // now() is frozen inside the test transaction, so set activity times explicitly.
      await send(db, newer.id, { clientMessageId: randomUUID(), text: "latest" });
      await db.execute(
        sql`UPDATE conversations SET updated_at = now() - interval '1 hour' WHERE id = ${older.id}`,
      );

      const list = await listConversations(db, 50);
      const ids = list.map((c) => c.id);

      expect(ids.indexOf(newer.id)).toBeLessThan(ids.indexOf(older.id));
      expect(list.find((c) => c.id === newer.id)?.lastMessage).toEqual({
        role: "bot",
        content: 'You said: "latest"',
      });
      expect(list.find((c) => c.id === older.id)?.lastMessage).toBeNull();
    }));

  it("throws NotFoundError for an unknown conversation", () =>
    withRollback(async (db) => {
      await expect(getConversation(db, randomUUID())).rejects.toBeInstanceOf(NotFoundError);
    }));
});

describe("sendMessage: bot turn wiring", () => {
  it("gives the bot the contact's facts, earlier messages and the program list", () =>
    withRollback(async (db) => {
      const [program] = await db
        .insert(programs)
        .values({ slug: `test-${randomUUID()}`, name: "Data Analytics" })
        .returning();
      const phone = randomPhone();
      await db.insert(contacts).values({
        phone,
        fullName: "Aarav Sharma",
        enrolledProgramId: program.id,
        enrolledCohort: "Cohort 12",
      });
      const chat = await startConversation(db, phone);
      await send(db, chat.id, { clientMessageId: randomUUID(), text: "first" });

      let seen: TurnContext | undefined;
      const capture: TurnRunner = async (ctx) => {
        seen = ctx;
        return echoRunner(ctx);
      };
      await send(db, chat.id, { clientMessageId: randomUUID(), text: "second" }, capture);

      expect(seen?.latest).toBe("second");
      expect(seen?.history).toEqual([
        { role: "user", content: "first" },
        { role: "bot", content: 'You said: "first"' },
      ]);
      expect(seen?.contact).toMatchObject({
        phone,
        fullName: "Aarav Sharma",
        enrollment: { program: "Data Analytics", cohort: "Cohort 12" },
      });
      expect(seen?.programs).toContainEqual({ slug: program.slug, name: "Data Analytics" });
    }));

  it("saves each LLM call linked to the decision", () =>
    withRollback(async (db) => {
      const chat = await startConversation(db, randomPhone());
      const call = {
        purpose: "understand" as const,
        promptVersion: "understand.v1",
        requestedModel: "test/model",
        servedModel: "test/model",
        status: "ok" as const,
        attempts: 1,
        latencyMs: 420,
        promptTokens: 900,
        completionTokens: 80,
        costUsd: 0.000026,
        generationId: "gen-1",
        errorCode: null,
        errorMessage: null,
        rawOutput: '{"intent":"greeting"}',
      };
      const withCalls: TurnRunner = async (ctx) => ({
        ...(await echoRunner(ctx)),
        decision: { intent: "greeting", action: "greet", extracted: { intent: "greeting" }, error: null },
        llmCalls: [call, { ...call, purpose: "reply", promptVersion: "reply.v1", rawOutput: "Hi!" }],
      });

      const result = await send(db, chat.id, { clientMessageId: randomUUID(), text: "hi" }, withCalls);

      const [decision] = await db
        .select()
        .from(botDecisions)
        .where(eq(botDecisions.messageId, result.userMessage.id));
      expect(decision).toMatchObject({ intent: "greeting", action: "greet" });
      const calls = await db.select().from(llmCalls).where(eq(llmCalls.decisionId, decision.id));
      expect(calls.map((c) => [c.purpose, c.costUsd, c.latencyMs])).toEqual([
        ["understand", 0.000026, 420],
        ["reply", 0.000026, 420],
      ]);
    }));

  it("marks the contact as not interested when the turn says so", () =>
    withRollback(async (db) => {
      const phone = randomPhone();
      const chat = await startConversation(db, phone);
      const optOut: TurnRunner = async (ctx) => ({
        ...(await echoRunner(ctx)),
        effects: { markNotInterested: true },
      });

      await send(db, chat.id, { clientMessageId: randomUUID(), text: "stop messaging me" }, optOut);

      const [contact] = await db.select().from(contacts).where(eq(contacts.phone, phone));
      expect(contact.notInterestedAt).toBeInstanceOf(Date);
    }));

  it("saves nothing if the turn crashes unexpectedly", () =>
    withRollback(async (db) => {
      const chat = await startConversation(db, randomPhone());
      const broken: TurnRunner = async (): Promise<BotTurn> => {
        throw new Error("bug in the bot");
      };

      await expect(
        send(db, chat.id, { clientMessageId: randomUUID(), text: "hello" }, broken),
      ).rejects.toThrow("bug in the bot");

      const saved = await db.select().from(messages).where(eq(messages.conversationId, chat.id));
      expect(saved).toEqual([]);
    }));
});
