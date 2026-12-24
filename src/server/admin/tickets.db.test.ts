import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { tickets } from "@/db/schema";
import { NotFoundError } from "@/server/errors";
import { createConversationFixture, withRollback } from "@/test/db";
import { resolveTicket } from "./tickets";

describe("resolveTicket", () => {
  it("marks an open ticket resolved, and a second click changes nothing", () =>
    withRollback(async (db) => {
      const { contact, conversation } = await createConversationFixture(db);
      const [ticket] = await db
        .insert(tickets)
        .values({ contactId: contact.id, conversationId: conversation.id, category: "login", summary: "x" })
        .returning();

      expect(await resolveTicket(db, ticket.ticketNumber)).toBe(true);
      expect(await resolveTicket(db, ticket.ticketNumber)).toBe(false);

      const [row] = await db.select().from(tickets).where(eq(tickets.id, ticket.id));
      expect(row.status).toBe("resolved");
    }));

  it("reports an unknown ticket number as not found", () =>
    withRollback(async (db) => {
      await expect(resolveTicket(db, 999_999_999)).rejects.toBeInstanceOf(NotFoundError);
    }));
});
