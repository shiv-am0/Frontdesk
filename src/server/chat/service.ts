/**
 * Chat use cases: start a conversation, list/read conversations, send a message.
 * Every function takes a DbExecutor (the db or an open transaction) so it can
 * be tested inside a rolled-back transaction.
 */
import { and, desc, eq, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import type { DbExecutor } from "@/db";
import { botDecisions, contacts, conversations, messages, programs } from "@/db/schema";
import type {
  ChatMessage,
  ContactSummary,
  ConversationDetail,
  ConversationSummary,
  SendMessageResult,
} from "@/lib/chat/contracts";
import { normalizePhone } from "@/lib/phone";
import { NotFoundError, ValidationError } from "@/server/errors";
import { decideReply } from "./bot";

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

/**
 * Handles one user message: saves it, decides the reply, saves the reply and
 * the decision log. All in one transaction, so a failure saves nothing.
 */
export async function sendMessage(
  db: DbExecutor,
  conversationId: string,
  input: { clientMessageId: string; text: string },
): Promise<SendMessageResult> {
  return db.transaction(async (tx) => {
    // Lock this conversation's row until the transaction ends, so two messages
    // in the same chat are handled one after the other, never interleaved.
    const [conversation] = await tx
      .select({ id: conversations.id })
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

    const turn = decideReply(input.text);

    const [botRow] = await tx
      .insert(messages)
      .values({ conversationId, role: "bot", content: turn.reply })
      .returning();

    await tx.insert(botDecisions).values({
      conversationId,
      messageId: userRow.id,
      replyMessageId: botRow.id,
      ...turn.decision,
    });

    await tx
      .update(conversations)
      .set({ updatedAt: new Date() })
      .where(eq(conversations.id, conversationId));

    return { userMessage: toChatMessage(userRow), botMessage: toChatMessage(botRow), duplicate: false };
  });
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
