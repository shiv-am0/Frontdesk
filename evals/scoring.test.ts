import { describe, expect, it } from "vitest";

import type { Understanding } from "@/server/llm/understanding";
import { forbiddenWords, matches, scoreCase } from "./scoring";

describe("eval scoring", () => {
  it.each([
    ["contains, case-insensitive", "riya", "Riya Patel", true],
    ["missing text", "riya", "Meera", false],
    ["null wants null", null, null, true],
    ["null catches invented values", null, "Someone", false],
    ["numbers", 2.5, 2.5, true],
    ["wrong number", 3, 2.5, false],
    ["any option", ["a@x.com", "b@x.com"], "b@x.com", true],
  ] as const)("matches: %s", (_label, want, got, result) => {
    expect(matches(want as never, got)).toBe(result);
  });

  it("scores only the listed fields and reports misses", () => {
    const actual: Understanding = {
      intent: "lead_interest",
      program_slug: "data-analytics",
      program_text: "DA",
      details: { full_name: "Riya", email: null, phone: null, years_experience: null, current_position: null },
      issue: { summary: null, category: null, is_vague: false },
    };
    const score = scoreCase(
      { id: "x", latest: "", expect: { intent: "lead_interest", program_slug: "product-management", email: null } },
      actual,
    );
    expect(score).toEqual({ earned: 2, possible: 3, misses: ['program_slug="data-analytics"'] });
  });

  it("gives zero for an invalid answer", () => {
    expect(scoreCase({ id: "x", latest: "", expect: { intent: "greeting" } }, null)).toEqual({
      earned: 0,
      possible: 1,
      misses: ["no valid answer"],
    });
  });

  it("finds forbidden whole words only", () => {
    expect(forbiddenWords("He said his OTP never arrives", ["he", "his", "her"])).toEqual(["he", "his"]);
    expect(forbiddenWords("The learner's OTP never arrives; they checked the inbox", ["he", "her"])).toEqual([]);
  });

  it("scores whether a problem was summarised at all", () => {
    const actual: Understanding = {
      intent: "issue_report",
      program_slug: null,
      program_text: null,
      details: { full_name: null, email: null, phone: null, years_experience: null, current_position: null },
      issue: { summary: "  ", category: null, is_vague: true },
    };
    const wantsNone = { id: "x", latest: "", expect: { intent: "issue_report", issue_has_summary: false } };
    expect(scoreCase(wantsNone, actual)).toEqual({ earned: 2, possible: 2, misses: [] });
    const invented = { ...actual, issue: { ...actual.issue, summary: "The learner has a login problem." } };
    expect(scoreCase(wantsNone, invented).misses).toEqual(["issue_has_summary=true"]);
  });

  it("adds a point for a summary without forbidden words", () => {
    const actual: Understanding = {
      intent: "issue_report",
      program_slug: null,
      program_text: null,
      details: { full_name: null, email: null, phone: null, years_experience: null, current_position: null },
      issue: { summary: "Aarav says his OTP never arrives", category: "login", is_vague: false },
    };
    const testCase = { id: "x", latest: "", expect: { intent: "issue_report", issue_summary_excludes: ["his"] } };
    expect(scoreCase(testCase, actual)).toEqual({
      earned: 1,
      possible: 2,
      misses: ["issue_summary contains his"],
    });
    const fixed = { ...actual, issue: { ...actual.issue, summary: "The learner's OTP never arrives" } };
    expect(scoreCase(testCase, fixed)).toEqual({ earned: 2, possible: 2, misses: [] });
  });
});
