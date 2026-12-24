/**
 * Chat use cases: start a conversation, list/read conversations, send a message.
 * Every function takes a DbExecutor (the db or an open transaction) so it can
 * be tested inside a rolled-back transaction.
 */
import { and, desc, eq, isNull, lt, ne, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import type { DbExecutor } from "@/db";
import {
  botDecisions,
  contacts,
  conversations,
  leads,
  llmCalls,
  messages,
  nudges,
  programs,
  tickets,
} from "@/db/schema";
import type {
  ChatMessage,
  ContactSummary,
  ConversationDetail,
  MessageCard,
  ConversationSummary,
  SendMessageResult,
} from "@/lib/chat/contracts";
import { normalizePhone } from "@/lib/phone";
import { NotFoundError, ValidationError } from "@/server/errors";
import { markNudgeReplied } from "@/server/nudges/service";
import type { ApplyEffects, TurnRunner } from "./bot";
import { NOTHING_APPLIED, type AppliedEffects, type TicketEffect, type TurnEffects } from "./decide";
import { loadCards } from "./cards";
import type { LeadField } from "./lead-details";
import type { TurnContext } from "./turn-context";

// ---------- mapping helpers ----------

type MessageRow = typeof messages.$inferSelect;

function toChatMessage(row: MessageRow, extra: { nudge?: boolean; card?: MessageCard | null } = {}): ChatMessage {
  return {
    id: row.id,
    role: row.role,
    content: row.content,
    createdAt: row.createdAt.toISOString(),
    nudge: extra.nudge ?? false,
    card: extra.card ?? null,
  };
}

/** Names of the programs this contact has signed up for (leads), oldest first. */
const leadProgramNames = sql<string[]>`coalesce((
  SELECT json_agg(p.name ORDER BY l.created_at)
  FROM ${leads} l
  JOIN ${programs} p ON p.id = l.program_id
  WHERE l.contact_id = ${contacts.id}
), '[]'::json)`;

/** Columns needed for a ContactSummary. Requires `programs` left-joined on the enrolled program. */
const contactSummaryColumns = {
  phone: contacts.phone,
  fullName: contacts.fullName,
  enrolledProgram: programs.name,
  enrolledCohort: contacts.enrolledCohort,
  leadPrograms: leadProgramNames,
};

type ContactSummaryRow = {
  phone: string;
  fullName: string | null;
  enrolledProgram: string | null;
  enrolledCohort: string | null;
  leadPrograms: string[];
};

function toContactSummary(row: ContactSummaryRow): ContactSummary {
  return {
    phone: row.phone,
    fullName: row.fullName,
    enrollment:
      row.enrolledProgram && row.enrolledCohort
        ? { program: row.enrolledProgram, cohort: row.enrolledCohort }
        : null,
    leadPrograms: row.leadPrograms,
  };
}

async function loadContactSummary(db: DbExecutor, contactId: string): Promise<ContactSummary> {
  const [row] = await db
    .select(contactSummaryColumns)
    .from(contacts)
    .leftJoin(programs, eq(programs.id, contacts.enrolledProgramId))
    .where(eq(contacts.id, contactId));
  return toContactSummary(row);
}

// ---------- use cases ----------

/**
 * Opens the chat for a phone number, like WhatsApp: one chat per person. A
 * known number reopens that person's most recent chat; a new number creates
 * the contact and an empty chat. `created` says which happened.
 */
export async function startConversation(
  db: DbExecutor,
  rawPhone: string,
): Promise<{ conversation: ConversationDetail; created: boolean }> {
  const phone = normalizePhone(rawPhone);
  if (!phone) {
    throw new ValidationError(
      "That doesn't look like a valid phone number. Use a 10-digit mobile number or include the country code, like +919800000001.",
    );
  }

  return db.transaction(async (tx) => {
    // Insert-if-missing in one statement: safe even if two chats open at once.
    await tx.insert(contacts).values({ phone }).onConflictDoNothing({ target: contacts.phone });

    // Lock the person, so two "New chat" clicks for the same new number can't
    // both see "no chat yet" and create two. (Older data may still hold several
    // chats per person, so this isn't a DB constraint; see docs/decisions.md.)
    const [{ contactId }] = await tx
      .select({ contactId: contacts.id })
      .from(contacts)
      .where(eq(contacts.phone, phone))
      .for("update");

    const [existing] = await tx
      .select({ id: conversations.id })
      .from(conversations)
      .where(eq(conversations.contactId, contactId))
      .orderBy(desc(conversations.updatedAt))
      .limit(1);
    if (existing) {
      return { conversation: await getConversation(tx, existing.id), created: false };
    }

    const [conversation] = await tx
      .insert(conversations)
      .values({ contactId })
      .returning({ id: conversations.id });
    return {
      conversation: { id: conversation.id, contact: await loadContactSummary(tx, contactId), messages: [] },
      created: true,
    };
  });
}

/** Most recently active conversations first, each with its last message as a preview. */
export async function listConversations(
  db: DbExecutor,
  limit: number,
): Promise<ConversationSummary[]> {
  const lastMessage = sql<Pick<ChatMessage, "role" | "content"> | null>`(
    SELECT json_build_object('role', m.role, 'content', m.content)
    FROM ${messages} m
    WHERE m.conversation_id = ${conversations.id}
    ORDER BY m.seq DESC
    LIMIT 1
  )`;

  const rows = await db
    .select({
      id: conversations.id,
      updatedAt: conversations.updatedAt,
      lastMessage,
      ...contactSummaryColumns,
    })
    .from(conversations)
    .innerJoin(contacts, eq(contacts.id, conversations.contactId))
    .leftJoin(programs, eq(programs.id, contacts.enrolledProgramId))
    .orderBy(desc(conversations.updatedAt))
    .limit(limit);

  return rows.map((row) => ({
    id: row.id,
    contact: toContactSummary(row),
    lastMessage: row.lastMessage,
    updatedAt: row.updatedAt.toISOString(),
  }));
}

/** One conversation with its contact and all messages in display order. */
export async function getConversation(
  db: DbExecutor,
  conversationId: string,
): Promise<ConversationDetail> {
  const [row] = await db
    .select({ id: conversations.id, ...contactSummaryColumns })
    .from(conversations)
    .innerJoin(contacts, eq(contacts.id, conversations.contactId))
    .leftJoin(programs, eq(programs.id, contacts.enrolledProgramId))
    .where(eq(conversations.id, conversationId));
  if (!row) throw new NotFoundError("Conversation");

  const messageRows = await db
    .select({ message: messages, nudgeId: nudges.id, effects: botDecisions.effects })
    .from(messages)
    .leftJoin(nudges, eq(nudges.messageId, messages.id))
    // A bot reply's decision says what it changed (for its card).
    .leftJoin(botDecisions, eq(botDecisions.replyMessageId, messages.id))
    .where(eq(messages.conversationId, conversationId))
    .orderBy(messages.seq);

  const cards = await loadCards(
    db,
    messageRows.flatMap((r) =>
      r.effects ? [{ replyMessageId: r.message.id, effects: r.effects as Partial<AppliedEffects> }] : [],
    ),
  );

  return {
    id: row.id,
    contact: toContactSummary(row),
    messages: messageRows.map((r) =>
      toChatMessage(r.message, { nudge: r.nudgeId !== null, card: cards.get(r.message.id) }),
    ),
  };
}

/** How many earlier messages the bot sees. Enough for context, bounded for cost. */
const HISTORY_LIMIT = 20;

/**
 * Handles one user message: saves it, runs the bot turn, saves the reply, the
 * decision log, every LLM call and any effects. All in one transaction, so a
 * failure saves nothing.
 *
 * The LLM calls run while the conversation row is locked. That keeps turns in
 * one chat strictly in order, at the cost of holding a DB connection for a few
 * seconds per turn (see docs/decisions.md).
 */
export async function sendMessage(
  db: DbExecutor,
  conversationId: string,
  input: { clientMessageId: string; text: string },
  runTurn: TurnRunner,
): Promise<SendMessageResult> {
  return db.transaction(async (tx) => {
    // Lock this conversation's row until the transaction ends, so two messages
    // in the same chat are handled one after the other, never interleaved.
    const [conversation] = await tx
      .select({ id: conversations.id, contactId: conversations.contactId })
      .from(conversations)
      .where(eq(conversations.id, conversationId))
      .for("update");
    if (!conversation) throw new NotFoundError("Conversation");

    const [userRow] = await tx
      .insert(messages)
      .values({
        conversationId,
        role: "user",
        content: input.text,
        clientMessageId: input.clientMessageId,
      })
      .onConflictDoNothing({ target: [messages.conversationId, messages.clientMessageId] })
      .returning();

    // No row back = this clientMessageId was already handled (double click,
    // network retry). Return the original reply instead of answering twice.
    if (!userRow) return replayTurn(tx, conversationId, conversation.contactId, input.clientMessageId);

    // Also lock the person. Two chats with the same person (say, two browser
    // tabs) could otherwise both see "no lead yet" and race to create one.
    // Lock order is always conversation, then contact, so turns can't deadlock.
    await tx
      .select({ id: contacts.id })
      .from(contacts)
      .where(eq(contacts.id, conversation.contactId))
      .for("update");

    // Any message counts as a reply to an outstanding nudge, so the admin can nudge again later.
    await markNudgeReplied(tx, conversation.contactId);

    const context = await loadTurnContext(tx, conversation.contactId, conversationId, userRow);

    // The bot calls this between deciding and replying, so its reply can
    // mention what was saved (a ticket ID). Same transaction as everything else.
    let applied: AppliedEffects | null = null;
    const apply: ApplyEffects = async (effects) => {
      if (applied) throw new Error("applyEffects called twice in one turn");
      applied = await applyEffects(tx, conversation.contactId, conversationId, effects);
      return applied;
    };
    const turn = await runTurn(context, apply);

    const [botRow] = await tx
      .insert(messages)
      .values({ conversationId, role: "bot", content: turn.reply })
      .returning();

    const [decision] = await tx
      .insert(botDecisions)
      .values({
        conversationId,
        messageId: userRow.id,
        replyMessageId: botRow.id,
        ...turn.decision,
        // What the service really applied, not what the runner claims.
        effects: applied ?? NOTHING_APPLIED,
      })
      .returning({ id: botDecisions.id });

    if (turn.llmCalls.length > 0) {
      await tx
        .insert(llmCalls)
        .values(turn.llmCalls.map((call) => ({ ...call, decisionId: decision.id })));
    }

    await tx
      .update(conversations)
      .set({ updatedAt: new Date() })
      .where(eq(conversations.id, conversationId));

    const cards = await loadCards(tx, [{ replyMessageId: botRow.id, effects: applied ?? NOTHING_APPLIED }]);
    return {
      userMessage: toChatMessage(userRow),
      botMessage: toChatMessage(botRow, { card: cards.get(botRow.id) }),
      duplicate: false,
      // The person as they are now: a new name, sign-up or ticket shows at once.
      contact: await loadContactSummary(tx, conversation.contactId),
    };
  });
}

/** Applies the decided database changes. Runs inside the turn's transaction. */
async function applyEffects(
  tx: DbExecutor,
  contactId: string,
  conversationId: string,
  effects: TurnEffects,
): Promise<AppliedEffects> {
  const savedFields = Object.keys(effects.saveDetails) as LeadField[];
  const contactChanges = {
    ...effects.saveDetails,
    ...(effects.interestedProgramId !== null && { interestedProgramId: effects.interestedProgramId }),
  };
  if (Object.keys(contactChanges).length > 0) {
    await tx.update(contacts).set(contactChanges).where(eq(contacts.id, contactId));
  }

  // A correction ("actually my email is ...") also fixes leads already handed to sales.
  let leadsUpdated = 0;
  if (savedFields.length > 0) {
    const updated = await tx
      .update(leads)
      .set(effects.saveDetails)
      .where(eq(leads.contactId, contactId))
      .returning({ id: leads.id });
    leadsUpdated = updated.length;
  }

  const leadId =
    effects.createLeadProgramId === null
      ? null
      : await createLead(tx, contactId, conversationId, effects.createLeadProgramId);

  const ticket = effects.ticket && (await applyTicket(tx, contactId, conversationId, effects.ticket));

  let markedNotInterested = false;
  if (effects.markNotInterested) {
    const marked = await tx
      .update(contacts)
      .set({ notInterestedAt: new Date() })
      .where(and(eq(contacts.id, contactId), isNull(contacts.notInterestedAt)))
      .returning({ id: contacts.id });
    markedNotInterested = marked.length > 0;
  }

  return {
    savedFields,
    leadsUpdated,
    interestedProgramId: effects.interestedProgramId,
    leadId,
    markedNotInterested,
    ticket,
  };
}

/**
 * Creates a ticket, or adds a note to one of this conversation's tickets.
 * The conversation row is locked for the whole turn, so "decide create, then
 * insert" can't race; the unique (conversation, category) constraint backs it up.
 */
async function applyTicket(
  tx: DbExecutor,
  contactId: string,
  conversationId: string,
  effect: TicketEffect,
): Promise<{ number: number; created: boolean }> {
  if (effect.kind === "create") {
    const [row] = await tx
      .insert(tickets)
      .values({
        contactId,
        conversationId,
        category: effect.category,
        summary: effect.summary,
        details: effect.details,
      })
      .returning({ number: tickets.ticketNumber });
    return { number: row.number, created: true };
  }

  const [row] = await tx
    .update(tickets)
    .set({
      // Append the note on a new line; concat_ws skips the empty first value.
      details: sql`concat_ws(${"\n"}::text, nullif(${tickets.details}, ''), ${effect.note}::text)`,
    })
    .where(
      and(
        eq(tickets.conversationId, conversationId),
        eq(tickets.ticketNumber, effect.ticketNumber),
        eq(tickets.status, "open"),
      ),
    )
    .returning({ number: tickets.ticketNumber });
  if (!row) {
    // decide() only updates open tickets it was shown for this conversation, and
    // the conversation is locked, so this is a bug. Throwing saves nothing.
    throw new Error(`Open ticket ${effect.ticketNumber} not found in this conversation`);
  }
  return { number: row.number, created: false };
}

/**
 * Creates the lead from the contact as it is now (details were just saved).
 * The unique (contact, program) constraint is the final guard against duplicates;
 * with the contact row locked it should never be hit, and if it is, the existing
 * lead stands and null is returned.
 */
async function createLead(
  tx: DbExecutor,
  contactId: string,
  conversationId: string,
  programId: number,
): Promise<string | null> {
  const [contact] = await tx
    .select({
      phone: contacts.phone,
      fullName: contacts.fullName,
      email: contacts.email,
      yearsExperience: contacts.yearsExperience,
      currentPosition: contacts.currentPosition,
    })
    .from(contacts)
    .where(eq(contacts.id, contactId));
  const { phone, fullName, email, yearsExperience, currentPosition } = contact;
  if (fullName === null || email === null || yearsExperience === null || currentPosition === null) {
    // decide() only asks for a lead when every detail is known, so this is a bug.
    // Throwing rolls the whole turn back instead of saving a half-finished state.
    throw new Error("Lead requested but the contact's details are incomplete");
  }

  const [lead] = await tx
    .insert(leads)
    .values({ contactId, programId, conversationId, phone, fullName, email, yearsExperience, currentPosition })
    .onConflictDoNothing({ target: [leads.contactId, leads.programId] })
    .returning({ id: leads.id });
  return lead?.id ?? null;
}

async function loadTurnContext(
  db: DbExecutor,
  contactId: string,
  conversationId: string,
  latest: MessageRow,
): Promise<TurnContext> {
  const enrolled = alias(programs, "enrolled_program");
  const interested = alias(programs, "interested_program");
  const [contact] = await db
    .select({
      phone: contacts.phone,
      fullName: contacts.fullName,
      email: contacts.email,
      yearsExperience: contacts.yearsExperience,
      currentPosition: contacts.currentPosition,
      enrolledSlug: enrolled.slug,
      enrolledProgram: enrolled.name,
      enrolledCohort: contacts.enrolledCohort,
      interestedId: interested.id,
      interestedSlug: interested.slug,
      interestedName: interested.name,
    })
    .from(contacts)
    .leftJoin(enrolled, eq(enrolled.id, contacts.enrolledProgramId))
    .leftJoin(interested, eq(interested.id, contacts.interestedProgramId))
    .where(eq(contacts.id, contactId));

  const leadPrograms = await db
    .select({ slug: programs.slug })
    .from(leads)
    .innerJoin(programs, eq(programs.id, leads.programId))
    .where(eq(leads.contactId, contactId));

  // Newest N before the latest message, then flipped to oldest-first.
  const recent = await db
    .select({ role: messages.role, content: messages.content })
    .from(messages)
    .where(and(eq(messages.conversationId, conversationId), lt(messages.seq, latest.seq)))
    .orderBy(desc(messages.seq))
    .limit(HISTORY_LIMIT);

  const ticketRows = await db
    .select({ number: tickets.ticketNumber, category: tickets.category })
    .from(tickets)
    // Resolved tickets are done: a new message about the same kind of problem opens a new ticket.
    .where(and(eq(tickets.conversationId, conversationId), eq(tickets.status, "open")))
    .orderBy(tickets.ticketNumber);

  // The bot's last real action. Fallback turns (LLM down, no key) are skipped,
  // so an outage right after the clarifying question doesn't make it ask twice.
  const [previous] = await db
    .select({ action: botDecisions.action })
    .from(botDecisions)
    .innerJoin(messages, eq(messages.id, botDecisions.messageId))
    .where(and(eq(botDecisions.conversationId, conversationId), ne(botDecisions.action, "fallback")))
    .orderBy(desc(messages.seq))
    .limit(1);

  const programOptions = await db
    .select({ id: programs.id, slug: programs.slug, name: programs.name })
    .from(programs)
    .orderBy(programs.id);

  return {
    contact: {
      phone: contact.phone,
      fullName: contact.fullName,
      email: contact.email,
      yearsExperience: contact.yearsExperience,
      currentPosition: contact.currentPosition,
      enrollment:
        contact.enrolledSlug && contact.enrolledProgram && contact.enrolledCohort
          ? {
              programSlug: contact.enrolledSlug,
              program: contact.enrolledProgram,
              cohort: contact.enrolledCohort,
            }
          : null,
      interestedProgram:
        contact.interestedId !== null && contact.interestedSlug && contact.interestedName
          ? { id: contact.interestedId, slug: contact.interestedSlug, name: contact.interestedName }
          : null,
      leadProgramSlugs: leadPrograms.map((row) => row.slug),
    },
    history: recent.reverse(),
    latest: latest.content,
    programs: programOptions,
    tickets: ticketRows,
    lastAction: previous?.action ?? null,
  };
}

async function replayTurn(
  db: DbExecutor,
  conversationId: string,
  contactId: string,
  clientMessageId: string,
): Promise<SendMessageResult> {
  const reply = alias(messages, "reply");
  const [row] = await db
    .select({ user: messages, bot: reply, effects: botDecisions.effects })
    .from(messages)
    .innerJoin(botDecisions, eq(botDecisions.messageId, messages.id))
    .innerJoin(reply, eq(reply.id, botDecisions.replyMessageId))
    .where(
      and(
        eq(messages.conversationId, conversationId),
        eq(messages.clientMessageId, clientMessageId),
      ),
    );
  if (!row) {
    // Can't happen while message + reply are written in one transaction.
    throw new Error(`Stored turn for client message ${clientMessageId} has no reply`);
  }
  // The same card the original reply had, so a retried send looks identical.
  const cards = await loadCards(db, [
    { replyMessageId: row.bot.id, effects: row.effects as Partial<AppliedEffects> },
  ]);
  return {
    userMessage: toChatMessage(row.user),
    botMessage: toChatMessage(row.bot, { card: cards.get(row.bot.id) }),
    duplicate: true,
    contact: await loadContactSummary(db, contactId),
  };
}
