"use client";

/**
 * "Why did the bot say that?" for one bot reply: a one-line summary that
 * expands (native <details>) into what the LLM understood, what was saved,
 * and every LLM call with model, latency, tokens, cost and errors.
 */
import type { ReactNode } from "react";

import type { DecisionTrace, LlmCallTrace } from "@/lib/admin/contracts";
import { createStoredValue } from "@/lib/stored-value";
import { cn } from "@/lib/utils";
import { decisionLine, formatCost, formatLatency } from "./decision-format";

/** Whether decision traces are shown under bot replies. Remembered in this browser. */
export const showDecisionsSetting = createStoredValue("frontdesk.showDecisions");

export function DecisionTraceView({ trace }: { trace: DecisionTrace }) {
  return (
    <details className="max-w-[80%] self-start rounded-md border border-dashed bg-muted/60 px-2 py-1 text-xs text-muted-foreground">
      <summary className={cn("cursor-pointer font-mono", trace.error && "text-destructive")}>
        {decisionLine(trace)}
      </summary>
      <div className="mt-2 space-y-3 pb-1">
        <Section title="Understood (LLM call 1, validated)">
          <Json value={trace.extracted} />
        </Section>
        <Section title="Changed in the database">
          <Json value={trace.effects} />
        </Section>
        <Section title={`LLM calls (${trace.llmCalls.length})`}>
          {trace.llmCalls.length === 0 ? (
            <p>None: the turn ended before calling the model.</p>
          ) : (
            <ul className="space-y-2">
              {trace.llmCalls.map((call) => (
                <li key={call.purpose}>
                  <CallRow call={call} />
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>
    </details>
  );
}

function CallRow({ call }: { call: LlmCallTrace }) {
  const model = call.servedModel ?? call.requestedModel;
  const tokens =
    call.promptTokens !== null ? `${call.promptTokens} in / ${call.completionTokens ?? 0} out tokens` : "tokens unknown";
  return (
    <div className="space-y-0.5">
      <p className="font-medium text-foreground">
        {call.purpose} · {call.promptVersion} ·{" "}
        <span className={call.status === "error" ? "text-destructive" : undefined}>{call.status}</span>
      </p>
      <p>
        {model}
        {call.servedModel && call.servedModel !== call.requestedModel && ` (requested ${call.requestedModel})`}
      </p>
      <p>
        {formatLatency(call.latencyMs)} · {call.attempts} attempt{call.attempts === 1 ? "" : "s"} · {tokens} ·{" "}
        {formatCost(call.costUsd)}
      </p>
      {call.errorCode && (
        <p className="text-destructive">
          {call.errorCode}
          {call.errorMessage && `: ${call.errorMessage}`}
        </p>
      )}
      {call.rawOutput && (
        <details>
          <summary className="cursor-pointer">Raw output</summary>
          <pre className="mt-1 max-h-48 overflow-auto rounded bg-background p-2 whitespace-pre-wrap">{call.rawOutput}</pre>
        </details>
      )}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h4 className="mb-1 font-semibold text-foreground">{title}</h4>
      {children}
    </section>
  );
}

function Json({ value }: { value: unknown }) {
  return (
    <pre className="max-h-48 overflow-auto rounded bg-background p-2 whitespace-pre-wrap">
      {JSON.stringify(value, null, 2)}
    </pre>
  );
}
