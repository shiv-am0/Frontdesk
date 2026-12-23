/** What the bot knows when it handles one message. Loaded from the database by the chat service. */

export type ProgramOption = { slug: string; name: string };

export type ContactFacts = {
  phone: string;
  fullName: string | null;
  email: string | null;
  yearsExperience: number | null;
  currentPosition: string | null;
  /** Enrolled learner = has paid and been placed in a cohort. Only the database sets this. */
  enrollment: { program: string; cohort: string } | null;
};

export type HistoryItem = { role: "user" | "bot"; content: string };

export type TurnContext = {
  contact: ContactFacts;
  /** Earlier messages in this conversation, oldest first (not including `latest`). */
  history: HistoryItem[];
  latest: string;
  programs: ProgramOption[];
};
