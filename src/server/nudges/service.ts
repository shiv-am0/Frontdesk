/**
 * Outbound nudges: an admin invites a past contact back to the program they
 * were interested in. The person's reply then goes through the normal bot
 * turn, so "yes" continues the sign-up with what we already know and "no"
 * marks them not interested forever (see chat/decide.ts).
 *
 * Every function takes a DbExecutor so DB tests can roll back.
 */
import { and, desc, eq, isNotNull, isNull, sql, type SQL } from "drizzle-orm";

import type { DbExecutor } from "@/db";
import { contacts, conversations, leads, messages, nudges, programs } from "@/db/schema";
import type { NudgeCandidateRow } from "@/lib/admin/contracts";
import { ConflictError, NotFoundError } from "@/server/errors";
import { NUDGE_BLOCKED_REASONS, nudgeMessage, nudgeStatus, type NudgeStatus } from "./rules";

export type SentNudge = { nudgeId: string; conversationId: string; messageId: string; createdChat: boolean };

/**
 * Sends one nudge, all in one transaction. The contact row is locked first,
 * so the eligibility check and the insert can't race with the person's own
 * reply (which locks the same row) or with a second admin click.
 */
export async function sendNudge(db: DbExecutor, contactId: string): Promise<SentNudge> {
  return db.transaction(async (tx) => {
    const [locked] = await tx
      .select({ id: contacts.id })
      .from(contacts)
      .where(eq(contacts.id, contactId))
      .for("update");
    if (!locked) throw new NotFoundError("Contact");

    const [row] = await loadNudgeFacts(tx, eq(contacts.id, contactId));
    const status = statusOf(row);
    if (status !== "can_nudge") throw new ConflictError(`Can't nudge: ${NUDGE_BLOCKED_REASONS[status]}`);
    // can_nudge guarantees an interested program.
    const programId = row.interestedProgramId!;
    const programName = row.interestedProgram!;

    // One chat per person: reuse their latest chat, or open one that the nudge started.
    let conversationId = row.conversationId;
    const createdChat = conversationId === null;
    if (conversationId === null) {
      const [created] = await tx
        .insert(conversations)
        .values({ contactId, origin: "nudge" })
        .returning({ id: conversations.id });
      conversationId = created.id;
    }

    const [message] = await tx
      .insert(messages)
      .values({ conversationId, role: "bot", content: nudgeMessage(row.fullName, programName) })
      .returning({ id: messages.id });

    const [nudge] = await tx
      .insert(nudges)
      .values({ contactId, conversationId, messageId: message.id, programId })
      .returning({ id: nudges.id });

    // Moves the chat to the top of the list.
    await tx.update(conversations).set({ updatedAt: new Date() }).where(eq(conversations.id, conversationId));

    return { nudgeId: nudge.id, conversationId, messageId: message.id, createdChat };
  });
}

/** Order on the Nudges page: who can be nudged first, who never can last. */
const STATUS_ORDER: Record<NudgeCandidateRow["status"], number> = {
  can_nudge: 0,
  awaiting_reply: 1,
  signed_up: 2,
  no_program: 3,
  not_interested: 4,
};

/** Everyone who isn't an enrolled learner, with whether they can be nudged. */
export async function listNudgeCandidates(db: DbExecutor, limit: number): Promise<NudgeCandidateRow[]> {
  const rows = await loadNudgeFacts(db, isNull(contacts.enrolledProgramId), limit);
  return rows
    .map((row): NudgeCandidateRow => {
      const status = statusOf(row);
      if (status === "enrolled") throw new Error("Enrolled contact in the nudge list"); // filtered by the query
      return {
        contactId: row.contactId,
        phone: row.phone,
        fullName: row.fullName,
        interestedProgram: row.interestedProgram,
        detailsKnown: [row.fullName, row.email, row.yearsExperience, row.currentPosition].filter(
          (value) => value !== null,
        ).length,
        status,
        lastNudgedAt: row.lastNudgedAt ? new Date(row.lastNudgedAt).toISOString() : null,
        conversationId: row.conversationId,
      };
    })
    .sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status]);
}

/** Sets replied_at on the person's unanswered nudge. Called by the chat service when they send a message. */
export async function markNudgeReplied(db: DbExecutor, contactId: string): Promise<void> {
  await db
    .update(nudges)
    .set({ repliedAt: new Date() })
    .where(and(eq(nudges.contactId, contactId), isNull(nudges.repliedAt)));
}

type NudgeFactsRow = Awaited<ReturnType<typeof loadNudgeFacts>>[number];

function statusOf(row: NudgeFactsRow): NudgeStatus {
  return nudgeStatus({
    enrolled: row.enrolled,
    notInterested: row.notInterested,
    interestedProgram: row.interestedProgram,
    signedUpForInterest: row.signedUpForInterest,
    awaitingReply: row.awaitingReply,
  });
}

/** One query for every fact nudgeStatus() needs, plus what the admin list shows. No query per contact. */
function loadNudgeFacts(db: DbExecutor, where: SQL | undefined, limit = 1) {
  return db
    .select({
      contactId: contacts.id,
      phone: contacts.phone,
      fullName: contacts.fullName,
      email: contacts.email,
      yearsExperience: contacts.yearsExperience,
      currentPosition: contacts.currentPosition,
      enrolled: sql<boolean>`${isNotNull(contacts.enrolledProgramId)}`,
      notInterested: sql<boolean>`${isNotNull(contacts.notInterestedAt)}`,
      interestedProgramId: contacts.interestedProgramId,
      interestedProgram: programs.name,
      signedUpForInterest: sql<boolean>`exists (
        SELECT 1 FROM ${leads} l
        WHERE l.contact_id = ${contacts.id} AND l.program_id = ${contacts.interestedProgramId}
      )`,
      awaitingReply: sql<boolean>`exists (
        SELECT 1 FROM ${nudges} n WHERE n.contact_id = ${contacts.id} AND n.replied_at IS NULL
      )`,
      // Raw timestamptz from a subquery comes back as a string, hence the Date conversion above.
      lastNudgedAt: sql<string | null>`(SELECT max(n.created_at) FROM ${nudges} n WHERE n.contact_id = ${contacts.id})`,
      conversationId: sql<string | null>`(
        SELECT c.id FROM ${conversations} c
        WHERE c.contact_id = ${contacts.id}
        ORDER BY c.updated_at DESC LIMIT 1
      )`,
    })
    .from(contacts)
    .leftJoin(programs, eq(programs.id, contacts.interestedProgramId))
    .where(where)
    .orderBy(desc(contacts.updatedAt), contacts.phone)
    .limit(limit);
}
