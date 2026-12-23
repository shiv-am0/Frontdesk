import { describe, expect, it } from "vitest";

import type { Understanding } from "@/server/llm/understanding";
import { decide } from "./decide";
import type { ContactFacts } from "./turn-context";

const programs = [
  { slug: "product-management", name: "Product Management" },
  { slug: "data-analytics", name: "Data Analytics" },
];
const visitor: ContactFacts = {
  phone: "+919800000005",
  fullName: null,
  email: null,
  yearsExperience: null,
  currentPosition: null,
  enrollment: null,
};
const learner: ContactFacts = { ...visitor, fullName: "Aarav", enrollment: { program: "Data Analytics", cohort: "Cohort 12" } };

function understanding(overrides: Partial<Understanding> = {}): Understanding {
  return {
    intent: "other",
    program_slug: null,
    program_text: null,
    details: { full_name: null, email: null, phone: null, years_experience: null, current_position: null },
    issue: { summary: null, category: null, is_vague: false },
    ...overrides,
  };
}

describe("decide", () => {
  it("greets and lists the programs", () => {
    const d = decide(understanding({ intent: "greeting" }), visitor, programs);
    expect(d.action).toBe("greet");
    expect(d.instruction).toContain("Product Management, Data Analytics");
  });

  it("steers off-topic messages back", () => {
    expect(decide(understanding({ intent: "other" }), visitor, programs).action).toBe("steer_back");
  });

  it("opt-out marks the contact as not interested", () => {
    const d = decide(understanding({ intent: "opt_out" }), visitor, programs);
    expect(d.action).toBe("opt_out");
    expect(d.effects.markNotInterested).toBe(true);
  });

  it("names a known program when someone is interested", () => {
    const d = decide(
      understanding({ intent: "lead_interest", program_slug: "product-management", program_text: "PM course" }),
      visitor,
      programs,
    );
    expect(d.action).toBe("lead_interest_noted");
    expect(d.instruction).toContain("Product Management");
    expect(d.effects.markNotInterested).toBe(false);
  });

  it("says which programs exist when asked for one we don't offer", () => {
    const d = decide(
      understanding({ intent: "lead_interest", program_slug: null, program_text: "UX design course" }),
      visitor,
      programs,
    );
    expect(d.action).toBe("program_not_offered");
    expect(d.instruction).toContain('"UX design course"');
  });

  it("ignores a program slug the LLM made up", () => {
    const d = decide(
      understanding({ intent: "lead_interest", program_slug: "rocket-science", program_text: "rocket science" }),
      visitor,
      programs,
    );
    expect(d.action).toBe("program_not_offered");
  });

  it("asks one clarifying question for a vague issue", () => {
    const d = decide(
      understanding({ intent: "issue_report", issue: { summary: null, category: null, is_vague: true } }),
      learner,
      programs,
    );
    expect(d.action).toBe("ask_issue_clarification");
  });

  it("notes a clear issue", () => {
    const d = decide(
      understanding({
        intent: "issue_report",
        issue: { summary: "Cannot see yesterday's recording", category: "recording", is_vague: false },
      }),
      learner,
      programs,
    );
    expect(d.action).toBe("issue_noted");
    expect(d.instruction).toContain("Cannot see yesterday's recording");
  });

  it("treats extra details about a problem as part of the issue, not a lead", () => {
    const d = decide(
      understanding({
        intent: "provide_details",
        issue: { summary: "Login OTP never arrives", category: "login", is_vague: false },
      }),
      learner,
      programs,
    );
    expect(d.action).toBe("issue_noted");
  });
});
