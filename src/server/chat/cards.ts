/**
 * Result cards: the lead or ticket a bot reply created, shown under the reply.
 * Worked out from bot_decisions.effects (what the turn really changed), so no
 * extra column is needed, and a ticket's status is read live (it shows
 * "resolved" once support resolves it).
 */
import { eq, inArray } from "drizzle-orm";

import type { DbExecutor } from "@/db";
import { leads, programs, tickets } from "@/db/schema";
import type { MessageCard } from "@/lib/chat/contracts";
import type { AppliedEffects } from "./decide";

type CardSource = { replyMessageId: string; effects: Partial<AppliedEffects> };
type LeadFact = { program: string };
type TicketFact = { category: Extract<MessageCard, { kind: "ticket" }>["category"]; status: "open" | "resolved" };

/** Pure: the card for one turn's effects. A ticket wins over a lead (a turn does one or the other). */
export function cardFor(
  effects: Partial<AppliedEffects>,
  leadsById: Map<string, LeadFact>,
  ticketsByNumber: Map<number, TicketFact>,
): MessageCard | null {
  if (effects.ticket) {
    const ticket = ticketsByNumber.get(effects.ticket.number);
    if (ticket) {
      return { kind: "ticket", ticketNumber: effects.ticket.number, created: effects.ticket.created, ...ticket };
    }
  }
  if (effects.leadId) {
    const lead = leadsById.get(effects.leadId);
    if (lead) return { kind: "lead", program: lead.program };
  }
  return null;
}

/** Cards for many bot replies at once: two batched queries, not one per message. */
export async function loadCards(db: DbExecutor, sources: CardSource[]): Promise<Map<string, MessageCard>> {
  const leadIds = sources.flatMap((s) => (s.effects.leadId ? [s.effects.leadId] : []));
  const ticketNumbers = sources.flatMap((s) => (s.effects.ticket ? [s.effects.ticket.number] : []));

  const [leadRows, ticketRows] = await Promise.all([
    leadIds.length === 0
      ? []
      : db
          .select({ id: leads.id, program: programs.name })
          .from(leads)
          .innerJoin(programs, eq(programs.id, leads.programId))
          .where(inArray(leads.id, leadIds)),
    ticketNumbers.length === 0
      ? []
      : db
          .select({ number: tickets.ticketNumber, category: tickets.category, status: tickets.status })
          .from(tickets)
          .where(inArray(tickets.ticketNumber, ticketNumbers)),
  ]);

  const leadsById = new Map(leadRows.map((row) => [row.id, { program: row.program }]));
  const ticketsByNumber = new Map(ticketRows.map((row) => [row.number, { category: row.category, status: row.status }]));
  const cards = new Map<string, MessageCard>();
  for (const source of sources) {
    const card = cardFor(source.effects, leadsById, ticketsByNumber);
    if (card) cards.set(source.replyMessageId, card);
  }
  return cards;
}
