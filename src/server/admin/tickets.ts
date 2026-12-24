/**
 * Support staff actions on tickets. Takes a DbExecutor so DB tests can run it
 * inside a rolled-back transaction.
 */
import { eq } from "drizzle-orm";

import type { DbExecutor } from "@/db";
import { tickets } from "@/db/schema";
import { NotFoundError } from "@/server/errors";

/**
 * Marks a ticket resolved. After this, the bot no longer adds messages to it,
 * and a new problem of the same kind opens a new ticket.
 * Returns false when it was already resolved (clicking twice is harmless).
 */
export async function resolveTicket(db: DbExecutor, ticketNumber: number): Promise<boolean> {
  const [ticket] = await db
    .select({ status: tickets.status })
    .from(tickets)
    .where(eq(tickets.ticketNumber, ticketNumber));
  if (!ticket) throw new NotFoundError("Ticket");
  if (ticket.status === "resolved") return false;

  await db.update(tickets).set({ status: "resolved" }).where(eq(tickets.ticketNumber, ticketNumber));
  return true;
}
