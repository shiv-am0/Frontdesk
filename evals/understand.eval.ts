/**
 * Runs the eval cases against real models and reports a score per model.
 * Real API calls cost money, so this never runs in `npm run test` or CI.
 *
 *   npm run eval                                       # default model, 1 run
 *   EVAL_MODELS="a/model,b/model:free" EVAL_RUNS=3 npm run eval
 *
 * Needs OPENROUTER_API_KEY in .env. Results are saved to evals/results/.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { expect, it } from "vitest";

import { DEFAULT_OPENROUTER_MODEL } from "@/env";
import type { TurnContext } from "@/server/chat/turn-context";
import { UNDERSTAND_PROMPT_VERSION } from "@/server/llm/prompts/understand.v2";
import { understandMessage } from "@/server/llm/steps";
import { scoreCase } from "./scoring";
import { CASES, PROGRAMS, type EvalCase } from "./understand.cases";

if (existsSync(".env")) process.loadEnvFile(".env");

const models = (process.env.EVAL_MODELS ?? DEFAULT_OPENROUTER_MODEL).split(",").map((m) => m.trim()).filter(Boolean);
const runs = Number(process.env.EVAL_RUNS ?? 1);

type CaseResult = { model: string; run: number; id: string; earned: number; possible: number; misses: string[]; latencyMs: number; costUsd: number; error: string | null };

function contextFor(testCase: EvalCase): TurnContext {
  return {
    contact: {
      phone: "+919800000099",
      fullName: null,
      email: null,
      yearsExperience: null,
      currentPosition: null,
      enrollment: null,
      interestedProgram: null,
      leadProgramSlugs: [],
      ...testCase.contact,
    },
    history: testCase.history ?? [],
    latest: testCase.latest,
    programs: PROGRAMS,
    tickets: [],
    lastAction: null,
  };
}

it("understand eval", { timeout: 30 * 60_000 }, async () => {
  const apiKey = process.env.OPENROUTER_API_KEY;
  expect(apiKey, "Set OPENROUTER_API_KEY in .env to run evals").toBeTruthy();

  const results: CaseResult[] = [];
  for (const model of models) {
    for (let run = 1; run <= runs; run++) {
      for (const testCase of CASES) {
        const step = await understandMessage(contextFor(testCase), { apiKey: apiKey!, model }, Date.now() + 30_000);
        const score = scoreCase(testCase, step.ok ? step.value : null);
        results.push({
          model,
          run,
          id: testCase.id,
          ...score,
          latencyMs: step.call.latencyMs,
          costUsd: step.call.costUsd ?? 0,
          error: step.ok ? null : step.errorCode,
        });
        // Free models allow ~20 requests/minute; stay under it.
        if (model.endsWith(":free")) await new Promise((r) => setTimeout(r, 3_500));
      }
    }
  }

  const summary = models.map((model) => {
    const rows = results.filter((r) => r.model === model);
    const earned = rows.reduce((sum, r) => sum + r.earned, 0);
    const possible = rows.reduce((sum, r) => sum + r.possible, 0);
    const latencies = rows.map((r) => r.latencyMs).sort((a, b) => a - b);
    return {
      model,
      score: `${((100 * earned) / possible).toFixed(1)}%`,
      points: `${earned}/${possible}`,
      perfectCases: `${rows.filter((r) => r.earned === r.possible).length}/${rows.length}`,
      failedCalls: rows.filter((r) => r.error).length,
      medianLatencyMs: latencies[Math.floor(latencies.length / 2)],
      totalCostUsd: Number(rows.reduce((sum, r) => sum + r.costUsd, 0).toFixed(6)),
    };
  });

  console.table(summary);
  const misses = results.filter((r) => r.misses.length > 0);
  if (misses.length) {
    console.log("Misses:");
    for (const r of misses) console.log(`  [${r.model} run ${r.run}] ${r.id}: ${r.error ?? r.misses.join(", ")}`);
  }

  mkdirSync("evals/results", { recursive: true });
  const file = `evals/results/understand-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  writeFileSync(file, JSON.stringify({ promptVersion: UNDERSTAND_PROMPT_VERSION, runs, summary, results }, null, 2));
  console.log(`Saved ${file}`);
});
