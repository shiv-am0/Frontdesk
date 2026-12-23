/**
 * Business rules: given what the LLM understood, decide what the bot does.
 * Pure code, no LLM and no database, so every rule is unit-testable.
 *
 * Slice 3 scope: greet, steer back, opt out, unknown program, vague issue.
 * Lead collection (Slice 4) and ticket creation (Slice 5) replace the two
 * "*_noted" placeholder actions below.
 */
import type { Understanding } from "@/server/llm/understanding";
import type { ContactFacts, ProgramOption } from "./turn-context";

export type Decision = {
  action:
    | "greet"
    | "steer_back"
    | "opt_out"
    | "program_not_offered"
    | "lead_interest_noted"
    | "ask_issue_clarification"
    | "issue_noted";
  /** What the reply LLM must say. */
  instruction: string;
  /** Used as the reply when the reply LLM call fails, so the person always gets an answer. */
  fallbackReply: string;
  /** Database changes the service must apply in the same transaction. */
  effects: { markNotInterested: boolean };
};

const NO_EFFECTS = { markNotInterested: false };

export function decide(
  understanding: Understanding,
  contact: ContactFacts,
  programs: ProgramOption[],
): Decision {
  const offered = programs.map((p) => p.name).join(", ");
  const program = programs.find((p) => p.slug === understanding.program_slug) ?? null;

  switch (understanding.intent) {
    case "opt_out":
      return {
        action: "opt_out",
        instruction:
          "Politely acknowledge that they are not interested and confirm we won't message them again. Don't try to persuade them.",
        fallbackReply: "No problem, we won't message you again. Take care!",
        effects: { markNotInterested: true },
      };

    case "issue_report":
      return decideIssue(understanding, contact);

    case "lead_interest":
    case "provide_details": {
      // A detail-only message that adds to a problem is about the issue, not a lead.
      if (understanding.intent === "provide_details" && understanding.issue.summary) {
        return decideIssue(understanding, contact);
      }
      if (understanding.program_text && !program) {
        return {
          action: "program_not_offered",
          instruction: `Say we don't offer "${understanding.program_text}". List the programs we do offer (${offered}) and ask whether one of them interests them.`,
          fallbackReply: `Sorry, we don't offer that program. We run ${offered}. Would one of those interest you?`,
          effects: NO_EFFECTS,
        };
      }
      return {
        action: "lead_interest_noted",
        instruction: `Thank them for their interest${program ? ` in ${program.name}` : ""}. Say that signing up through this chat isn't available yet, and ask them to check back soon.`,
        fallbackReply: `Thanks for your interest${program ? ` in ${program.name}` : ""}! Signing up through this chat isn't available yet. Please check back soon.`,
        effects: NO_EFFECTS,
      };
    }

    case "greeting":
      return {
        action: "greet",
        instruction: `Greet them warmly. Say you can help them choose a program (${offered}) or, if they're already a learner, help with problems like logging in, payments or session recordings. Ask how you can help.`,
        fallbackReply: `Hi! I'm Frontdesk. I can help you pick a program (${offered}) or sort out a problem if you're already a learner. How can I help?`,
        effects: NO_EFFECTS,
      };

    case "other":
      return {
        action: "steer_back",
        instruction: `Politely say you can't help with that. Explain you can help them choose a program (${offered}) or help enrolled learners with problems like login, payments or recordings.`,
        fallbackReply: `Sorry, I can't help with that. I can help you choose a program (${offered}) or help with a problem if you're a learner.`,
        effects: NO_EFFECTS,
      };
  }
}

function decideIssue(understanding: Understanding, contact: ContactFacts): Decision {
  if (understanding.issue.is_vague || !understanding.issue.summary) {
    return {
      action: "ask_issue_clarification",
      instruction:
        "Say sorry for the trouble and ask ONE short question to understand what exactly isn't working (for example: logging in, a payment, or a session recording).",
      fallbackReply: "Sorry about that! What exactly isn't working: logging in, a payment, or a session recording?",
      effects: NO_EFFECTS,
    };
  }
  const who = contact.enrollment ? "" : " (they are not an enrolled learner)";
  return {
    action: "issue_noted",
    instruction: `Say sorry about the problem (${understanding.issue.summary})${who}. Say that raising support tickets through this chat isn't available yet, and ask them to check back soon.`,
    fallbackReply:
      "Sorry about that! Raising support tickets through this chat isn't available yet. Please check back soon.",
    effects: NO_EFFECTS,
  };
}
