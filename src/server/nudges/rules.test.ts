import { describe, expect, it } from "vitest";

import { nudgeMessage, nudgeStatus, type NudgeFacts } from "./rules";

const pastVisitor: NudgeFacts = {
  enrolled: false,
  notInterested: false,
  interestedProgram: "Data Analytics",
  signedUpForInterest: false,
  awaitingReply: false,
};

describe("nudgeStatus", () => {
  it("allows a nudge to a past visitor with a program, no sign-up and no pending nudge", () => {
    expect(nudgeStatus(pastVisitor)).toBe("can_nudge");
  });

  it.each([
    [{ enrolled: true }, "enrolled"],
    [{ notInterested: true }, "not_interested"],
    [{ interestedProgram: null }, "no_program"],
    [{ signedUpForInterest: true }, "signed_up"],
    [{ awaitingReply: true }, "awaiting_reply"],
  ] as const)("blocks %o as %s", (change, status) => {
    expect(nudgeStatus({ ...pastVisitor, ...change })).toBe(status);
  });

  it("puts enrolled first, then opt-out before anything the person could change later", () => {
    expect(nudgeStatus({ ...pastVisitor, enrolled: true, notInterested: true })).toBe("enrolled");
    expect(
      nudgeStatus({ ...pastVisitor, notInterested: true, interestedProgram: null, awaitingReply: true }),
    ).toBe("not_interested");
    expect(nudgeStatus({ ...pastVisitor, signedUpForInterest: true, awaitingReply: true })).toBe("signed_up");
  });
});

describe("nudgeMessage", () => {
  it("greets by first name, names the program and says how to opt out", () => {
    const text = nudgeMessage("  Riya   Patel ", "Data Analytics");
    expect(text).toMatch(/^Hi Riya! You were looking at our Data Analytics program\./);
    expect(text).toContain("Reply yes, or no if you'd rather not hear from us.");
  });

  it("doesn't invent a name when none is known", () => {
    expect(nudgeMessage(null, "Product Management")).toMatch(/^Hi! You were looking at our Product Management program\./);
  });
});
