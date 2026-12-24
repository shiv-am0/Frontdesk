import { describe, expect, it } from "vitest";

import type { Understanding } from "@/server/llm/understanding";
import { decide, NO_EFFECTS } from "./decide";
import type { ContactFacts } from "./turn-context";

const pm = { id: 1, slug: "product-management", name: "Product Management" };
const da = { id: 2, slug: "data-analytics", name: "Data Analytics" };
const programs = [pm, da];
const visitor: ContactFacts = {
  phone: "+919800000005",
  fullName: null,
  email: null,
  yearsExperience: null,
  currentPosition: null,
  enrollment: null,
  interestedProgram: null,
  leadProgramSlugs: [],
};
const learner: ContactFacts = {
  ...visitor,
  fullName: "Aarav",
  enrollment: { programSlug: "data-analytics", program: "Data Analytics", cohort: "Cohort 12" },
};
/** Everything known except the current role. */
const almostComplete: ContactFacts = {
  ...visitor,
  fullName: "Rohan Gupta",
  email: "rohan@example.com",
  yearsExperience: 0,
};

const noDetails: Understanding["details"] = {
  full_name: null,
  email: null,
  phone: null,
  years_experience: null,
  current_position: null,
};

function understanding(overrides: Partial<Understanding> = {}): Understanding {
  return {
    intent: "other",
    program_slug: null,
    program_text: null,
    details: noDetails,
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

const interest = (overrides: Partial<Understanding> = {}) =>
  understanding({ intent: "lead_interest", program_slug: "product-management", program_text: "PM course", ...overrides });
const details = (d: Partial<Understanding["details"]>) =>
  understanding({ intent: "provide_details", details: { ...noDetails, ...d } });

describe("decide: lead flow", () => {
  it("asks a new visitor for the first two details and remembers the program", () => {
    const d = decide(interest(), visitor, programs);
    expect(d.action).toBe("ask_lead_details");
    expect(d.instruction).toContain("To sign them up for Product Management, ask for their full name and email address.");
    expect(d.instruction).not.toContain("years");
    expect(d.effects).toEqual({
      markNotInterested: false,
      saveDetails: {},
      interestedProgramId: pm.id,
      createLeadProgramId: null,
    });
  });

  it("asks which program when none is named or remembered", () => {
    const d = decide(understanding({ intent: "lead_interest" }), visitor, programs);
    expect(d.action).toBe("ask_program");
    expect(d.instruction).toContain("Product Management, Data Analytics");
    expect(d.effects.interestedProgramId).toBeNull();
  });

  it("continues with the remembered program when a message only has details", () => {
    const d = decide(
      details({ full_name: "Priya Nair", email: "priya@example.com" }),
      { ...visitor, interestedProgram: da },
      programs,
    );
    expect(d.action).toBe("ask_lead_details");
    expect(d.instruction).toContain("Data Analytics, ask for their years of work experience and current role (job title, or student).");
    expect(d.effects.saveDetails).toEqual({ fullName: "Priya Nair", email: "priya@example.com" });
  });

  it("never asks again for details already on file", () => {
    const d = decide(interest(), almostComplete, programs);
    expect(d.action).toBe("ask_lead_details");
    expect(d.instruction).toContain("ask for their current role (job title, or student).");
    expect(d.instruction).not.toMatch(/full name|email address|years of work/);
  });

  it("creates the lead once the last detail arrives", () => {
    const d = decide(
      details({ current_position: "Final-year student" }),
      { ...almostComplete, interestedProgram: pm },
      programs,
    );
    expect(d.action).toBe("create_lead");
    expect(d.effects).toMatchObject({
      saveDetails: { currentPosition: "Final-year student" },
      interestedProgramId: pm.id,
      createLeadProgramId: pm.id,
    });
    expect(d.instruction).toContain('name "Rohan Gupta", email "rohan@example.com", 0 years of experience');
    expect(d.fallbackReply).toMatch(/^You're signed up for Product Management!/);
  });

  it("creates the lead in one message when everything is given at once", () => {
    const d = decide(
      interest({
        details: {
          ...noDetails,
          full_name: "Priya Nair",
          email: "priya@example.com",
          years_experience: 1,
          current_position: "Analyst",
        },
      }),
      visitor,
      programs,
    );
    expect(d.action).toBe("create_lead");
    expect(d.instruction).toContain("1 year of experience");
  });

  it("does not save an invalid email and asks for it first", () => {
    const d = decide(
      details({ full_name: "Priya Nair", email: "priya@gmail" }),
      { ...visitor, interestedProgram: pm },
      programs,
    );
    expect(d.action).toBe("ask_lead_details");
    expect(d.effects.saveDetails).toEqual({ fullName: "Priya Nair" });
    expect(d.instruction).toContain("The email address they gave doesn't look like a complete email address");
    expect(d.instruction).toContain("ask for their email address and years of work experience.");
    expect(d.fallbackReply).toMatch(/^That email address doesn't look like a complete email address\./);
  });

  it("asks for a bad correction again even when an older value is on file", () => {
    const complete = { ...almostComplete, currentPosition: "Analyst", interestedProgram: pm };
    const d = decide(details({ email: "not-an-email" }), complete, programs);
    expect(d.action).toBe("ask_lead_details");
    expect(d.effects.createLeadProgramId).toBeNull();
  });

  it("does not create a second lead for the same program, but saves corrections", () => {
    const d = decide(
      details({ email: "new@example.com" }),
      { ...almostComplete, interestedProgram: pm, leadProgramSlugs: [pm.slug] },
      programs,
    );
    expect(d.action).toBe("lead_exists");
    expect(d.effects.createLeadProgramId).toBeNull();
    expect(d.effects.saveDetails).toEqual({ email: "new@example.com" });
    expect(d.instruction).toContain("Confirm we've updated their email address.");
  });

  it("allows a lead for a different program than the existing one", () => {
    const d = decide(
      interest({ program_slug: "data-analytics", program_text: "data analytics" }),
      { ...almostComplete, currentPosition: "Analyst", leadProgramSlugs: [pm.slug] },
      programs,
    );
    expect(d.action).toBe("create_lead");
    expect(d.effects.createLeadProgramId).toBe(da.id);
  });

  it("tells a learner they're already enrolled in that program", () => {
    const d = decide(interest({ program_slug: "data-analytics", program_text: "DA" }), learner, programs);
    expect(d.action).toBe("already_enrolled");
    expect(d.instruction).toContain("Cohort 12");
    expect(d.effects).toEqual(NO_EFFECTS);
  });

  it("lets a learner sign up for a different program", () => {
    const d = decide(interest(), learner, programs);
    expect(d.action).toBe("ask_lead_details");
  });

  it("still saves valid details when the program isn't offered", () => {
    const d = decide(
      interest({ program_slug: null, program_text: "UX design", details: { ...noDetails, full_name: "Priya" } }),
      visitor,
      programs,
    );
    expect(d.action).toBe("program_not_offered");
    expect(d.effects.saveDetails).toEqual({ fullName: "Priya" });
    expect(d.effects.interestedProgramId).toBeNull();
  });

  it("ignores a typed phone number", () => {
    const d = decide(details({ phone: "+91 99999 00000" }), { ...visitor, interestedProgram: pm }, programs);
    expect(d.effects.saveDetails).toEqual({});
  });
});
