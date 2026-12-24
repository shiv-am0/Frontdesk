/**
 * Business rules: given what the LLM understood, decide what the bot does.
 * Pure code, no LLM and no database, so every rule is unit-testable.
 *
 * The decision also lists the database changes ("effects"). The bot has the
 * service apply them (same transaction) BEFORE the reply is written, so the
 * reply can state facts that are already true, like a new ticket's ID.
 */
import { ticketRef } from "@/lib/ticket-ref";
import type { IssueCategory, Understanding } from "@/server/llm/understanding";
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
import type { ContactFacts, ProgramOption, TicketFact } from "./turn-context";

export type TurnEffects = {
  markNotInterested: boolean;
  /** Valid details to save on the contact (and copy onto their existing leads). */
  saveDetails: Partial<DetailValues>;
  /** Remember the program they're interested in, so later messages continue the same sign-up. */
  interestedProgramId: number | null;
  /** Create the lead for this program from the (updated) contact. */
  createLeadProgramId: number | null;
  ticket: TicketEffect | null;
};

export type TicketEffect =
  | { kind: "create"; category: IssueCategory; summary: string; details: string }
  /** Adds a note to a ticket of this conversation. */
  | { kind: "update"; ticketNumber: number; note: string };

export const NO_EFFECTS: TurnEffects = {
  markNotInterested: false,
  saveDetails: {},
  interestedProgramId: null,
  createLeadProgramId: null,
  ticket: null,
};

/** What a turn actually changed. Stored on bot_decisions.effects: names and ids, never values. */
export type AppliedEffects = {
  savedFields: LeadField[];
  /** Existing leads that got the corrected details. */
  leadsUpdated: number;
  interestedProgramId: number | null;
  /** The lead created by this turn, if any. */
  leadId: string | null;
  markedNotInterested: boolean;
  ticket: { number: number; created: boolean } | null;
};

export const NOTHING_APPLIED: AppliedEffects = {
  savedFields: [],
  leadsUpdated: 0,
  interestedProgramId: null,
  leadId: null,
  markedNotInterested: false,
  ticket: null,
};

/**
 * Placeholder for a ticket ID that doesn't exist yet when deciding. The bot
 * replaces it with the real ID (after the ticket is saved) before the reply
 * LLM sees the instruction, so the model never has to copy a placeholder.
 */
export const TICKET_TOKEN = "{ticket}";


/** Facts about this conversation that the issue rules need. */
export type ChatFacts = {
  /** The person's latest message (kept on a ticket that couldn't be summarised). */
  latest: string;
  /** Tickets raised in this conversation, oldest first. */
  tickets: TicketFact[];
  /** The bot's previous action in this conversation, if any (fallback turns are skipped). */
  lastAction: string | null;
  /** Whether earlier messages exist, so "thanks" doesn't get the full welcome again. */
  hasHistory: boolean;
};

const NEW_CHAT: ChatFacts = { latest: "", tickets: [], lastAction: null, hasHistory: false };

export type Decision = {
  action:
    | "greet"
    | "steer_back"
    | "opt_out"
    | "program_not_offered"
    | "answer_program_question"
    | "ask_program"
    | "ask_lead_details"
    | "already_enrolled"
    | "lead_exists"
    | "create_lead"
    | "issue_not_learner"
    | "ask_issue_clarification"
    | "ask_issue_details"
    | "create_ticket"
    | "update_ticket";
  /** What the reply LLM must say. */
  instruction: string;
  /** Used as the reply when the reply LLM call fails, so the person always gets an answer. */
  fallbackReply: string;
  effects: TurnEffects;
};

/** The bot has no program facts (fees, schedule...), so it must never invent them. */
const NO_PROGRAM_FACTS =
  "Say honestly that you don't have details like curriculum, schedule or fees here, and that our admissions team can answer this. Don't make up any program facts.";

/** At most this many details are asked for in one message, so the question stays easy to answer. */
const MAX_FIELDS_PER_QUESTION = 2;

