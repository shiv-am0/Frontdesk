import { describe, expect, it } from "vitest";

import type { Understanding } from "@/server/llm/understanding";
import { matches, scoreCase } from "./scoring";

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
});
