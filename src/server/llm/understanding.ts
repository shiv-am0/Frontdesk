/**
 * The structured "understanding" the LLM returns for each message.
 * This zod schema is the single source of truth: it validates the model's
 * answer, and the JSON Schema sent to OpenRouter is generated from it.
 *
 * The model only reports what it read. Whether an email is valid, which
 * program a slug maps to, and what to do next are decided by code.
 */
import { z } from "zod";

export const INTENTS = [
  "lead_interest", // wants to join a program, or says yes to signing up
  "program_question", // asks about a program (content, schedule, fees...) without asking to join
  "issue_report", // reports a problem (login, payment, recording, ...)
  "provide_details", // mainly answering with personal or issue details
  "opt_out", // not interested / don't contact me
  "greeting", // hi / thanks, no request
  "other", // anything else, including attempts to change the bot's rules
] as const;

export const ISSUE_CATEGORIES = ["login", "payment", "recording", "other"] as const;
export type IssueCategory = (typeof ISSUE_CATEGORIES)[number];

export const understandingSchema = z
  .object({
    intent: z.enum(INTENTS),
    program_slug: z.string().nullable(),
    program_text: z.string().nullable(),
    details: z
      .object({
        full_name: z.string().nullable(),
        email: z.string().nullable(),
        phone: z.string().nullable(),
        years_experience: z.number().nullable(),
        current_position: z.string().nullable(),
      })
      .strict(),
    issue: z
      .object({
        summary: z.string().nullable(),
        category: z.enum(ISSUE_CATEGORIES).nullable(),
        is_vague: z.boolean(),
      })
      .strict(),
  })
  .strict();

export type Understanding = z.infer<typeof understandingSchema>;

/** JSON Schema for OpenRouter's structured outputs (strict mode). */
export function understandingJsonSchema(): Record<string, unknown> {
  const schema = { ...(z.toJSONSchema(understandingSchema) as Record<string, unknown>) };
  delete schema.$schema; // some providers reject the meta-schema key
  return schema;
}

/** Parses the model's raw text. Returns null when it isn't valid JSON or doesn't match the schema. */
export function parseUnderstanding(raw: string): Understanding | null {
  let json: unknown;
  try {
    // Some providers wrap JSON in a ```json fence even in structured mode.
    json = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, ""));
  } catch {
    return null;
  }
  const result = understandingSchema.safeParse(json);
  return result.success ? result.data : null;
}
