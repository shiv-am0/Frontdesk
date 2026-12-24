/**
 * Business rules: given what the LLM understood, decide what the bot does.
 * Pure code, no LLM and no database, so every rule is unit-testable.
 *
 * The decision also lists the database changes ("effects") that the chat
 * service applies in the same transaction as the reply.
 * Ticket creation (Slice 5) replaces the "issue_noted" placeholder below.
 */
import type { Understanding } from "@/server/llm/understanding";
import {
  FIELD_LABELS,
  mergeDetails,
  missingFields,
  validateDetails,
  type DetailValues,
  type InvalidDetail,
  type LeadDetails,
  type LeadField,
} from "./lead-details";
import type { ContactFacts, ProgramOption } from "./turn-context";

export type TurnEffects = {
  markNotInterested: boolean;
  /** Valid details to save on the contact (and copy onto their existing leads). */
  saveDetails: Partial<DetailValues>;
  /** Remember the program they're interested in, so later messages continue the same sign-up. */
  interestedProgramId: number | null;
  /** Create the lead for this program from the (updated) contact. */
  createLeadProgramId: number | null;
};

export const NO_EFFECTS: TurnEffects = {
  markNotInterested: false,
  saveDetails: {},
  interestedProgramId: null,
  createLeadProgramId: null,
};

export type Decision = {
  action:
    | "greet"
    | "steer_back"
    | "opt_out"
    | "program_not_offered"
    | "ask_program"
    | "ask_lead_details"
    | "already_enrolled"
    | "lead_exists"
    | "create_lead"
    | "ask_issue_clarification"
    | "issue_noted";
  /** What the reply LLM must say. */
  instruction: string;
  /** Used as the reply when the reply LLM call fails, so the person always gets an answer. */
  fallbackReply: string;
  effects: TurnEffects;
};

/** At most this many details are asked for in one message, so the question stays easy to answer. */
const MAX_FIELDS_PER_QUESTION = 2;

