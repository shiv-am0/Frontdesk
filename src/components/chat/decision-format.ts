/**
 * Text for the per-message decision view. Pure functions, unit-tested.
 */
import type { DecisionTrace } from "@/lib/admin/contracts";
import { ticketRef } from "@/lib/ticket-ref";

/** "$0.00022": two significant digits are plenty for per-call costs. "–" when unknown. */
export function formatCost(usd: number | null): string {
  if (usd === null) return "–";
  if (usd === 0) return "$0";
  return `$${Number(usd.toPrecision(2))}`;
}

/** "420 ms" or "2.6 s". */
export function formatLatency(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
}

/** Sum of known costs; null when no call reported one. */
export function totalCost(traces: DecisionTrace[]): number | null {
  const costs = traces.flatMap((t) => t.llmCalls.map((c) => c.costUsd)).filter((c) => c !== null);
  return costs.length === 0 ? null : costs.reduce((sum, c) => sum + c, 0);
}

/** What the turn changed, in a few words: "TKT-1001 created", "lead created", "saved email". */
export function effectsSummary(effects: DecisionTrace["effects"]): string[] {
  const parts: string[] = [];
  if (effects.ticket) {
    parts.push(`${ticketRef(effects.ticket.number)} ${effects.ticket.created ? "created" : "updated"}`);
  }
  if (effects.leadId) parts.push("lead created");
  if (effects.leadsUpdated) parts.push(`${effects.leadsUpdated} lead(s) updated`);
  if (effects.savedFields?.length) parts.push(`saved ${effects.savedFields.join(", ")}`);
  if (effects.markedNotInterested) parts.push("marked not interested");
  return parts;
}

/** One line per turn: "issue_report → create_ticket · TKT-1001 created · 2.6 s · $0.00022". */
export function decisionLine(trace: DecisionTrace): string {
  const latency = trace.llmCalls.reduce((sum, call) => sum + call.latencyMs, 0);
  const parts = [
    `${trace.intent ?? "(not understood)"} → ${trace.action}`,
    ...effectsSummary(trace.effects),
    ...(trace.error ? [`error: ${trace.error}`] : []),
    ...(trace.llmCalls.length > 0 ? [formatLatency(latency), formatCost(totalCost([trace]))] : []),
  ];
  return parts.join(" · ");
}
