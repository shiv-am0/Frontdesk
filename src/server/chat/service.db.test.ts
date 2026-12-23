import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { botDecisions, contacts, messages, programs } from "@/db/schema";
import { NotFoundError, ValidationError } from "@/server/errors";
import { randomPhone, withRollback } from "@/test/db";
import { getConversation, listConversations, sendMessage, startConversation } from "./service";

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
      const result = await sendMessage(db, chat.id, {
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
      const first = await sendMessage(db, chat.id, { clientMessageId: randomUUID(), text: "one" });
      await sendMessage(db, chat.id, { clientMessageId: randomUUID(), text: "two" });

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

      const first = await sendMessage(db, chat.id, input);
      const repeat = await sendMessage(db, chat.id, input);

      expect(repeat.duplicate).toBe(true);
      expect(repeat.userMessage.id).toBe(first.userMessage.id);
      expect(repeat.botMessage.id).toBe(first.botMessage.id);

      const saved = await db.select().from(messages).where(eq(messages.conversationId, chat.id));
      expect(saved).toHaveLength(2);
    }));

  it("throws NotFoundError for an unknown conversation", () =>
    withRollback(async (db) => {
      await expect(
        sendMessage(db, randomUUID(), { clientMessageId: randomUUID(), text: "Hi" }),
      ).rejects.toBeInstanceOf(NotFoundError);
    }));
});

describe("listConversations / getConversation", () => {
  it("lists the most recently active conversation first, with a last-message preview", () =>
    withRollback(async (db) => {
      const older = await startConversation(db, randomPhone());
      const newer = await startConversation(db, randomPhone());
      // now() is frozen inside the test transaction, so set activity times explicitly.
      await sendMessage(db, newer.id, { clientMessageId: randomUUID(), text: "latest" });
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
