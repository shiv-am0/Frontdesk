import { describe, expect, it } from "vitest";

import { cardFor } from "./cards";

const leads = new Map([["lead-1", { program: "Data Analytics" }]]);
const tickets = new Map([[1001, { category: "login" as const, status: "open" as const }]]);

describe("cardFor", () => {
  it("makes a lead card from the created lead's program", () => {
    expect(cardFor({ leadId: "lead-1" }, leads, tickets)).toEqual({ kind: "lead", program: "Data Analytics" });
  });

  it("makes a ticket card, created or added to", () => {
    expect(cardFor({ ticket: { number: 1001, created: true } }, leads, tickets)).toEqual({
      kind: "ticket",
      ticketNumber: 1001,
      category: "login",
      status: "open",
      created: true,
    });
    expect(cardFor({ ticket: { number: 1001, created: false } }, leads, tickets)).toMatchObject({ created: false });
  });

  it("shows nothing for turns that changed nothing card-worthy, or for rows that no longer exist", () => {
    expect(cardFor({}, leads, tickets)).toBeNull();
    expect(cardFor({ savedFields: ["email"], leadId: null, ticket: null }, leads, tickets)).toBeNull();
    expect(cardFor({ leadId: "gone" }, leads, tickets)).toBeNull();
    expect(cardFor({ ticket: { number: 9999, created: true } }, leads, tickets)).toBeNull();
  });
});
