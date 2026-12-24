import { describe, expect, it } from "vitest";

import type { Understanding } from "@/server/llm/understanding";
import { mergeDetails, missingFields, validateDetails, type LeadDetails } from "./lead-details";

const none: Understanding["details"] = {
  full_name: null,
  email: null,
  phone: null,
  years_experience: null,
  current_position: null,
};
const details = (overrides: Partial<Understanding["details"]>) => ({ ...none, ...overrides });

describe("validateDetails", () => {
  it("returns nothing when nothing was given", () => {
    expect(validateDetails(none)).toEqual({ valid: {}, invalid: [] });
  });

  it("cleans valid values", () => {
    const result = validateDetails(
      details({
        full_name: "  Priya   Nair ",
        email: " Priya.Nair@Gmail.com ",
        years_experience: 2.56,
        current_position: " Final-year   student ",
      }),
    );
    expect(result).toEqual({
      valid: {
        fullName: "Priya Nair",
        email: "priya.nair@gmail.com",
        yearsExperience: 2.6,
        currentPosition: "Final-year student",
      },
      invalid: [],
    });
  });

  it.each(["José O'Brien-Núñez", "Dr. A. Kumar", "प्रिया नायर"])("accepts the name %s", (name) => {
    expect(validateDetails(details({ full_name: name })).valid.fullName).toBe(name);
  });

  it.each(["12345", "priya@gmail.com", "x", "", "-Priya", "a".repeat(81)])(
    "rejects the name %j",
    (name) => {
      expect(validateDetails(details({ full_name: name })).invalid).toEqual([
        { field: "fullName", reason: "doesn't look like a name" },
      ]);
    },
  );

  it.each(["priya@gmail", "priya.gmail.com", "@gmail.com", "priya @gmail.com"])(
    "rejects the email %j",
    (email) => {
      const result = validateDetails(details({ email }));
      expect(result.valid.email).toBeUndefined();
      expect(result.invalid.map((i) => i.field)).toEqual(["email"]);
    },
  );

  it.each([
    [0, 0],
    [0.5, 0.5],
    [60, 60],
    [3, 3],
  ])("accepts %d years of experience as %d", (input, expected) => {
    expect(validateDetails(details({ years_experience: input })).valid.yearsExperience).toBe(expected);
  });

  it.each([-1, 61, 70, Number.NaN])("rejects %d years of experience", (years) => {
    expect(validateDetails(details({ years_experience: years })).invalid.map((i) => i.field)).toEqual([
      "yearsExperience",
    ]);
  });

  it.each(["", "x", "1234"])("rejects the role %j", (role) => {
    expect(validateDetails(details({ current_position: role })).invalid.map((i) => i.field)).toEqual([
      "currentPosition",
    ]);
  });

  it("ignores a typed phone number: a lead uses the chat's number", () => {
    expect(validateDetails(details({ phone: "+91 98000 00001" }))).toEqual({ valid: {}, invalid: [] });
  });

  it("keeps valid fields when another one is invalid", () => {
    const result = validateDetails(details({ full_name: "Priya Nair", email: "priya@gmail" }));
    expect(result.valid).toEqual({ fullName: "Priya Nair" });
    expect(result.invalid.map((i) => i.field)).toEqual(["email"]);
  });
});

describe("missingFields and mergeDetails", () => {
  const empty: LeadDetails = { fullName: null, email: null, yearsExperience: null, currentPosition: null };

  it("lists unknown fields in asking order", () => {
    expect(missingFields(empty)).toEqual(["fullName", "email", "yearsExperience", "currentPosition"]);
    expect(missingFields({ ...empty, email: "a@b.co", yearsExperience: 0 })).toEqual([
      "fullName",
      "currentPosition",
    ]);
  });

  it("treats 0 years (fresher) as known, not missing", () => {
    expect(missingFields({ ...empty, yearsExperience: 0 })).not.toContain("yearsExperience");
  });

  it("lets a new value replace the known one (a correction)", () => {
    const known = { ...empty, email: "old@x.com", fullName: "Priya" };
    expect(mergeDetails(known, { email: "new@x.com" })).toEqual({ ...known, email: "new@x.com" });
  });
});