export function decide(
  understanding: Understanding,
  contact: ContactFacts,
  programs: ProgramOption[],
  chat: ChatFacts = NEW_CHAT,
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
      return decideIssue(understanding, contact, chat, offered);

    case "lead_interest":
    case "program_question":
    case "provide_details":
      // A detail-only message that adds to a problem is about the issue, not a lead.
      if (understanding.intent === "provide_details" && understanding.issue.summary) {
        return decideIssue(understanding, contact, chat, offered);
      }
      return decideLead(understanding, contact, programs);

    case "greeting":
      if (chat.hasHistory) {
        // "thanks", "ok bye" mid-conversation: no need to list everything again.
        return {
          action: "greet",
          instruction:
            "They're saying hello, thanks or goodbye in an ongoing chat. Reply briefly and warmly (one short sentence). Don't list the programs or ask for details again.",
          fallbackReply: "You're welcome! Message me anytime if you need anything.",
          effects: NO_EFFECTS,
        };
      }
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

  const asking = understanding.intent === "program_question";
  const program = named ?? contact.interestedProgram;
  if (!program && asking) {
    return {
      action: "answer_program_question",
      instruction: `${notes}${NO_PROGRAM_FACTS} Ask which program they're asking about: ${offered}.`,
      fallbackReply: `I don't have program details like schedules or fees here, but our admissions team can help. Which program are you asking about: ${offered}?`,
      effects,
    };
  }
  if (!program) {
    return {
      action: "ask_program",
      instruction: `${notes}Ask which program they're interested in: ${offered}.`,
      fallbackReply: `Which program are you interested in: ${offered}?`,
      effects,
    };
  }
  if (contact.enrollment?.programSlug === program.slug && asking) {
    return {
      action: "answer_program_question",
      instruction: `${notes}They're already enrolled in ${program.name} (${contact.enrollment.cohort}). Say you don't have details like schedules here and they can find them on their learning platform; if something isn't working, they can tell you and you'll raise a support ticket.`,
      fallbackReply: `I don't have schedule details here; please check your learning platform. If something isn't working, tell me and I'll raise a ticket.`,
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

  if (contact.leadProgramSlugs.includes(program.slug) && asking) {
    return {
      action: "answer_program_question",
      instruction: `${notes}${NO_PROGRAM_FACTS} They're already registered for ${program.name}, so the admissions team will contact them soon and can answer this then. Don't ask for any details.`,
      fallbackReply: `I don't have those details here, but you're already registered for ${program.name}; our admissions team will contact you soon and can answer that.`,
      effects,
    };
  }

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

  if (asking) {
    // Never sign someone up for asking a question: offer, and let them say yes.
    const offer =
      toAsk.length > 0
        ? `Offer to sign them up for ${program.name} so the team can contact them, and ask for their ${joinLabels(toAsk)}.`
        : `Ask whether they'd like you to sign them up for ${program.name} so the team can contact them.`;
    return {
      action: "answer_program_question",
      instruction: `${notes}${NO_PROGRAM_FACTS} ${offer}`,
      fallbackReply: `I don't have details like schedules or fees here, but our admissions team can answer that. Would you like me to sign you up for ${program.name} so they can contact you?`,
      effects,
    };
  }

  if (toAsk.length > 0) {
    const labels = joinLabels(toAsk);
    // The program is named once, up front, so the question itself stays simple.
    const intro =
      understanding.intent === "lead_interest"
        ? `They want to join ${program.name}; say you need a few details to sign them up. `
        : `We're signing them up for ${program.name}. `;
    return {
      action: "ask_lead_details",
      instruction: `${notes}${intro}Ask for their ${labels}. Ask only for these; don't ask for anything else.`,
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

/** Actions after which the bot is waiting for the learner to say what's wrong. */
const ASKED_ABOUT_ISSUE = new Set(["ask_issue_clarification", "ask_issue_details"]);

/**
 * Support tickets, for enrolled learners only. One clarifying question at
 * most: if the problem is still unclear after it, a ticket is raised anyway
 * (category "other") so a person can follow up. But a ticket always needs
 * *some* problem: "create a ticket for me" with nothing wrong described never
 * creates one (the LLM gives no summary then), the bot just asks what's wrong.
 * Later messages about a problem update its ticket instead of creating a second one.
 */
function decideIssue(
  understanding: Understanding,
  contact: ContactFacts,
  chat: ChatFacts,
  offered: string,
): Decision {
  if (!contact.enrollment) {
    return {
      action: "issue_not_learner",
      instruction: `Say sorry about the problem. Explain that support tickets are for enrolled learners and this phone number isn't linked to an enrollment; if they are enrolled, ask them to message us from the number they registered with. Offer to help them choose a program (${offered}) instead.`,
      fallbackReply: `Sorry about that! Support tickets are for enrolled learners, and this number isn't linked to an enrollment. If you're enrolled, please message us from your registered number. Otherwise, I can help you choose a program (${offered}).`,
      effects: NO_EFFECTS,
    };
  }

  const summary = understanding.issue.summary?.trim() || null;
  const latestTicket = chat.tickets.at(-1);

  if (understanding.issue.is_vague || !summary) {
    if (latestTicket) {
      // "Still not working": a follow-up to the problem already reported here.
      return updateTicket(latestTicket.number, `Learner followed up: "${quote(chat.latest)}"`);
    }
    if (chat.lastAction && ASKED_ABOUT_ISSUE.has(chat.lastAction)) {
      // Still vague after the question: a real (if unclear) problem gets a ticket;
      // a bare request for one, with no problem described, never does.
      if (summary) return createTicket("other", summary, `Learner wrote: "${quote(chat.latest)}"`);
      return {
        action: "ask_issue_details",
        instruction:
          "They asked for a ticket but haven't said what's wrong. Say you can raise a support ticket as soon as they tell you what isn't working, and ask what exactly the problem is (for example: logging in, a payment, or a session recording). Don't say a ticket was raised.",
        fallbackReply:
          "I can raise a ticket as soon as you tell me what isn't working: logging in, a payment, or a session recording?",
        effects: NO_EFFECTS,
      };
    }
    return {
      action: "ask_issue_clarification",
      instruction:
        "Say sorry for the trouble and ask ONE short question to understand what exactly isn't working (for example: logging in, a payment, or a session recording).",
      fallbackReply: "Sorry about that! What exactly isn't working: logging in, a payment, or a session recording?",
      effects: NO_EFFECTS,
    };
  }

  const category = understanding.issue.category ?? "other";
  const sameCategory = chat.tickets.find((t) => t.category === category);
  // Extra detail about a problem often gets a different category than the
  // first message ("I also tried resetting my password"), so a follow-up goes
  // to the latest ticket rather than opening a near-duplicate.
  const target =
    sameCategory ?? (understanding.intent === "provide_details" ? latestTicket : undefined);
  if (target) return updateTicket(target.number, summary);
  return createTicket(category, summary, "");
}

function createTicket(category: IssueCategory, summary: string, details: string): Decision {
  const label = CATEGORY_LABELS[category];
  return {
    action: "create_ticket",
    instruction: `Say sorry about the problem (${summary}). Tell them we've raised support ticket ${TICKET_TOKEN} (category: ${label}) and our support team will get back to them soon. Write the ticket ID exactly as given.`,
    fallbackReply: `Sorry about that! I've raised support ticket ${TICKET_TOKEN} (${label}). Our support team will get back to you soon.`,
    effects: { ...NO_EFFECTS, ticket: { kind: "create", category, summary, details } },
  };
}

function updateTicket(ticketNumber: number, note: string): Decision {
  const ref = ticketRef(ticketNumber);
  return {
    action: "update_ticket",
    instruction: `Tell them we've added this to their existing support ticket ${ref}, so the support team will see it. Write the ticket ID exactly as given. Don't open a new ticket or ask for anything.`,
    fallbackReply: `Thanks, I've added that to your ticket ${ref}. Our support team will see it.`,
    effects: { ...NO_EFFECTS, ticket: { kind: "update", ticketNumber, note } },
  };
}

const CATEGORY_LABELS: Record<IssueCategory, string> = {
  login: "Login",
  payment: "Payment",
  recording: "Recording",
  other: "Other",
};

/** The person's own words on a ticket, kept short. */
function quote(text: string): string {
  const flat = text.trim().replace(/\s+/g, " ");
  return flat.length > 300 ? `${flat.slice(0, 299)}…` : flat;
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
