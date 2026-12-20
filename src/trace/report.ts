// Copyright 2026 Ayesh Almeida
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

import type { FactoryEvent } from "../schemas/events.js";

export interface RunData {
  id: string;
  events: FactoryEvent[];
}

const fmtCost = (n: number) => `$${n.toFixed(4)}`;

/** One run's timeline, one line per event, with causal links shown as "<- #seq". */
export function runTimeline(run: RunData): string {
  const lines = run.events.map((e) => {
    const who = [e.role, e.harness && e.model ? `${e.harness}/${e.model}` : e.harness].filter(Boolean).join(" ");
    const what = [e.type, e.gate, e.ok === undefined ? undefined : e.ok ? "ok" : "FAILED"].filter(Boolean).join(" ");
    const where = e.taskId ? `task ${e.taskId}${e.attempt ? `#${e.attempt}` : ""}` : "";
    const cost = e.costUsd ? fmtCost(e.costUsd) : "";
    const cause = e.parent ? `<- #${e.parent}` : "";
    return [`#${e.seq}`, e.ts, where, what, who, cost, cause, e.evidenceRef ? `[${e.evidenceRef}]` : ""].filter(Boolean).join("  ");
  });
  return [`Run ${run.id}`, ...lines].join("\n");
}

export interface RoleStats {
  /** Units of work the role did (tasks for coder and reviewer-verify, plans for planner). */
  units: number;
  firstPass: number;
  rate: number | null;
}

export interface AggregateReport {
  runs: number;
  /** First-attempt acceptance, by role. The coder's unit is a task, the planner's a run. */
  firstPass: Record<"planner" | "reviewer-verify" | "coder" | "reviewer-review", RoleStats>;
  /** Failed gate events per gate name, and how many runs they appeared in. */
  retriesPerGate: Record<string, { failures: number; runs: number }>;
  cost: {
    tasks: number;
    totalUsd: number;
    perTaskUsd: number | null;
    /** Steps whose harness reports no cost (Codex reports tokens only). */
    stepsWithoutCost: number;
    tokens: { input: number; output: number };
  };
}

const stats = (units: number, firstPass: number): RoleStats => ({ units, firstPass, rate: units === 0 ? null : firstPass / units });

/**
 * Aggregate several runs. Everything is derived from factory events alone, so it works with no session logs.
 * "First pass" means the role's work was accepted by its gate on the first attempt.
 */
export function aggregate(runs: RunData[]): AggregateReport {
  const planner = { units: 0, pass: 0 };
  const verify = { units: 0, pass: 0 };
  const coder = { units: 0, pass: 0 };
  const review = { units: 0, pass: 0 };
  const gates: AggregateReport["retriesPerGate"] = {};
  const cost = { total: 0, none: 0, input: 0, output: 0 };
  const taskIds = new Set<string>();

  for (const run of runs) {
    const failedHere = new Set<string>();
    const firstPlan = run.events.find((e) => e.gate === "plan-valid");
    if (firstPlan) {
      planner.units++;
      if (firstPlan.ok) planner.pass++;
    }
    const tasks = new Map<string, FactoryEvent[]>();
    for (const e of run.events) {
      if (e.taskId) tasks.set(e.taskId, [...(tasks.get(e.taskId) ?? []), e]);
      if (e.type === "gate" && e.ok === false && e.gate) {
        gates[e.gate] ??= { failures: 0, runs: 0 };
        gates[e.gate]!.failures++;
        failedHere.add(e.gate);
      }
      if (e.type === "step") {
        if (typeof e.costUsd === "number") cost.total += e.costUsd;
        else cost.none++;
        cost.input += e.tokens?.input ?? 0;
        cost.output += e.tokens?.output ?? 0;
        if (e.taskId) taskIds.add(`${run.id}/${e.taskId}`);
      }
    }
    for (const g of failedHere) gates[g]!.runs++;
    for (const evs of tasks.values()) {
      const red = evs.find((e) => e.gate === "red");
      if (red) {
        verify.units++;
        if (red.ok && red.attempt === 1) verify.pass++;
      }
      const done = evs.find((e) => e.type === "task.done");
      if (done) {
        coder.units++;
        if (done.attempt === 1) coder.pass++;
      }
      const review1 = evs.find((e) => e.gate === "review");
      if (review1) {
        review.units++;
        if (review1.ok && review1.attempt === 1) review.pass++;
      }
    }
  }
  return {
    runs: runs.length,
    firstPass: {
      planner: stats(planner.units, planner.pass),
      "reviewer-verify": stats(verify.units, verify.pass),
      coder: stats(coder.units, coder.pass),
      "reviewer-review": stats(review.units, review.pass),
    },
    retriesPerGate: gates,
    cost: {
      tasks: taskIds.size,
      totalUsd: cost.total,
      perTaskUsd: taskIds.size === 0 ? null : cost.total / taskIds.size,
      stepsWithoutCost: cost.none,
      tokens: { input: cost.input, output: cost.output },
    },
  };
}

export function renderAggregate(r: AggregateReport): string {
  const pct = (s: RoleStats) => (s.rate === null ? "n/a" : `${Math.round(s.rate * 100)}% (${s.firstPass}/${s.units})`);
  const gates = Object.entries(r.retriesPerGate).sort((a, b) => b[1].failures - a[1].failures);
  return [
    `Runs: ${r.runs}`,
    "",
    "First-pass rate (accepted on the first attempt):",
    `  planner           ${pct(r.firstPass.planner)}`,
    `  reviewer (verify) ${pct(r.firstPass["reviewer-verify"])}`,
    `  coder             ${pct(r.firstPass.coder)}`,
    `  reviewer (review) ${pct(r.firstPass["reviewer-review"])}`,
    "",
    "Failures per gate:",
    ...(gates.length ? gates.map(([g, v]) => `  ${g.padEnd(28)} ${v.failures} in ${v.runs} run(s)`) : ["  none"]),
    "",
    `Cost: ${fmtCost(r.cost.totalUsd)} over ${r.cost.tasks} task(s)${r.cost.perTaskUsd === null ? "" : `, ${fmtCost(r.cost.perTaskUsd)} per task`}`,
    `Tokens: ${r.cost.tokens.input} in, ${r.cost.tokens.output} out${r.cost.stepsWithoutCost ? `; ${r.cost.stepsWithoutCost} step(s) report no cost` : ""}`,
  ].join("\n");
}
