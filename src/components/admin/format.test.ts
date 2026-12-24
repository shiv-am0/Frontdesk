import { describe, expect, it } from "vitest";

import { formatAdminTime, formatYears } from "./format";

describe("admin formatting", () => {
  it("shows times in IST whatever the server's timezone", () => {
    // 10:00 UTC = 15:30 IST
    expect(formatAdminTime("2026-12-24T10:00:00.000Z")).toBe("24 Dec 2026, 15:30 IST");
  });

  it.each([
    [0, "0 (fresher)"],
    [1, "1 year"],
    [2.5, "2.5 years"],
  ])("formats %d years as %s", (years, text) => {
    expect(formatYears(years)).toBe(text);
  });
});
