/**
 * Who may be nudged, and what the nudge says. Pure code, so every rule is
 * unit-testable. The admin list and the send action both use nudgeStatus(),
 * so the button and the server can never disagree.
 */

export type NudgeFacts = {
  enrolled: boolean;
  notInterested: boolean;
  /** Program they last showed interest in. */
  interestedProgram: string | null;
  /** They already have a lead for that program. */
  signedUpForInterest: boolean;
  /** A nudge was sent and they haven't replied yet. */
  awaitingReply: boolean;
};

export type NudgeStatus =
  | "enrolled"
  | "not_interested"
  | "no_program"
  | "signed_up"
  | "awaiting_reply"
  | "can_nudge";

/** First matching rule wins. Opt-out comes before everything a person could change later. */
export function nudgeStatus(facts: NudgeFacts): NudgeStatus {
  if (facts.enrolled) return "enrolled";
  if (facts.notInterested) return "not_interested";
  if (!facts.interestedProgram) return "no_program";
  if (facts.signedUpForInterest) return "signed_up";
  if (facts.awaitingReply) return "awaiting_reply";
  return "can_nudge";
}

/** Why a nudge can't be sent, in words an admin understands. */
export const NUDGE_BLOCKED_REASONS: Record<Exclude<NudgeStatus, "can_nudge">, string> = {
  enrolled: "They're an enrolled learner, not a lead.",
  not_interested: "They said they're not interested, so we never message them again.",
  no_program: "We don't know which program they were interested in.",
  signed_up: "They've already signed up for that program.",
  awaiting_reply: "They haven't replied to the last nudge yet.",
};

/**
 * The nudge text: a fixed template (no LLM), so it can't fail, can't invent
 * facts and costs nothing. It always says how to opt out.
 */
export function nudgeMessage(fullName: string | null, programName: string): string {
  const firstName = fullName?.trim().split(/\s+/)[0];
  const hello = firstName ? `Hi ${firstName}!` : "Hi!";
  return `${hello} You were looking at our ${programName} program. Would you like me to sign you up so our admissions team can contact you? Reply yes, or no if you'd rather not hear from us.`;
}
