/**
 * Proves the database itself rejects bad data, even if app code has a bug.
 * Runs against a real Postgres: `npm run test:db`.
 */
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { contacts, leads, messages, programs, tickets } from "@/db/schema";
import { PG, createConversationFixture, randomPhone, withRollback } from "@/test/db";

const completeLead = {
  fullName: "Test Person",
  email: "test@example.com",
  phone: "+919811111111",
  yearsExperience: 2.5,
  currentPosition: "Software Engineer at Acme",
};

describe("contacts", () => {
  it("rejects a phone number that is not in E.164 format", () =>
    withRollback(async (db) => {
      await expect(db.insert(contacts).values({ phone: "98000 00001" })).rejects.toMatchObject({
        cause: { code: PG.checkViolation, constraint: "contacts_phone_e164" },
      });
    }));

  it("rejects two contacts with the same phone number", () =>
    withRollback(async (db) => {
      const phone = randomPhone();
      await db.insert(contacts).values({ phone });
      await expect(db.insert(contacts).values({ phone })).rejects.toMatchObject({
        cause: { code: PG.uniqueViolation, constraint: "contacts_phone_unique" },
      });
    }));

  it("rejects an enrollment with a program but no cohort", () =>
    withRollback(async (db) => {
      const [program] = await db
        .insert(programs)
        .values({ slug: `test-${randomUUID()}`, name: "Test" })
        .returning();
      await expect(
        db.insert(contacts).values({ phone: randomPhone(), enrolledProgramId: program.id }),
      ).rejects.toMatchObject({
        cause: { code: PG.checkViolation, constraint: "contacts_enrollment_complete" },
      });
    }));
});

describe("leads", () => {
  it("allows one lead per contact per program, and rejects a second one", () =>
    withRollback(async (db) => {
      const { program, contact, conversation } = await createConversationFixture(db);
      const lead = {
        ...completeLead,
        contactId: contact.id,
        programId: program.id,
        conversationId: conversation.id,
      };

      await db.insert(leads).values(lead);
      await expect(db.insert(leads).values(lead)).rejects.toMatchObject({
        cause: { code: PG.uniqueViolation, constraint: "leads_contact_program_uq" },
      });
    }));

  it("allows the same contact to be a lead for a different program", () =>
    withRollback(async (db) => {
      const { program, contact, conversation } = await createConversationFixture(db);
      const [otherProgram] = await db
        .insert(programs)
        .values({ slug: `test-${randomUUID()}`, name: "Other" })
        .returning();
      const base = { ...completeLead, contactId: contact.id, conversationId: conversation.id };

      await db.insert(leads).values({ ...base, programId: program.id });
      await db.insert(leads).values({ ...base, programId: otherProgram.id });

      const rows = await db.select().from(leads).where(sql`${leads.contactId} = ${contact.id}`);
      expect(rows).toHaveLength(2);
    }));

  it("rejects an incomplete lead (missing email)", () =>
    withRollback(async (db) => {
      const { program, contact, conversation } = await createConversationFixture(db);
      // Raw SQL because the TypeScript types already forbid leaving email out.
      await expect(
        db.execute(sql`
          INSERT INTO leads (contact_id, program_id, conversation_id, full_name, phone, years_experience, current_position)
          VALUES (${contact.id}, ${program.id}, ${conversation.id}, 'No Email', '+919811111111', 1, 'Student')
        `),
      ).rejects.toMatchObject({ cause: { code: PG.notNullViolation, column: "email" } });
    }));
});

describe("tickets", () => {
  it("rejects a second open ticket for the same issue category in one conversation", () =>
    withRollback(async (db) => {
      const { contact, conversation } = await createConversationFixture(db);
      const ticket = {
        contactId: contact.id,
        conversationId: conversation.id,
        category: "recording" as const,
        summary: "Cannot see yesterday's session recording",
      };

      const [created] = await db.insert(tickets).values(ticket).returning();
      expect(created.ticketNumber).toBeGreaterThanOrEqual(1001);
      expect(created.status).toBe("open");

      await expect(db.insert(tickets).values(ticket)).rejects.toMatchObject({
        cause: { code: PG.uniqueViolation, constraint: "tickets_open_conversation_category_uq" },
      });
    }));

  it("allows a new ticket of the same category once the old one is resolved", () =>
    withRollback(async (db) => {
      const { contact, conversation } = await createConversationFixture(db);
      const ticket = { contactId: contact.id, conversationId: conversation.id, category: "login" as const, summary: "x" };
      await db.insert(tickets).values({ ...ticket, status: "resolved" });
      await db.insert(tickets).values(ticket);

      await expect(db.insert(tickets).values(ticket)).rejects.toMatchObject({
        cause: { code: PG.uniqueViolation, constraint: "tickets_open_conversation_category_uq" },
      });
    }));

  it("allows tickets for different categories in one conversation", () =>
    withRollback(async (db) => {
      const { contact, conversation } = await createConversationFixture(db);
      const base = { contactId: contact.id, conversationId: conversation.id, summary: "x" };
      await db.insert(tickets).values({ ...base, category: "login" });
      await db.insert(tickets).values({ ...base, category: "payment" });
    }));
});

describe("messages", () => {
  it("rejects the same client message id twice in a conversation (double submit)", () =>
    withRollback(async (db) => {
      const { conversation } = await createConversationFixture(db);
      const message = {
        conversationId: conversation.id,
        role: "user" as const,
        content: "Hi",
        clientMessageId: randomUUID(),
      };
      await db.insert(messages).values(message);
      await expect(db.insert(messages).values(message)).rejects.toMatchObject({
        cause: { code: PG.uniqueViolation, constraint: "messages_conversation_client_message_uq" },
      });
    }));

  it("allows many bot messages without a client message id", () =>
    withRollback(async (db) => {
      const { conversation } = await createConversationFixture(db);
      const botMessage = { conversationId: conversation.id, role: "bot" as const, content: "Hello!" };
      await db.insert(messages).values([botMessage, botMessage]);
    }));

  it("rejects blank message content", () =>
    withRollback(async (db) => {
      const { conversation } = await createConversationFixture(db);
      await expect(
        db.insert(messages).values({ conversationId: conversation.id, role: "user", content: "   " }),
      ).rejects.toMatchObject({
        cause: { code: PG.checkViolation, constraint: "messages_content_not_blank" },
      });
    }));
});
