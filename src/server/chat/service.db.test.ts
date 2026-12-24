import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import type { DbExecutor } from "@/db";
import { botDecisions, contacts, conversations, leads, llmCalls, messages, programs, tickets } from "@/db/schema";
import { NotFoundError, ValidationError } from "@/server/errors";
import type { Understanding } from "@/server/llm/understanding";
import { randomPhone, withRollback } from "@/test/db";
import { answer, failure, fakeOpenRouter } from "@/test/fake-openrouter";
import { createTurnRunner, type BotTurn, type TurnRunner } from "./bot";
import { NO_EFFECTS, NOTHING_APPLIED } from "./decide";
import { getConversation, listConversations, sendMessage, startConversation } from "./service";
import type { TurnContext } from "./turn-context";

/** Stand-in for the LLM-backed runner: answers instantly and predictably. */
const echoRunner: TurnRunner = async (ctx) => ({
  reply: `You said: "${ctx.latest}"`,
  decision: { intent: null, action: "echo", extracted: {}, error: null },
  llmCalls: [],
  applied: NOTHING_APPLIED,
});

function send(
  db: DbExecutor,
  conversationId: string,
  input: { clientMessageId: string; text: string },
  runner: TurnRunner = echoRunner,
) {
  return sendMessage(db, conversationId, input, runner);
}

/** Opens (or reopens) the chat for a phone and returns it. */
async function openChat(db: DbExecutor, phone: string) {
  return (await startConversation(db, phone)).conversation;
}

