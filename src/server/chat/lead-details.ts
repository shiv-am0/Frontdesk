/**
 * Lead details: is each value usable, and what is still missing?
 *
 * The LLM copies what the person typed ("priya@gmail", "fresher"); this code
 * decides whether a value can be saved. Pure functions, no LLM, no database.
 * The phone number is not collected here: a lead uses the number the person
 * is chatting from.
 */
import { z } from "zod";

import type { Understanding } from "@/server/llm/understanding";

/** Asked in this order, so the conversation feels the same every time. */
export const LEAD_FIELDS = ["fullName", "email", "yearsExperience", "currentPosition"] as const;
export type LeadField = (typeof LEAD_FIELDS)[number];

export type DetailValues = {
  fullName: string;
  email: string;
  yearsExperience: number;
  currentPosition: string;
};

/** What we know about a person; null = not collected yet. */
export type LeadDetails = { [K in LeadField]: DetailValues[K] | null };

export const FIELD_LABELS: Record<LeadField, string> = {
  fullName: "full name",
  email: "email address",
  yearsExperience: "years of work experience",
  currentPosition: "current role (job title, or student)",
};

export type InvalidDetail = { field: LeadField; reason: string };

export type ValidatedDetails = {
  /** Values that can be saved, already cleaned (trimmed, lower-cased email, rounded years). */
  valid: Partial<DetailValues>;
  /** Values the person gave that can't be saved, with a reason to show them. */
  invalid: InvalidDetail[];
};

// Letters (any script), then letters, spaces and the punctuation real names use.
const NAME = /^[\p{L}\p{M}][\p{L}\p{M} .'-]*$/u;
const emailSchema = z.email();

/** Checks every detail the LLM extracted. Details that weren't given (null) are simply absent. */
export function validateDetails(extracted: Understanding["details"]): ValidatedDetails {
  const valid: Partial<DetailValues> = {};
  const invalid: InvalidDetail[] = [];

  if (extracted.full_name !== null) {
    const name = collapseSpaces(extracted.full_name);
    if (name.length >= 2 && name.length <= 80 && NAME.test(name)) valid.fullName = name;
    else invalid.push({ field: "fullName", reason: "doesn't look like a name" });
  }

  if (extracted.email !== null) {
    const email = extracted.email.trim().toLowerCase();
    if (emailSchema.safeParse(email).success) valid.email = email;
    else invalid.push({ field: "email", reason: "doesn't look like a complete email address" });
  }

  if (extracted.years_experience !== null) {
    const years = extracted.years_experience;
    // The database column holds one decimal place (numeric(3,1)), e.g. 2.5.
    if (Number.isFinite(years) && years >= 0 && years <= 60) {
      valid.yearsExperience = Math.round(years * 10) / 10;
    } else {
      invalid.push({ field: "yearsExperience", reason: "should be between 0 and 60 years" });
    }
  }

  if (extracted.current_position !== null) {
    const position = collapseSpaces(extracted.current_position);
    if (position.length >= 2 && position.length <= 120 && /\p{L}/u.test(position)) {
      valid.currentPosition = position;
    } else {
      invalid.push({ field: "currentPosition", reason: "doesn't look like a job title or role" });
    }
  }

  return { valid, invalid };
}

/** Known details with the new valid values on top (a new value is a correction). */
export function mergeDetails(known: LeadDetails, updates: Partial<DetailValues>): LeadDetails {
  return { ...known, ...updates };
}

/** Fields still unknown, in asking order. */
export function missingFields(details: LeadDetails): LeadField[] {
  return LEAD_FIELDS.filter((field) => details[field] === null);
}

function collapseSpaces(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}
