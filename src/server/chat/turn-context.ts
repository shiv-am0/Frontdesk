/** What the bot knows when it handles one message. Loaded from the database by the chat service. */
import type { IssueCategory } from "@/server/llm/understanding";

export type ProgramOption = { id: number; slug: string; name: string };

export type ContactFacts = {
  phone: string;
  fullName: string | null;
  email: string | null;
  yearsExperience: number | null;
  currentPosition: string | null;
  /** Enrolled learner = has paid and been placed in a cohort. Only the database sets this. */
  enrollment: { programSlug: string; program: string; cohort: string } | null;
  /** Program they last showed interest in (this chat or an earlier one). */
  interestedProgram: ProgramOption | null;
  /** Programs they already have a lead for. */
  leadProgramSlugs: string[];
};

export type TicketFact = { number: number; category: IssueCategory };

export type HistoryItem = { role: "user" | "bot"; content: string };

export type TurnContext = {
  contact: ContactFacts;
  /** Earlier messages in this conversation, oldest first (not including `latest`). */
  history: HistoryItem[];
  latest: string;
  programs: ProgramOption[];
  /** Tickets raised in this conversation, oldest first. */
  tickets: TicketFact[];
  /** The bot's previous action in this conversation (e.g. "ask_issue_clarification"). */
  lastAction: string | null;
};
