import type { Understanding } from "@/server/llm/understanding";
import type { EvalCase, Expected } from "./understand.cases";

export type CaseScore = { earned: number; possible: number; misses: string[] };

/** One point per expected field. Returns which fields were wrong, for the report. */
export function scoreCase(testCase: EvalCase, actual: Understanding | null): CaseScore {
  const expected = testCase.expect;
  const checks: Array<[string, Expected | string[], unknown]> = [["intent", expected.intent, actual?.intent]];
  const fields: Array<[keyof EvalCase["expect"], unknown]> = [
    ["program_slug", actual?.program_slug],
    ["program_text", actual?.program_text],
    ["full_name", actual?.details.full_name],
    ["email", actual?.details.email],
    ["years_experience", actual?.details.years_experience],
    ["current_position", actual?.details.current_position],
    ["issue_category", actual?.issue.category],
    ["issue_is_vague", actual?.issue.is_vague],
    // Whether any problem was summarised at all (a bare "create a ticket" must have none).
    ["issue_has_summary", actual ? Boolean(actual.issue.summary?.trim()) : undefined],
  ];
  for (const [name, value] of fields) {
    if (name in expected) checks.push([name, expected[name] as Expected, value]);
  }

  const misses = actual
    ? checks.filter(([, want, got]) => !matches(want, got)).map(([name, , got]) => `${name}=${JSON.stringify(got)}`)
    : ["no valid answer"];

  // One more point: the summary must avoid these words (e.g. guessed pronouns).
  if (expected.issue_summary_excludes) {
    checks.push(["issue_summary_excludes", null, null]);
    const found = actual ? forbiddenWords(actual.issue.summary ?? "", expected.issue_summary_excludes) : [];
    if (actual && found.length > 0) misses.push(`issue_summary contains ${found.join(", ")}`);
  }
  return { earned: actual ? checks.length - misses.length : 0, possible: checks.length, misses };
}

export function matches(want: Expected | string[], got: unknown): boolean {
  if (Array.isArray(want)) return want.some((option) => matches(option, got));
  if (want === null) return got === null || got === undefined;
  if (typeof want === "number") return typeof got === "number" && Math.abs(got - want) < 0.01;
  if (typeof want === "boolean") return got === want;
  return typeof got === "string" && got.toLowerCase().includes(want.toLowerCase());
}

/** Which of `words` appear in `text` as whole words, case-insensitive. */
export function forbiddenWords(text: string, words: string[]): string[] {
  const tokens = new Set(text.toLowerCase().match(/[a-z']+/g) ?? []);
  return words.filter((word) => tokens.has(word.toLowerCase()));
}
