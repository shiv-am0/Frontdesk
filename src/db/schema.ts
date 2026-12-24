import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

// Rules that must never break are enforced here, in the database, so that a bug
// in application code cannot create bad data. Columns that later slices need
// (conversation flow state, nudge tracking) are added by those slices' migrations.

const createdAt = () =>
  timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

// ---------- enums ----------

export const conversationOrigin = pgEnum("conversation_origin", ["inbound", "nudge"]);
export const messageRole = pgEnum("message_role", ["user", "bot"]);
export const ticketCategory = pgEnum("ticket_category", [
  "login",
  "payment",
  "recording",
  "other",
]);
export const ticketStatus = pgEnum("ticket_status", ["open", "resolved"]);
export const llmCallPurpose = pgEnum("llm_call_purpose", ["understand", "reply"]);
export const llmCallStatus = pgEnum("llm_call_status", ["ok", "error"]);

// ---------- tables ----------

/** Programs on offer. The LLM's "PM course" must map to one of these rows. */
export const programs = pgTable("programs", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  createdAt: createdAt(),
});

/**
 * A person, identified by phone number (like WhatsApp).
 * Details collected in chat live here so they are never asked for twice,
 * even across conversations.
 */
export const contacts = pgTable(
  "contacts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // E.164 format, e.g. +919812345678. Normalized by app code before insert.
    phone: text("phone").notNull().unique(),
    fullName: text("full_name"),
    email: text("email"),
    // numeric(3,1): allows answers like 2.5 years.
    yearsExperience: numeric("years_experience", { precision: 3, scale: 1, mode: "number" }),
    // "current_role" is a reserved word in SQL, so the column is named current_position.
    currentPosition: text("current_position"),
    // Program the person most recently showed interest in (used by nudges).
    interestedProgramId: integer("interested_program_id").references(() => programs.id),
    // Enrolled learner = both set. Only seed data / admins set these, never the bot.
    enrolledProgramId: integer("enrolled_program_id").references(() => programs.id),
    enrolledCohort: text("enrolled_cohort"),
    // Set when the person says no / asks not to be contacted. Never nudge them again.
    notInterestedAt: timestamp("not_interested_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("contacts_phone_e164", sql`${t.phone} ~ '^\\+[1-9][0-9]{7,14}$'`),
    check(
      "contacts_years_experience_range",
      sql`${t.yearsExperience} >= 0 AND ${t.yearsExperience} <= 60`,
    ),
    // Enrollment is all-or-nothing: a program without a cohort (or vice versa) is invalid.
    check(
      "contacts_enrollment_complete",
      sql`(${t.enrolledProgramId} IS NULL) = (${t.enrolledCohort} IS NULL)`,
    ),
  ],
);

/** One chat thread with a contact. */
export const conversations = pgTable(
  "conversations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    contactId: uuid("contact_id")
      .notNull()
      .references(() => contacts.id),
    origin: conversationOrigin("origin").notNull().default("inbound"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("conversations_contact_id_idx").on(t.contactId)],
);

/** Every chat message, from the person ("user") or the bot. */
export const messages = pgTable(
  "messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id),
    role: messageRole("role").notNull(),
    content: text("content").notNull(),
    // Sent by the browser with each user message. If the same message is
    // submitted twice (double click, retry), the unique constraint below rejects it.
    clientMessageId: uuid("client_message_id"),
    // Display order. created_at can't be used: now() returns the transaction's
    // start time, so a user message and the bot reply saved in the same
    // transaction get identical timestamps. An identity column always increases.
    seq: bigint("seq", { mode: "number" }).notNull().generatedAlwaysAsIdentity(),
    createdAt: createdAt(),
  },
  (t) => [
    index("messages_conversation_seq_idx").on(t.conversationId, t.seq),
    // NULLs are distinct in Postgres, so bot messages (no client id) never clash.
    unique("messages_conversation_client_message_uq").on(
      t.conversationId,
      t.clientMessageId,
    ),
    check("messages_content_not_blank", sql`length(btrim(${t.content})) > 0`),
  ],
);

/**
 * Debug log: what the bot understood and did for one user message.
 * Written even when the LLM fails, so every turn can be inspected later.
 */
