/**
 * Read-only queries for the admin views. Each takes a DbExecutor so DB tests
 * can run them inside a rolled-back transaction.
 */
import { asc, desc, eq, inArray } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import type { DbExecutor } from "@/db";
import { botDecisions, contacts, conversations, leads, llmCalls, messages, programs, tickets } from "@/db/schema";
import type { DecisionTrace, LeadRow, LlmCallTrace, TicketRow } from "@/lib/admin/contracts";
import { NotFoundError } from "@/server/errors";

/** Newest leads first. */
export async function listLeads(db: DbExecutor, limit: number): Promise<LeadRow[]> {
  const rows = await db
    .select({
      id: leads.id,
      createdAt: leads.createdAt,
      program: programs.name,
      fullName: leads.fullName,
      email: leads.email,
      phone: leads.phone,
      yearsExperience: leads.yearsExperience,
      currentPosition: leads.currentPosition,
      conversationId: leads.conversationId,
    })
    .from(leads)
    .innerJoin(programs, eq(programs.id, leads.programId))
    .orderBy(desc(leads.createdAt), desc(leads.id))
    .limit(limit);
  return rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() }));
}

/** Newest tickets first, with the learner's details. */
export async function listTickets(db: DbExecutor, limit: number): Promise<TicketRow[]> {
  const enrolled = alias(programs, "enrolled_program");
  const rows = await db
    .select({
      ticketNumber: tickets.ticketNumber,
      category: tickets.category,
      status: tickets.status,
      summary: tickets.summary,
      details: tickets.details,
      createdAt: tickets.createdAt,
      updatedAt: tickets.updatedAt,
      conversationId: tickets.conversationId,
      fullName: contacts.fullName,
      phone: contacts.phone,
      enrolledProgram: enrolled.name,
      enrolledCohort: contacts.enrolledCohort,
    })
    .from(tickets)
    .innerJoin(contacts, eq(contacts.id, tickets.contactId))
    .leftJoin(enrolled, eq(enrolled.id, contacts.enrolledProgramId))
    .orderBy(desc(tickets.ticketNumber))
    .limit(limit);

  return rows.map((row) => ({
    ticketNumber: row.ticketNumber,
    category: row.category,
    status: row.status,
    summary: row.summary,
    details: row.details,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    conversationId: row.conversationId,
    learner: {
      fullName: row.fullName,
      phone: row.phone,
      enrollment:
        row.enrolledProgram && row.enrolledCohort
          ? { program: row.enrolledProgram, cohort: row.enrolledCohort }
          : null,
    },
  }));
}

/**
 * Every bot turn of one conversation in message order, each with its LLM
 * calls. Two queries in total (decisions, then all their calls), not one per turn.
 */
export async function listDecisions(db: DbExecutor, conversationId: string): Promise<DecisionTrace[]> {
  const [conversation] = await db
    .select({ id: conversations.id })
    .from(conversations)
    .where(eq(conversations.id, conversationId));
  if (!conversation) throw new NotFoundError("Conversation");

  const decisions = await db
    .select({
      id: botDecisions.id,
      messageId: botDecisions.messageId,
      replyMessageId: botDecisions.replyMessageId,
      intent: botDecisions.intent,
      action: botDecisions.action,
      error: botDecisions.error,
      extracted: botDecisions.extracted,
      effects: botDecisions.effects,
      createdAt: botDecisions.createdAt,
    })
    .from(botDecisions)
    .innerJoin(messages, eq(messages.id, botDecisions.messageId))
    .where(eq(botDecisions.conversationId, conversationId))
    .orderBy(asc(messages.seq));
  if (decisions.length === 0) return [];

  const calls = await db
    .select()
    .from(llmCalls)
    .where(
      inArray(
        llmCalls.decisionId,
        decisions.map((d) => d.id),
      ),
    )
    // Enum order: understand before reply.
    .orderBy(asc(llmCalls.purpose));

  const callsByDecision = Map.groupBy(calls, (call) => call.decisionId);
  return decisions.map((decision) => ({
    ...decision,
    extracted: decision.extracted as Record<string, unknown>,
    effects: decision.effects as DecisionTrace["effects"],
    createdAt: decision.createdAt.toISOString(),
    llmCalls: (callsByDecision.get(decision.id) ?? []).map(toCallTrace),
  }));
}

function toCallTrace(call: typeof llmCalls.$inferSelect): LlmCallTrace {
  return {
    purpose: call.purpose,
    promptVersion: call.promptVersion,
    requestedModel: call.requestedModel,
    servedModel: call.servedModel,
    status: call.status,
    attempts: call.attempts,
    latencyMs: call.latencyMs,
    promptTokens: call.promptTokens,
    completionTokens: call.completionTokens,
    costUsd: call.costUsd,
    errorCode: call.errorCode,
    errorMessage: call.errorMessage,
    rawOutput: call.rawOutput,
  };
}
