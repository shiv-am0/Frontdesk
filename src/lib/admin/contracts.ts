/**
 * Shapes the admin views read: leads, tickets, and the decision trace of each
 * bot turn. Shared by the server queries, the API route and the UI.
 */
import type { AppliedEffects } from "@/server/chat/decide";
import type { NudgeStatus } from "@/server/nudges/rules";

export type LeadRow = {
  id: string;
  createdAt: string; // ISO 8601
  program: string;
  fullName: string;
  email: string;
  phone: string;
  yearsExperience: number;
  currentPosition: string;
  conversationId: string;
};

export type TicketRow = {
  ticketNumber: number;
  category: "login" | "payment" | "recording" | "other";
  status: "open" | "resolved";
  summary: string;
  /** Later context, one note per line. */
  details: string;
  createdAt: string;
  updatedAt: string;
  learner: {
    fullName: string | null;
    phone: string;
    enrollment: { program: string; cohort: string } | null;
  };
  conversationId: string;
};

export type LlmCallTrace = {
  purpose: "understand" | "reply";
  promptVersion: string;
  requestedModel: string;
  servedModel: string | null;
  status: "ok" | "error";
  attempts: number;
  latencyMs: number;
  promptTokens: number | null;
  completionTokens: number | null;
  costUsd: number | null;
  errorCode: string | null;
  errorMessage: string | null;
  rawOutput: string | null;
};

/** Why the bot sent one reply: what it understood, decided, changed, and each LLM call. */
export type DecisionTrace = {
  id: string;
  /** The user message this turn answered. */
  messageId: string;
  /** The bot reply it produced. */
  replyMessageId: string | null;
  intent: string | null;
  action: string;
  error: string | null;
  extracted: Record<string, unknown>;
  /** Rows written before this field existed hold {}, hence Partial. */
  effects: Partial<AppliedEffects>;
  createdAt: string;
  llmCalls: LlmCallTrace[];
};

/** Lists show the newest rows only; the page says so. */
export const ADMIN_LIST_LIMIT = 200;

/** A past contact (not an enrolled learner) on the Nudges page. */
export type NudgeCandidateRow = {
  contactId: string;
  phone: string;
  fullName: string | null;
  /** Program they last showed interest in. */
  interestedProgram: string | null;
  /** How many of the 4 lead details (name, email, experience, role) we already have. */
  detailsKnown: number;
  /** Enrolled learners are never listed, so never "enrolled". */
  status: Exclude<NudgeStatus, "enrolled">;
  /** When the latest nudge was sent, if ever. */
  lastNudgedAt: string | null;
  /** Their chat, if they have one. */
  conversationId: string | null;
};

/** LLM spend over a period. Turns include fallback turns that made no LLM call. */
export type UsageTotals = {
  turns: number;
  calls: number;
  failedCalls: number;
  promptTokens: number;
  completionTokens: number;
  costUsd: number;
  /** costUsd / turns; null when there were no turns. */
  avgCostPerTurnUsd: number | null;
};

export type UsageGroup = { key: string; calls: number; tokens: number; costUsd: number };

/** "Where is the money going?": the /admin/usage page. Costs are what OpenRouter reported. */
export type UsageReport = {
  windows: Array<{ label: string; totals: UsageTotals }>;
  byPurpose: UsageGroup[];
  byModel: UsageGroup[];
  byAction: Array<{ action: string; turns: number; costUsd: number; avgCostUsd: number }>;
  /** Last 14 days, IST, oldest first; days with no turns are included as zeros. */
  byDay: Array<{ day: string; turns: number; costUsd: number }>;
  topChats: Array<{ conversationId: string; fullName: string | null; phone: string; turns: number; costUsd: number }>;
};
