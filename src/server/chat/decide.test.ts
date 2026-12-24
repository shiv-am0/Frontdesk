import { describe, expect, it } from "vitest";

import type { Understanding } from "@/server/llm/understanding";
import { decide, NO_EFFECTS, TICKET_TOKEN, type ChatFacts } from "./decide";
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

});

const interest = (overrides: Partial<Understanding> = {}) =>
  understanding({ intent: "lead_interest", program_slug: "product-management", program_text: "PM course", ...overrides });
const details = (d: Partial<Understanding["details"]>) =>
  understanding({ intent: "provide_details", details: { ...noDetails, ...d } });

describe("decide: lead flow", () => {
  it("asks a new visitor for the first two details and remembers the program", () => {
    const d = decide(interest(), visitor, programs);
    expect(d.action).toBe("ask_lead_details");
    expect(d.instruction).toContain("They want to join Product Management; say you need a few details to sign them up. Ask for their full name and email address.");
    expect(d.instruction).not.toContain("years");
    expect(d.effects).toEqual({
      markNotInterested: false,
      saveDetails: {},
      interestedProgramId: pm.id,
      createLeadProgramId: null,
      ticket: null,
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
    expect(d.instruction).toContain("We're signing them up for Data Analytics. Ask for their years of work experience and current role (job title, or student).");
    expect(d.effects.saveDetails).toEqual({ fullName: "Priya Nair", email: "priya@example.com" });
  });

  it("never asks again for details already on file", () => {
    const d = decide(interest(), almostComplete, programs);
    expect(d.action).toBe("ask_lead_details");
    expect(d.instruction).toContain("Ask for their current role (job title, or student).");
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
    expect(d.instruction).toContain("Ask for their email address and years of work experience.");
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

describe("decide: tickets", () => {
  const issue = (summary: string | null, category: Understanding["issue"]["category"], intent: Understanding["intent"] = "issue_report") =>
    understanding({ intent, issue: { summary, category, is_vague: summary === null } });
  const chat = (overrides: Partial<ChatFacts> = {}): ChatFacts => ({
    latest: "it's not working",
    tickets: [],
    lastAction: null,
    hasHistory: true,
    ...overrides,
  });

  it("doesn't raise tickets for people who aren't enrolled", () => {
    const d = decide(issue("Payment failed twice", "payment"), visitor, programs, chat());
    expect(d.action).toBe("issue_not_learner");
    expect(d.effects).toEqual(NO_EFFECTS);
  });

  it("asks one clarifying question for a vague issue", () => {
    const d = decide(issue(null, null), learner, programs, chat());
    expect(d.action).toBe("ask_issue_clarification");
    expect(d.effects.ticket).toBeNull();
  });

  /** A vague but real complaint: the LLM still summarises what they said. */
  const vague = (summary: string) =>
    understanding({ intent: "issue_report", issue: { summary, category: "other", is_vague: true } });

  it("raises an 'other' ticket when a real problem is still vague after the clarifying question", () => {
    const d = decide(
      vague("The learner says something is broken but has not said what."),
      learner,
      programs,
      chat({ lastAction: "ask_issue_clarification", latest: "idk, it just doesn't work" }),
    );
    expect(d.action).toBe("create_ticket");
    expect(d.effects.ticket).toEqual({
      kind: "create",
      category: "other",
      summary: "The learner says something is broken but has not said what.",
      details: 'Learner wrote: "idk, it just doesn\'t work"',
    });
  });

  it("asks a vague-but-real problem's clarifying question first, like any vague issue", () => {
    const d = decide(vague("The learner says it is not working."), learner, programs, chat());
    expect(d.action).toBe("ask_issue_clarification");
  });

  it.each(["ask_issue_clarification", "ask_issue_details"])(
    "never raises a ticket when no problem was described, even after %s",
    (lastAction) => {
      const d = decide(issue(null, null), learner, programs, chat({ lastAction, latest: "just make one" }));
      expect(d.action).toBe("ask_issue_details");
      expect(d.effects).toEqual(NO_EFFECTS);
      expect(d.instruction).toContain("Don't say a ticket was raised");
    },
  );

  it("raises the ticket once they finally describe it after ask_issue_details", () => {
    const d = decide(
      vague("The learner says the app is broken."),
      learner,
      programs,
      chat({ lastAction: "ask_issue_details", latest: "the app is just broken" }),
    );
    expect(d.action).toBe("create_ticket");
    expect(d.effects.ticket).toMatchObject({ kind: "create", category: "other" });
  });

  it("raises a ticket with the ID placeholder for a clear problem", () => {
    const d = decide(issue("Learner's login OTP never arrives", "login"), learner, programs, chat());
    expect(d.action).toBe("create_ticket");
    expect(d.effects.ticket).toEqual({ kind: "create", category: "login", summary: "Learner's login OTP never arrives", details: "" });
    expect(d.instruction).toContain(`support ticket ${TICKET_TOKEN} (category: Login)`);
    expect(d.fallbackReply).toContain(TICKET_TOKEN);
  });

  it("uses category 'other' when the LLM gave none", () => {
    const d = decide(issue("Certificate has a typo", null), learner, programs, chat());
    expect(d.effects.ticket).toMatchObject({ kind: "create", category: "other" });
  });

  it("updates the ticket of the same category instead of creating another", () => {
    const d = decide(
      issue("Learner reset the password but still can't log in", "login"),
      learner,
      programs,
      chat({ tickets: [{ number: 1001, category: "login" }] }),
    );
    expect(d.action).toBe("update_ticket");
    expect(d.effects.ticket).toEqual({
      kind: "update",
      ticketNumber: 1001,
      note: "Learner reset the password but still can't log in",
    });
    expect(d.instruction).toContain("TKT-1001");
  });

  it("adds a follow-up detail to the latest ticket even if its category differs", () => {
    const d = decide(
      issue("Learner is using the Android app", "other", "provide_details"),
      learner,
      programs,
      chat({ tickets: [{ number: 1001, category: "payment" }, { number: 1002, category: "login" }] }),
    );
    expect(d.effects.ticket).toMatchObject({ kind: "update", ticketNumber: 1002 });
  });

  it("opens a second ticket for a newly reported, different problem", () => {
    const d = decide(
      issue("Yesterday's session recording is missing", "recording"),
      learner,
      programs,
      chat({ tickets: [{ number: 1001, category: "login" }] }),
    );
    expect(d.effects.ticket).toMatchObject({ kind: "create", category: "recording" });
  });

  it("adds a vague 'still not working' to the existing ticket instead of asking again", () => {
    const d = decide(
      issue(null, null),
      learner,
      programs,
      chat({ latest: "still not working!!", tickets: [{ number: 1003, category: "login" }] }),
    );
    expect(d.effects.ticket).toEqual({ kind: "update", ticketNumber: 1003, note: 'Learner followed up: "still not working!!"' });
  });

  it("keeps a very long message short on the ticket", () => {
    const d = decide(
      vague("The learner says something is wrong."),
      learner,
      programs,
      chat({ lastAction: "ask_issue_clarification", latest: "x ".repeat(400) }),
    );
    const ticket = d.effects.ticket;
    expect(ticket?.kind).toBe("create");
    expect(ticket?.kind === "create" && ticket.details.length).toBeLessThanOrEqual(320);
  });
});

describe("decide: program questions and short greetings", () => {
  const question = (overrides: Partial<Understanding> = {}) =>
    understanding({ intent: "program_question", program_slug: "data-analytics", program_text: "data analytics", ...overrides });
  const chat: ChatFacts = { latest: "", tickets: [], lastAction: null, hasHistory: false };

  it("answers honestly, offers to sign up, and remembers the program, without creating a lead", () => {
    const d = decide(question(), visitor, programs, chat);
    expect(d.action).toBe("answer_program_question");
    expect(d.instruction).toContain("don't have details like curriculum, schedule or fees");
    expect(d.instruction).toContain("Don't make up any program facts");
    expect(d.instruction).toContain("Offer to sign them up for Data Analytics");
    expect(d.instruction).toContain("ask for their full name and email address");
    expect(d.effects).toMatchObject({ interestedProgramId: da.id, createLeadProgramId: null });
  });

  it("only asks whether to sign up when every detail is already known", () => {
    const known = { ...almostComplete, currentPosition: "Analyst" };
    const d = decide(question(), known, programs, chat);
    expect(d.instruction).toContain("Ask whether they'd like you to sign them up for Data Analytics");
    expect(d.effects.createLeadProgramId).toBeNull();
  });

  it("asks which program when the question names none", () => {
    const d = decide(question({ program_slug: null, program_text: null }), visitor, programs, chat);
    expect(d.action).toBe("answer_program_question");
    expect(d.instruction).toContain("Ask which program they're asking about");
  });

  it("still says a program we don't run isn't offered", () => {
    const d = decide(question({ program_slug: null, program_text: "UX design" }), visitor, programs, chat);
    expect(d.action).toBe("program_not_offered");
  });

  it("tells someone already registered that the team will answer", () => {
    const d = decide(question(), { ...visitor, leadProgramSlugs: [da.slug] }, programs, chat);
    expect(d.action).toBe("answer_program_question");
    expect(d.instruction).toContain("already registered for Data Analytics");
    expect(d.instruction).toContain("Don't ask for any details");
  });

  it("points a learner asking about their own program to the learning platform", () => {
    const d = decide(question(), learner, programs, chat);
    expect(d.action).toBe("answer_program_question");
    expect(d.instruction).toContain("learning platform");
    expect(d.effects).toEqual(NO_EFFECTS);
  });

  it("keeps a thank-you or goodbye in an ongoing chat short", () => {
    const first = decide(understanding({ intent: "greeting" }), visitor, programs, chat);
    const later = decide(understanding({ intent: "greeting" }), visitor, programs, { ...chat, hasHistory: true });
    expect(first.instruction).toContain("Product Management, Data Analytics");
    expect(later.action).toBe("greet");
    expect(later.instruction).toContain("Reply briefly");
    expect(later.instruction).not.toContain("Product Management");
  });
});
