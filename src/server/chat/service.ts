/**
 * Chat use cases: start a conversation, list/read conversations, send a message.
 * Every function takes a DbExecutor (the db or an open transaction) so it can
 * be tested inside a rolled-back transaction.
 */
import { and, desc, eq, isNull, lt, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import type { DbExecutor } from "@/db";
import { botDecisions, contacts, conversations, llmCalls, messages, programs } from "@/db/schema";
import type {
  ChatMessage,
  ContactSummary,
  ConversationDetail,
  ConversationSummary,
  SendMessageResult,
} from "@/lib/chat/contracts";
import { normalizePhone } from "@/lib/phone";
import { NotFoundError, ValidationError } from "@/server/errors";
import type { TurnRunner } from "./bot";
import type { TurnContext } from "./turn-context";

// ---------- mapping helpers ----------

type MessageRow = typeof messages.$inferSelect;

function toChatMessage(row: MessageRow): ChatMessage {
  return {
    id: row.id,
    role: row.role,
    content: row.content,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Columns needed for a ContactSummary. Requires `programs` left-joined on the enrolled program. */
const contactSummaryColumns = {
  phone: contacts.phone,
  fullName: contacts.fullName,
  enrolledProgram: programs.name,
  enrolledCohort: contacts.enrolledCohort,
};

type ContactSummaryRow = {
  phone: string;
  fullName: string | null;
  enrolledProgram: string | null;
  enrolledCohort: string | null;
};

function toContactSummary(row: ContactSummaryRow): ContactSummary {
  return {
    phone: row.phone,
    fullName: row.fullName,
    enrollment:
      row.enrolledProgram && row.enrolledCohort
        ? { program: row.enrolledProgram, cohort: row.enrolledCohort }
        : null,
  };
}

// ---------- use cases ----------

/**
 * Opens a new conversation for a phone number, like opening a WhatsApp chat.
 * The contact is created on first contact and reused after that, so details
 * collected in earlier chats are kept.
 */
export async function startConversation(
  db: DbExecutor,
  rawPhone: string,
): Promise<ConversationDetail> {
  const phone = normalizePhone(rawPhone);
  if (!phone) {
    throw new ValidationError(
      "That doesn't look like a valid phone number. Use a 10-digit mobile number or include the country code, like +919800000001.",
    );
  }

  return db.transaction(async (tx) => {
    // Insert-if-missing in one statement: safe even if two chats open at once.
    await tx.insert(contacts).values({ phone }).onConflictDoNothing({ target: contacts.phone });

    const [contact] = await tx
      .select({ id: contacts.id, ...contactSummaryColumns })
      .from(contacts)
      .leftJoin(programs, eq(programs.id, contacts.enrolledProgramId))
      .where(eq(contacts.phone, phone));

    const [conversation] = await tx
      .insert(conversations)
      .values({ contactId: contact.id })
      .returning({ id: conversations.id });

    return { id: conversation.id, contact: toContactSummary(contact), messages: [] };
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
    .select()
    .from(messages)
    .where(eq(messages.conversationId, conversationId))
    .orderBy(messages.seq);

  return { id: row.id, contact: toContactSummary(row), messages: messageRows.map(toChatMessage) };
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
    if (!userRow) return replayTurn(tx, conversationId, input.clientMessageId);

    const context = await loadTurnContext(tx, conversation.contactId, conversationId, userRow);
    const turn = await runTurn(context);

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
      })
      .returning({ id: botDecisions.id });

    if (turn.llmCalls.length > 0) {
      await tx
        .insert(llmCalls)
        .values(turn.llmCalls.map((call) => ({ ...call, decisionId: decision.id })));
    }

    if (turn.effects.markNotInterested) {
      await tx
        .update(contacts)
        .set({ notInterestedAt: new Date() })
        .where(and(eq(contacts.id, conversation.contactId), isNull(contacts.notInterestedAt)));
    }

    await tx
      .update(conversations)
      .set({ updatedAt: new Date() })
      .where(eq(conversations.id, conversationId));

    return { userMessage: toChatMessage(userRow), botMessage: toChatMessage(botRow), duplicate: false };
  });
}

async function loadTurnContext(
  db: DbExecutor,
  contactId: string,
  conversationId: string,
  latest: MessageRow,
): Promise<TurnContext> {
  const [contact] = await db
    .select({
      phone: contacts.phone,
      fullName: contacts.fullName,
      email: contacts.email,
      yearsExperience: contacts.yearsExperience,
      currentPosition: contacts.currentPosition,
      enrolledProgram: programs.name,
      enrolledCohort: contacts.enrolledCohort,
    })
    .from(contacts)
    .leftJoin(programs, eq(programs.id, contacts.enrolledProgramId))
    .where(eq(contacts.id, contactId));

  // Newest N before the latest message, then flipped to oldest-first.
  const recent = await db
    .select({ role: messages.role, content: messages.content })
    .from(messages)
    .where(and(eq(messages.conversationId, conversationId), lt(messages.seq, latest.seq)))
    .orderBy(desc(messages.seq))
    .limit(HISTORY_LIMIT);

  const programOptions = await db
    .select({ slug: programs.slug, name: programs.name })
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
        contact.enrolledProgram && contact.enrolledCohort
          ? { program: contact.enrolledProgram, cohort: contact.enrolledCohort }
          : null,
    },
    history: recent.reverse(),
    latest: latest.content,
    programs: programOptions,
  };
}

async function replayTurn(
  db: DbExecutor,
  conversationId: string,
  clientMessageId: string,
): Promise<SendMessageResult> {
  const reply = alias(messages, "reply");
  const [row] = await db
    .select({ user: messages, bot: reply })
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
  return { userMessage: toChatMessage(row.user), botMessage: toChatMessage(row.bot), duplicate: true };
}
