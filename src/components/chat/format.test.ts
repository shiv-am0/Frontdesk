import { describe, expect, it } from "vitest";

import { contactInitials, contactTitle, formatPhone } from "./format";

const visitor = { phone: "+919800000005", fullName: null, enrollment: null, leadPrograms: [] };
const learner = { phone: "+919800000001", fullName: "Aarav Sharma", enrollment: null, leadPrograms: [] };

describe("chat display helpers", () => {
  it("formats Indian numbers in readable groups and leaves others alone", () => {
    expect(formatPhone("+919800000001")).toBe("+91 98000 00001");
    expect(formatPhone("+14155552671")).toBe("+14155552671");
  });

  it("titles a contact by name, falling back to the phone number", () => {
    expect(contactTitle(learner)).toBe("Aarav Sharma");
    expect(contactTitle(visitor)).toBe("+91 98000 00005");
  });

  it("builds initials from up to two name parts", () => {
    expect(contactInitials(learner)).toBe("AS");
    expect(contactInitials({ ...learner, fullName: "Riya" })).toBe("R");
    expect(contactInitials(visitor)).toBe("#");
  });
});