export const botDecisions = pgTable(
  "bot_decisions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id),
    // The user message this decision reacted to: exactly one decision per message.
    messageId: uuid("message_id")
      .notNull()
      .unique()
      .references(() => messages.id),
    // The bot message sent in reply. Also lets a double-submitted message
    // return the original reply instead of generating a new one.
    replyMessageId: uuid("reply_message_id")
      .unique()
      .references(() => messages.id),
    intent: text("intent"), // null when the LLM call failed
    extracted: jsonb("extracted").notNull().default({}),
    action: text("action").notNull(),
    // Short reason when the turn fell back to a safe reply (e.g. "llm_timeout").
    error: text("error"),
    // What this turn changed in the database: field names and ids, not values
    // (the values are in `extracted`). Shape: AppliedEffects in chat/service.ts.
    effects: jsonb("effects").notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [index("bot_decisions_conversation_id_idx").on(t.conversationId)],
);

/**
 * One row per LLM request made while handling a turn (one "understand" call and
 * one "reply" call). Kept apart from bot_decisions so each call's model,
 * latency, tokens, cost and raw output can be inspected on its own.
 * Never stores the API key or the prompt text (prompts are versioned in code).
 */
export const llmCalls = pgTable(
  "llm_calls",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    decisionId: uuid("decision_id")
      .notNull()
      .references(() => botDecisions.id),
    purpose: llmCallPurpose("purpose").notNull(),
    promptVersion: text("prompt_version").notNull(),
    requestedModel: text("requested_model").notNull(),
    servedModel: text("served_model"), // what OpenRouter actually used
    status: llmCallStatus("status").notNull(),
    attempts: integer("attempts").notNull(),
    latencyMs: integer("latency_ms").notNull(),
    promptTokens: integer("prompt_tokens"),
    completionTokens: integer("completion_tokens"),
    costUsd: numeric("cost_usd", { precision: 12, scale: 8, mode: "number" }),
    generationId: text("generation_id"),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    rawOutput: text("raw_output"),
    createdAt: createdAt(),
  },
  (t) => [index("llm_calls_decision_id_idx").on(t.decisionId)],
);

/**
 * A complete lead for the sales team. Every field is NOT NULL, so an
 * incomplete lead cannot exist. Values are copied from the contact at creation.
 */
export const leads = pgTable(
  "leads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    contactId: uuid("contact_id")
      .notNull()
      .references(() => contacts.id),
    programId: integer("program_id")
      .notNull()
      .references(() => programs.id),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id),
    fullName: text("full_name").notNull(),
    email: text("email").notNull(),
    phone: text("phone").notNull(),
    yearsExperience: numeric("years_experience", {
      precision: 3,
      scale: 1,
      mode: "number",
    }).notNull(),
    currentPosition: text("current_position").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    // Brief: the same contact must not have two leads for the same program.
    unique("leads_contact_program_uq").on(t.contactId, t.programId),
    check("leads_years_experience_range", sql`${t.yearsExperience} >= 0 AND ${t.yearsExperience} <= 60`),
  ],
);

/** A support ticket for an enrolled learner's problem. */
export const tickets = pgTable(
  "tickets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // Short human-friendly number shown to the learner as "TKT-1001".
    ticketNumber: integer("ticket_number")
      .notNull()
      .unique()
      .generatedAlwaysAsIdentity({ startWith: 1001 }),
    contactId: uuid("contact_id")
      .notNull()
      .references(() => contacts.id),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id),
    category: ticketCategory("category").notNull(),
    summary: text("summary").notNull(),
    details: text("details").notNull().default(""),
    status: ticketStatus("status").notNull().default("open"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // "Same issue" = same category in the same conversation, while the ticket is
    // open: a second message about it updates the open ticket instead of
    // creating another. Once support resolves it, a new problem of the same
    // kind opens a new ticket (a person keeps one chat forever).
    uniqueIndex("tickets_open_conversation_category_uq")
      .on(t.conversationId, t.category)
      .where(sql`${t.status} = 'open'`),
    index("tickets_contact_id_idx").on(t.contactId),
  ],
);

/**
 * An outbound message an admin sent to a past contact, inviting them back to
 * the program they were interested in. The nudge text itself is a bot message;
 * this row says which message was a nudge and whether the person has replied.
 */
export const nudges = pgTable(
  "nudges",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    contactId: uuid("contact_id")
      .notNull()
      .references(() => contacts.id),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id),
    messageId: uuid("message_id")
      .notNull()
      .unique()
      .references(() => messages.id),
    programId: integer("program_id")
      .notNull()
      .references(() => programs.id),
    // Set when the person next sends any message. Until then the nudge is "awaiting reply".
    repliedAt: timestamp("replied_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    // At most one unanswered nudge per person: a second click (or two admins at
    // once) can't send another until they reply. Same idea as open tickets.
    uniqueIndex("nudges_one_awaiting_per_contact_uq")
      .on(t.contactId)
      .where(sql`${t.repliedAt} IS NULL`),
    index("nudges_conversation_id_idx").on(t.conversationId),
  ],
);