describe("startConversation", () => {
  it("creates a contact with the normalized phone and an empty conversation", () =>
    withRollback(async (db) => {
      const local = randomPhone().slice(3); // "+9199xxxxxxxx" -> "99xxxxxxxx" (10-digit local form)
      const { conversation, created } = await startConversation(db, local);

      expect(created).toBe(true);
      expect(conversation.contact).toEqual({
        phone: `+91${local}`,
        fullName: null,
        enrollment: null,
        leadPrograms: [],
      });
      expect(conversation.messages).toEqual([]);
    }));

  it("reopens the person's existing chat, with its messages, when the number is typed differently", () =>
    withRollback(async (db) => {
      const phone = randomPhone();
      const first = await openChat(db, phone);
      await send(db, first.id, { clientMessageId: randomUUID(), text: "hello" });

      const again = await startConversation(db, `${phone.slice(0, 3)} ${phone.slice(3)}`);

      expect(again.created).toBe(false);
      expect(again.conversation.id).toBe(first.id);
      expect(again.conversation.messages.map((m) => m.content)).toEqual(["hello", 'You said: "hello"']);
      const rows = await db.select().from(contacts).where(eq(contacts.phone, phone));
      expect(rows).toHaveLength(1);
    }));

  it("reopens the most recently active chat when older data has several", () =>
    withRollback(async (db) => {
      const phone = randomPhone();
      const first = await openChat(db, phone);
      const [contact] = await db.select().from(contacts).where(eq(contacts.phone, phone));
      // Created before chats were one-per-person; made more recent by a message.
      const [older] = await db
        .insert(conversations)
        .values({ contactId: contact.id, updatedAt: new Date("2026-01-01T00:00:00Z") })
        .returning();
      await send(db, first.id, { clientMessageId: randomUUID(), text: "hi" });

      const again = await startConversation(db, phone);
      expect(again.conversation.id).toBe(first.id);
      expect(again.conversation.id).not.toBe(older.id);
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

      const result = await openChat(db, phone);

      expect(result.contact).toEqual({
        phone,
        fullName: "Aarav Sharma",
        enrollment: { program: "Data Analytics", cohort: "Cohort 12" },
        leadPrograms: [],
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
      const chat = await openChat(db, randomPhone());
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
      const chat = await openChat(db, randomPhone());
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
      const chat = await openChat(db, randomPhone());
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
      const older = await openChat(db, randomPhone());
      const newer = await openChat(db, randomPhone());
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
      const chat = await openChat(db, phone);
      await send(db, chat.id, { clientMessageId: randomUUID(), text: "first" });

      let seen: TurnContext | undefined;
      const capture: TurnRunner = async (ctx, apply) => {
        seen = ctx;
        return echoRunner(ctx, apply);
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
      expect(seen?.programs).toContainEqual({ id: program.id, slug: program.slug, name: "Data Analytics" });
    }));

  it("saves each LLM call linked to the decision", () =>
    withRollback(async (db) => {
      const chat = await openChat(db, randomPhone());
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
      const withCalls: TurnRunner = async (ctx, apply) => ({
        ...(await echoRunner(ctx, apply)),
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
      const chat = await openChat(db, phone);
      const optOut: TurnRunner = async (ctx, apply) => ({
        ...(await echoRunner(ctx, apply)),
        applied: await apply({ ...NO_EFFECTS, markNotInterested: true }),
      });

      await send(db, chat.id, { clientMessageId: randomUUID(), text: "stop messaging me" }, optOut);

      const [contact] = await db.select().from(contacts).where(eq(contacts.phone, phone));
      expect(contact.notInterestedAt).toBeInstanceOf(Date);
    }));

  it("saves nothing if the turn crashes unexpectedly", () =>
    withRollback(async (db) => {
      const chat = await openChat(db, randomPhone());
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

// ---------- lead flow, through the real bot pipeline with a fake OpenRouter ----------

const noDetails: Understanding["details"] = {
  full_name: null,
  email: null,
  phone: null,
  years_experience: null,
  current_position: null,
};

/**
 * The real understand -> decide -> reply runner, where OpenRouter is faked:
 * the "understand" call returns this canned understanding, the reply is "ok".
 */
type Script = Partial<Omit<Understanding, "details">> & { details?: Partial<Understanding["details"]> };

function scripted(u: Script, replies: Response[] = [answer("ok")]) {
  return scriptedWithRequests(u, replies).run;
}

/** Same, plus the request bodies sent to the fake OpenRouter. */
function scriptedWithRequests(u: Script, replies: Response[] = [answer("ok")]) {
  const understanding: Understanding = {
    intent: "provide_details",
    program_slug: null,
    program_text: null,
    issue: { summary: null, category: null, is_vague: false },
    ...u,
    details: { ...noDetails, ...u.details },
  };
  const openRouter = fakeOpenRouter([answer(JSON.stringify(understanding)), ...replies]);
  const run: TurnRunner = createTurnRunner({ apiKey: "sk-or-v1-test", model: "test/model" }, openRouter);
  return { run, requests: openRouter.requests };
}

async function newProgram(db: DbExecutor) {
  const [program] = await db
    .insert(programs)
    .values({ slug: `test-${randomUUID()}`, name: "Data Analytics" })
    .returning();
  return program;
}

/** Sends one message with a scripted understanding. */
const say = (db: DbExecutor, conversationId: string, u: Script) =>
  send(db, conversationId, { clientMessageId: randomUUID(), text: "message" }, scripted(u));

/** This conversation's decisions in message order. */
function decisionsOf(db: DbExecutor, conversationId: string) {
  return db
    .select({ action: botDecisions.action, effects: botDecisions.effects })
    .from(botDecisions)
    .innerJoin(messages, eq(messages.id, botDecisions.messageId))
    .where(eq(botDecisions.conversationId, conversationId))
    .orderBy(messages.seq);
}

describe("lead flow", () => {
  it("collects details over three messages and creates exactly one complete lead", () =>
    withRollback(async (db) => {
      const program = await newProgram(db);
      const phone = randomPhone();
      const chat = await openChat(db, phone);

      await say(db, chat.id, { intent: "lead_interest", program_slug: program.slug, program_text: "DA" });
      await say(db, chat.id, { details: { full_name: "Priya Nair", email: "Priya@Example.com" } });
      const last = await say(db, chat.id, { details: { years_experience: 0, current_position: "Final-year student" } });

      // The reply carries the updated person, so the chat header can show the sign-up at once.
      expect(last.contact).toMatchObject({ fullName: "Priya Nair", enrollment: null, leadPrograms: ["Data Analytics"] });
      const rows = await db.select().from(leads).where(eq(leads.conversationId, chat.id));
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        programId: program.id,
        phone,
        fullName: "Priya Nair",
        email: "priya@example.com",
        yearsExperience: 0,
        currentPosition: "Final-year student",
      });

      const decisions = await decisionsOf(db, chat.id);
      expect(decisions.map((d) => d.action)).toEqual(["ask_lead_details", "ask_lead_details", "create_lead"]);
      expect(decisions[2].effects).toEqual({
        savedFields: ["yearsExperience", "currentPosition"],
        leadsUpdated: 0,
        interestedProgramId: program.id,
        leadId: rows[0].id,
        markedNotInterested: false,
        ticket: null,
      });
    }));

  it("never creates a second lead for the same program, even from another chat of the same person", () =>
    withRollback(async (db) => {
      const program = await newProgram(db);
      const phone = randomPhone();
      const first = await openChat(db, phone);
      await say(db, first.id, {
        intent: "lead_interest",
        program_slug: program.slug,
        program_text: "DA",
        details: { full_name: "Priya Nair", email: "priya@example.com", years_experience: 2, current_position: "Analyst" },
      });

      // Another chat of the same person (older data can hold several per person).
      const [contactRow] = await db.select().from(contacts).where(eq(contacts.phone, phone));
      const [second] = await db.insert(conversations).values({ contactId: contactRow.id }).returning();
      await say(db, second.id, { intent: "lead_interest", program_slug: program.slug, program_text: "DA" });
      await say(db, second.id, { details: {} }); // remembered program, still the same lead

      const [contact] = await db.select().from(contacts).where(eq(contacts.phone, phone));
      const rows = await db.select().from(leads).where(eq(leads.contactId, contact.id));
      expect(rows).toHaveLength(1);
      expect((await decisionsOf(db, second.id)).map((d) => d.action)).toEqual(["lead_exists", "lead_exists"]);
    }));

  it("applies a correction to the contact and to the existing lead", () =>
    withRollback(async (db) => {
      const program = await newProgram(db);
      const phone = randomPhone();
      const chat = await openChat(db, phone);
      await say(db, chat.id, {
        intent: "lead_interest",
        program_slug: program.slug,
        program_text: "DA",
        details: { full_name: "Priya Nair", email: "priya@example.com", years_experience: 2, current_position: "Analyst" },
      });

      await say(db, chat.id, { details: { email: "priya.nair@example.com" } });

      const [contact] = await db.select().from(contacts).where(eq(contacts.phone, phone));
      const [lead] = await db.select().from(leads).where(eq(leads.contactId, contact.id));
      expect(contact.email).toBe("priya.nair@example.com");
      expect(lead.email).toBe("priya.nair@example.com");
      const decisions = await decisionsOf(db, chat.id);
      expect(decisions[1]).toMatchObject({ action: "lead_exists", effects: { savedFields: ["email"], leadsUpdated: 1 } });
    }));

  it("does not save an invalid email", () =>
    withRollback(async (db) => {
      const program = await newProgram(db);
      const phone = randomPhone();
      const chat = await openChat(db, phone);
      await say(db, chat.id, { intent: "lead_interest", program_slug: program.slug, program_text: "DA" });

      await say(db, chat.id, { details: { full_name: "Priya Nair", email: "priya@gmail" } });

      const [contact] = await db.select().from(contacts).where(eq(contacts.phone, phone));
      expect(contact).toMatchObject({ fullName: "Priya Nair", email: null, interestedProgramId: program.id });
      expect(await db.select().from(leads).where(eq(leads.contactId, contact.id))).toEqual([]);
    }));

  it("asks a returning visitor only for what's missing, then creates the lead", () =>
    withRollback(async (db) => {
      const program = await newProgram(db);
      const phone = randomPhone();
      await db.insert(contacts).values({
        phone,
        fullName: "Rohan Gupta",
        email: "rohan@example.com",
        yearsExperience: 0,
        interestedProgramId: program.id,
      });
      const chat = await openChat(db, phone);

      // "I'm still interested": no program named, the remembered one is used.
      await say(db, chat.id, { intent: "lead_interest" });
      await say(db, chat.id, { details: { current_position: "Intern at Acme" } });

      expect((await decisionsOf(db, chat.id)).map((d) => d.action)).toEqual(["ask_lead_details", "create_lead"]);
      const [lead] = await db.select().from(leads).where(eq(leads.conversationId, chat.id));
      expect(lead).toMatchObject({ fullName: "Rohan Gupta", yearsExperience: 0, currentPosition: "Intern at Acme" });
    }));

  it("saves nothing when the LLM can't be reached", () =>
    withRollback(async (db) => {
      const phone = randomPhone();
      const chat = await openChat(db, phone);
      const noKey = createTurnRunner({ apiKey: null, model: "test/model" });

      const result = await send(db, chat.id, { clientMessageId: randomUUID(), text: "Priya, priya@x.com" }, noKey);

      expect(result.botMessage.content).toMatch(/no OpenRouter API key/);
      const [contact] = await db.select().from(contacts).where(eq(contacts.phone, phone));
      expect(contact.fullName).toBeNull();
      expect((await decisionsOf(db, chat.id))[0].effects).toMatchObject({ savedFields: [], leadId: null });
    }));
});

// ---------- ticket flow ----------

/** An enrolled learner with an open chat. */
async function learnerChat(db: DbExecutor) {
  const program = await newProgram(db);
  const phone = randomPhone();
  const [contact] = await db
    .insert(contacts)
    .values({ phone, fullName: "Aarav Sharma", enrolledProgramId: program.id, enrolledCohort: "Cohort 12" })
    .returning();
  const chat = await openChat(db, phone);
  return { contact, chat };
}

const problem = (summary: string | null, category: "login" | "payment" | "recording" | "other" | null, intent: Understanding["intent"] = "issue_report"): Script => ({
  intent,
  issue: { summary, category, is_vague: summary === null },
});

/** A vague but real complaint: the LLM still summarises what they said (understand.v4). */
const vagueProblem = (summary: string): Script => ({ intent: "issue_report", issue: { summary, category: "other", is_vague: true } });

const ticketsOf = (db: DbExecutor, conversationId: string) =>
  db.select().from(tickets).where(eq(tickets.conversationId, conversationId)).orderBy(tickets.ticketNumber);

describe("ticket flow", () => {
  it("raises a ticket and tells the reply LLM its real ID", () =>
    withRollback(async (db) => {
      const { contact, chat } = await learnerChat(db);
      const { run, requests } = scriptedWithRequests(problem("Learner's login OTP never arrives", "login"));

      await send(db, chat.id, { clientMessageId: randomUUID(), text: "can't log in, OTP never comes" }, run);

      const rows = await ticketsOf(db, chat.id);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        contactId: contact.id,
        category: "login",
        summary: "Learner's login OTP never arrives",
        details: "",
        status: "open",
      });
      expect(rows[0].ticketNumber).toBeGreaterThanOrEqual(1001);
      expect(requests[1].messages.at(-1)?.content).toContain(`TKT-${rows[0].ticketNumber}`);
      const [decision] = await decisionsOf(db, chat.id);
      expect(decision).toMatchObject({
        action: "create_ticket",
        effects: { ticket: { number: rows[0].ticketNumber, created: true } },
      });
    }));

  it("adds later context to the same ticket instead of creating another", () =>
    withRollback(async (db) => {
      const { chat } = await learnerChat(db);
      await say(db, chat.id, problem("Learner's login OTP never arrives", "login"));
      await say(db, chat.id, problem("Learner already tried resetting the password", "login", "provide_details"));
      await say(db, chat.id, problem("Learner uses the Android app", "other", "provide_details"));

      const rows = await ticketsOf(db, chat.id);
      expect(rows).toHaveLength(1);
      expect(rows[0].details).toBe("Learner already tried resetting the password\nLearner uses the Android app");
      expect((await decisionsOf(db, chat.id)).map((d) => d.action)).toEqual([
        "create_ticket",
        "update_ticket",
        "update_ticket",
      ]);
    }));

  it("opens a second ticket for a different problem", () =>
    withRollback(async (db) => {
      const { chat } = await learnerChat(db);
      await say(db, chat.id, problem("Learner's login OTP never arrives", "login"));
      await say(db, chat.id, problem("Yesterday's recording is missing", "recording"));

      expect((await ticketsOf(db, chat.id)).map((t) => t.category)).toEqual(["login", "recording"]);
    }));

  it("asks once when vague, then raises an 'other' ticket if it's still vague", () =>
    withRollback(async (db) => {
      const { chat } = await learnerChat(db);
      await say(db, chat.id, problem(null, null));
      expect(await ticketsOf(db, chat.id)).toEqual([]);

      await send(
        db,
        chat.id,
        { clientMessageId: randomUUID(), text: "idk it just doesn't work" },
        scripted(vagueProblem("The learner says it does not work but cannot say what.")),
      );

      const rows = await ticketsOf(db, chat.id);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        category: "other",
        summary: "The learner says it does not work but cannot say what.",
        details: 'Learner wrote: "idk it just doesn\'t work"',
      });
      expect((await decisionsOf(db, chat.id)).map((d) => d.action)).toEqual(["ask_issue_clarification", "create_ticket"]);
    }));

  it("never raises a ticket for a bare 'create a ticket' with no problem described", () =>
    withRollback(async (db) => {
      const { chat } = await learnerChat(db);
      await say(db, chat.id, problem(null, null)); // "create a ticket for me"
      await say(db, chat.id, problem(null, null)); // "just make one"
      await say(db, chat.id, problem(null, null)); // "please"

      expect(await ticketsOf(db, chat.id)).toEqual([]);
      expect((await decisionsOf(db, chat.id)).map((d) => d.action)).toEqual([
        "ask_issue_clarification",
        "ask_issue_details",
        "ask_issue_details",
      ]);
    }));

  it("opens a new ticket for the same kind of problem once the old one is resolved", () =>
    withRollback(async (db) => {
      const { chat } = await learnerChat(db);
      await say(db, chat.id, problem("Learner's login OTP never arrives", "login"));
      await db.update(tickets).set({ status: "resolved" }).where(eq(tickets.conversationId, chat.id));

      await say(db, chat.id, problem("Learner can't log in again", "login"));

      const rows = await ticketsOf(db, chat.id);
      expect(rows.map((t) => [t.category, t.status])).toEqual([
        ["login", "resolved"],
        ["login", "open"],
      ]);
      expect(rows[0].details).toBe(""); // the resolved ticket was not touched
    }));

  it("doesn't let an LLM outage use up the one clarifying question", () =>
    withRollback(async (db) => {
      const { chat } = await learnerChat(db);
      await say(db, chat.id, problem(null, null)); // vague -> the one clarifying question
      const noKey = createTurnRunner({ apiKey: null, model: "test/model" });
      await send(db, chat.id, { clientMessageId: randomUUID(), text: "idk" }, noKey); // fallback turn
      await say(db, chat.id, vagueProblem("The learner says it is still broken.")); // still vague, right after the question

      expect((await decisionsOf(db, chat.id)).map((d) => d.action)).toEqual([
        "ask_issue_clarification",
        "fallback",
        "create_ticket",
      ]);
      expect((await ticketsOf(db, chat.id)).map((t) => t.category)).toEqual(["other"]);
    }));

  it("does not raise a ticket for someone who isn't enrolled", () =>
    withRollback(async (db) => {
      const chat = await openChat(db, randomPhone());
      await say(db, chat.id, problem("Payment failed twice", "payment"));

      expect(await ticketsOf(db, chat.id)).toEqual([]);
      expect((await decisionsOf(db, chat.id))[0].action).toBe("issue_not_learner");
    }));

  it("puts the real ticket ID in the canned reply when the reply LLM fails", () =>
    withRollback(async (db) => {
      const { chat } = await learnerChat(db);
      const run = scripted(problem("Learner's payment failed", "payment"), [failure(503), failure(503)]);

      const result = await send(db, chat.id, { clientMessageId: randomUUID(), text: "payment failed" }, run);

      const [ticket] = await ticketsOf(db, chat.id);
      expect(result.botMessage.content).toContain(`TKT-${ticket.ticketNumber}`);
    }));
});

describe("result cards", () => {
  it("puts a lead card on the reply that signed them up, on send and on reload", () =>
    withRollback(async (db) => {
      const program = await newProgram(db);
      const chat = await openChat(db, randomPhone());
      const sent = await say(db, chat.id, {
        intent: "lead_interest",
        program_slug: program.slug,
        program_text: "DA",
        details: { full_name: "Priya Nair", email: "priya@example.com", years_experience: 2, current_position: "Analyst" },
      });

      expect(sent.botMessage.card).toEqual({ kind: "lead", program: "Data Analytics" });
      const reloaded = await getConversation(db, chat.id);
      expect(reloaded.messages.map((m) => m.card)).toEqual([null, { kind: "lead", program: "Data Analytics" }]);
    }));

  it("shows the ticket card with its live status, and 'added to' for a follow-up", () =>
    withRollback(async (db) => {
      const { chat } = await learnerChat(db);
      const created = await say(db, chat.id, problem("The learner's OTP never arrives", "login"));
      const number = created.botMessage.card?.kind === "ticket" ? created.botMessage.card.ticketNumber : -1;
      expect(created.botMessage.card).toEqual({
        kind: "ticket",
        ticketNumber: number,
        category: "login",
        status: "open",
        created: true,
      });

      const followUp = await say(db, chat.id, problem("The learner already reset the password", "login"));
      expect(followUp.botMessage.card).toMatchObject({ ticketNumber: number, created: false, status: "open" });

      await db.update(tickets).set({ status: "resolved" }).where(eq(tickets.ticketNumber, number));
      const cards = (await getConversation(db, chat.id)).messages.flatMap((m) => (m.card ? [m.card] : []));
      expect(cards).toEqual([
        { kind: "ticket", ticketNumber: number, category: "login", status: "resolved", created: true },
        { kind: "ticket", ticketNumber: number, category: "login", status: "resolved", created: false },
      ]);
    }));

  it("gives a double-submitted message's replay the same card", () =>
    withRollback(async (db) => {
      const { chat } = await learnerChat(db);
      const input = { clientMessageId: randomUUID(), text: "OTP never comes" };
      const first = await send(db, chat.id, input, scripted(problem("The learner's OTP never arrives", "login")));
      const again = await send(db, chat.id, input, scripted(problem("The learner's OTP never arrives", "login")));

      expect(again.duplicate).toBe(true);
      expect(again.botMessage.card).toEqual(first.botMessage.card);
    }));
});
