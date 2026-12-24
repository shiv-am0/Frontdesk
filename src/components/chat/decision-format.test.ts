import { describe, expect, it } from "vitest";

import type { DecisionTrace, LlmCallTrace } from "@/lib/admin/contracts";
import { decisionLine, effectsSummary, formatCost, formatLatency, totalCost } from "./decision-format";

const call = (overrides: Partial<LlmCallTrace> = {}): LlmCallTrace => ({
  purpose: "understand",
  promptVersion: "understand.v1",
  requestedModel: "m",
  servedModel: "m",
  status: "ok",
  attempts: 1,
  latencyMs: 1400,
  promptTokens: 900,
  completionTokens: 80,
  costUsd: 0.00015,
  errorCode: null,
  errorMessage: null,
  rawOutput: null,
  ...overrides,
});

const trace = (overrides: Partial<DecisionTrace> = {}): DecisionTrace => ({
  id: "d1",
  messageId: "m1",
  replyMessageId: "m2",
  intent: "issue_report",
  action: "create_ticket",
  error: null,
  extracted: {},
  effects: {},
  createdAt: "2026-12-24T10:00:00.000Z",
  llmCalls: [],
  ...overrides,
});

describe("formatCost and formatLatency", () => {
  it.each([
    [0.000221, "$0.00022"],
    [0.0042, "$0.0042"],
    [1.234, "$1.2"],
    [0, "$0"],
    [null, "–"],
  ])("formats %s as %s", (usd, text) => {
    expect(formatCost(usd)).toBe(text);
  });

  it.each([
    [420, "420 ms"],
    [2600, "2.6 s"],
    [999.6, "1000 ms"],
  ])("formats %d ms as %s", (ms, text) => {
    expect(formatLatency(ms)).toBe(text);
  });
});

describe("decision summaries", () => {
  it("adds up costs, ignoring calls that reported none", () => {
    const traces = [
      trace({ llmCalls: [call(), call({ costUsd: null })] }),
      trace({ llmCalls: [call({ costUsd: 0.0001 })] }),
    ];
    expect(totalCost(traces)).toBeCloseTo(0.00025);
    expect(totalCost([trace()])).toBeNull();
  });

  it("names what a turn changed", () => {
    expect(
      effectsSummary({ ticket: { number: 1001, created: true }, leadId: "x", savedFields: ["email", "fullName"] }),
    ).toEqual(["TKT-1001 created", "lead created", "saved email, fullName"]);
    expect(effectsSummary({ ticket: { number: 1001, created: false }, markedNotInterested: true })).toEqual([
      "TKT-1001 updated",
      "marked not interested",
    ]);
    expect(effectsSummary({})).toEqual([]);
  });

  it("builds one line per turn", () => {
    const line = decisionLine(
      trace({
        effects: { ticket: { number: 1001, created: true } },
        llmCalls: [call(), call({ purpose: "reply", latencyMs: 1200, costUsd: 0.00007 })],
      }),
    );
    expect(line).toBe("issue_report → create_ticket · TKT-1001 created · 2.6 s · $0.00022");
  });

  it("shows a fallback turn without timings", () => {
    expect(decisionLine(trace({ intent: null, action: "fallback", error: "no_api_key" }))).toBe(
      "(not understood) → fallback · error: no_api_key",
    );
  });
});