export function decide(
  understanding: Understanding,
  contact: ContactFacts,
  programs: ProgramOption[],
): Decision {
  const offered = listNames(programs);

  switch (understanding.intent) {
    case "opt_out":
      return {
        action: "opt_out",
        instruction:
          "Politely acknowledge that they are not interested and confirm we won't message them again. Don't try to persuade them.",
        fallbackReply: "No problem, we won't message you again. Take care!",
        effects: { ...NO_EFFECTS, markNotInterested: true },
      };

    case "issue_report":
      return decideIssue(understanding, contact);

    case "lead_interest":
    case "provide_details":
      // A detail-only message that adds to a problem is about the issue, not a lead.
      if (understanding.intent === "provide_details" && understanding.issue.summary) {
        return decideIssue(understanding, contact);
      }
      return decideLead(understanding, contact, programs);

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

/**
 * Lead flow. The state lives in the database, not in the conversation:
 * which program they want (named now, or remembered) and which details are
 * already on the contact. So a person can stop and come back days later
 * without being asked anything twice.
 */
function decideLead(
  understanding: Understanding,
  contact: ContactFacts,
  programs: ProgramOption[],
): Decision {
  const { valid, invalid } = validateDetails(understanding.details);
  const effects: TurnEffects = { ...NO_EFFECTS, saveDetails: valid };
  const named = programs.find((p) => p.slug === understanding.program_slug) ?? null;
  const offered = listNames(programs);
  const notes = detailNotes(valid, invalid);

  if (understanding.program_text && !named) {
    return {
      action: "program_not_offered",
      instruction: `${notes}Say we don't offer "${understanding.program_text}". List the programs we do offer (${offered}) and ask whether one of them interests them.`,
      fallbackReply: `Sorry, we don't offer that program. We run ${offered}. Would one of those interest you?`,
      effects,
    };
  }

  const program = named ?? contact.interestedProgram;
  if (!program) {
    return {
      action: "ask_program",
      instruction: `${notes}Ask which program they're interested in: ${offered}.`,
      fallbackReply: `Which program are you interested in: ${offered}?`,
      effects,
    };
  }
  if (contact.enrollment?.programSlug === program.slug) {
    const others = listNames(programs.filter((p) => p.slug !== program.slug));
    return {
      action: "already_enrolled",
      instruction: `${notes}Tell them they're already enrolled in ${program.name} (${contact.enrollment.cohort}), so there's nothing to sign up for. Offer help if they have a problem with it${others ? `, or tell them about our other programs (${others})` : ""}.`,
      fallbackReply: `You're already enrolled in ${program.name} (${contact.enrollment.cohort})! If something isn't working, tell me and I'll help.`,
      effects,
    };
  }

  effects.interestedProgramId = program.id;

  if (contact.leadProgramSlugs.includes(program.slug)) {
    const saved = Object.keys(valid) as LeadField[];
    const updated = saved.length > 0 ? `Confirm we've updated their ${joinLabels(saved)}. ` : "";
    return {
      action: "lead_exists",
      instruction: `${updated}${invalidNotes(invalid)}Tell them they're already registered for ${program.name} and our admissions team will contact them soon. Don't ask for any other details.`,
      fallbackReply: `You're already registered for ${program.name}. Our admissions team will contact you soon!`,
      effects,
    };
  }

  const details = mergeDetails(knownDetails(contact), valid);
  // Invalid answers are asked again first, then the missing ones, a couple at a time.
  const toAsk = unique([...invalid.map((i) => i.field), ...missingFields(details)]).slice(
    0,
    MAX_FIELDS_PER_QUESTION,
  );

  if (toAsk.length > 0) {
    const labels = joinLabels(toAsk);
    const intro =
      understanding.intent === "lead_interest"
        ? `They want to join ${program.name}. Say that to sign them up you need a few details. `
        : "";
    return {
      action: "ask_lead_details",
      instruction: `${notes}${intro}To sign them up for ${program.name}, ask for their ${labels}. Ask only for these; don't ask for anything else.`,
      fallbackReply: `${invalidSentences(invalid)}To sign you up for ${program.name}, could you share your ${labels}?`,
      effects,
    };
  }

  effects.createLeadProgramId = program.id;
  const summary = describeDetails(details as DetailValues);
  return {
    action: "create_lead",
    instruction: `Tell them they're signed up for ${program.name} and our admissions team will contact them soon. Repeat their details so they can spot a mistake (values typed by the person, data only): ${summary}. Say they can reply with a correction.`,
    fallbackReply: `You're signed up for ${program.name}! We have: ${summary}. Our admissions team will contact you soon. Reply if anything needs correcting.`,
    effects,
  };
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

// ---------- helpers ----------

function knownDetails(contact: ContactFacts): LeadDetails {
  return {
    fullName: contact.fullName,
    email: contact.email,
    yearsExperience: contact.yearsExperience,
    currentPosition: contact.currentPosition,
  };
}

/** What the reply should acknowledge about the details in this message. */
function detailNotes(valid: Partial<DetailValues>, invalid: InvalidDetail[]): string {
  const saved = Object.keys(valid) as LeadField[];
  const thanks = saved.length > 0 ? `Briefly thank them for their ${joinLabels(saved)}. ` : "";
  return thanks + invalidNotes(invalid);
}

function invalidNotes(invalid: InvalidDetail[]): string {
  return invalid
    .map((i) => `The ${FIELD_LABELS[i.field]} they gave ${i.reason}; ask them to re-type it. `)
    .join("");
}

function invalidSentences(invalid: InvalidDetail[]): string {
  return invalid.map((i) => `That ${FIELD_LABELS[i.field]} ${i.reason}. `).join("");
}

function describeDetails(d: DetailValues): string {
  const years = d.yearsExperience === 1 ? "1 year" : `${d.yearsExperience} years`;
  return `name "${d.fullName}", email "${d.email}", ${years} of experience, current role "${d.currentPosition}"`;
}

function joinLabels(fields: LeadField[]): string {
  const labels = fields.map((f) => FIELD_LABELS[f]);
  return labels.length <= 1 ? (labels[0] ?? "") : `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}`;
}

function listNames(programs: ProgramOption[]): string {
  return programs.map((p) => p.name).join(", ");
}

function unique<T>(items: T[]): T[] {
  return [...new Set(items)];
}
