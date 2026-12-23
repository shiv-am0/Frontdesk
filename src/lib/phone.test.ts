import { describe, expect, it } from "vitest";

import { normalizePhone } from "./phone";

describe("normalizePhone", () => {
  it.each([
    ["+919800000001", "+919800000001"],
    ["9800000001", "+919800000001"],
    ["98000 00001", "+919800000001"],
    ["+91-98000-00001", "+919800000001"],
    ["+91 (98000) 00001", "+919800000001"],
    ["09800000001", "+919800000001"],
    ["919800000001", "+919800000001"],
    ["  9800000001  ", "+919800000001"],
    ["+14155552671", "+14155552671"], // US number with country code
    ["0014155552671", "+14155552671"], // 00 international prefix
  ])("normalizes %j to %j", (input, expected) => {
    expect(normalizePhone(input)).toBe(expected);
  });

  it.each([
    [""],
    ["   "],
    ["abc"],
    ["98000abc01"],
    ["12345"], // too short
    ["1234567890"], // 10 digits but not an Indian mobile (starts with 1)
    ["+911234567890"], // +91 but not a valid Indian mobile
    ["+9198000000"], // +91 with too few digits
    ["+0123456789"], // E.164 never starts with 0 after +
    ["+1234567890123456"], // longer than 15 digits
    ["++919800000001"],
  ])("rejects %j", (input) => {
    expect(normalizePhone(input)).toBeNull();
  });
});
