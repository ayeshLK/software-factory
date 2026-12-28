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
  /** Units of work the role did (plans for planner, tasks for the other steps). */
  units: number;
  firstPass: number;
  rate: number | null;
}

export type RoleStep = "planner" | "tester-verify" | "coder" | "reviewer-review";

export interface AggregateReport {
  runs: number;
  /** First-attempt acceptance, by role. The coder's unit is a task, the planner's a run. */
  firstPass: Record<RoleStep, RoleStats>;
  /** Failed gate events per gate name, and how many runs they appeared in. */
  retriesPerGate: Record<string, { failures: number; runs: number }>;
  /** Judged failures by the judge's answer, the faults people named, and how many of those overruled the judge. */
  judgements: { judged: Record<string, number>; answered: number; overruled: number; blindPassed: number; blindRefused: number };
  cost: {
    tasks: number;
    totalUsd: number;
    perTaskUsd: number | null;
    /** Steps whose harness reports no cost (Codex reports tokens only). */
    stepsWithoutCost: number;
    tokens: { input: number; output: number };
  };
}

export interface RoleUnit {
  runId: string;
  taskId?: string;
  firstPass: boolean;
  ts: string;
  harness?: FactoryEvent["harness"];
  model?: string;
  promptHash?: string;
}

/** Extract the work counted by the report and attach metadata from the first attempt. */
export function roleUnits(run: RunData): Record<RoleStep, RoleUnit[]> & Partial<Record<string, RoleUnit[]>> {
  const units: Record<RoleStep, RoleUnit[]> = {
    planner: [],
    "tester-verify": [],
    coder: [],
    "reviewer-review": [],
  };

  function add(step: RoleStep, outcome: FactoryEvent, firstPass: boolean, call?: FactoryEvent, taskId?: string) {
    const unit: RoleUnit = { runId: run.id, firstPass, ts: call?.ts ?? outcome.ts };
    if (taskId !== undefined) unit.taskId = taskId;
    if (call?.harness !== undefined) unit.harness = call.harness;
    if (call?.model !== undefined) unit.model = call.model;
    const hashes = call?.versions.promptHashes;
    if (hashes?.role !== undefined || hashes?.additions !== undefined) {
      unit.promptHash = JSON.stringify([hashes.role, hashes.additions]);
    }
    units[step].push(unit);
  }

  const plan = run.events.find((e) => e.gate === "plan-valid");
  if (plan) add("planner", plan, plan.ok === true, run.events.find((e) => e.type === "plan.attempt"));

  const tasks = new Map<string, FactoryEvent[]>();
  for (const e of run.events) {
    if (!e.taskId) continue;
    const events = tasks.get(e.taskId);
    if (events) events.push(e);
    else tasks.set(e.taskId, [e]);
  }
  for (const [taskId, events] of tasks) {
    const firstCall = (phase: string) => events.find((e) => e.type === "step" && e.attempt === 1 && e.data?.phase === phase);
    const red = events.find((e) => e.gate === "red");
    if (red) add("tester-verify", red, red.ok === true && red.attempt === 1, firstCall("verify"), taskId);
    const done = events.find((e) => e.type === "task.done");
    if (done) add("coder", done, done.attempt === 1, firstCall("code"), taskId);
    const review = events.find((e) => e.gate === "review");
    if (review) add("reviewer-review", review, review.ok === true && review.attempt === 1, firstCall("review"), taskId);
  }
  return units;
}

/**
 * Aggregate several runs. Everything is derived from factory events alone, so it works with no session logs.
 * "First pass" means the role's work was accepted by its gate on the first attempt.
 */
export function aggregate(runs: RunData[]): AggregateReport {
  const firstPass: AggregateReport["firstPass"] = {
    planner: { units: 0, firstPass: 0, rate: null },
    "tester-verify": { units: 0, firstPass: 0, rate: null },
    coder: { units: 0, firstPass: 0, rate: null },
    "reviewer-review": { units: 0, firstPass: 0, rate: null },
  };
  const steps = Object.keys(firstPass) as RoleStep[];
  const gates: AggregateReport["retriesPerGate"] = {};
  const cost = { total: 0, none: 0, input: 0, output: 0 };
  const taskIds = new Set<string>();
  const judgements: AggregateReport["judgements"] = { judged: {}, answered: 0, overruled: 0, blindPassed: 0, blindRefused: 0 };

  for (const run of runs) {
    const failedHere = new Set<string>();
    const units = roleUnits(run);
    for (const step of steps) {
      firstPass[step].units += units[step].length;
      firstPass[step].firstPass += units[step].filter((unit) => unit.firstPass).length;
    }
    for (const e of run.events) {
      if (e.type === "gate" && e.ok === false && e.gate) {
        gates[e.gate] ??= { failures: 0, runs: 0 };
        gates[e.gate]!.failures++;
        failedHere.add(e.gate);
      }
      if (e.type === "gate" && e.gate === "judge" && typeof e.data?.fault === "string") {
        judgements.judged[e.data.fault] = (judgements.judged[e.data.fault] ?? 0) + 1;
      }
      if (e.type === "gate" && e.gate === "blind-check") judgements[e.data?.passed === true ? "blindPassed" : "blindRefused"]++;
      if (e.type === "gate" && e.gate === "judge-answer") {
        judgements.answered++;
        // A judge that could not tell was not overruled.
        if (e.data?.judged !== "unsure" && e.data?.judged !== e.data?.fault) judgements.overruled++;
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
  }
  for (const stat of Object.values(firstPass)) {
    if (stat.units > 0) stat.rate = stat.firstPass / stat.units;
  }
  return {
    runs: runs.length,
    firstPass,
    retriesPerGate: gates,
    judgements,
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
    `  tester (verify)   ${pct(r.firstPass["tester-verify"])}`,
    `  coder             ${pct(r.firstPass.coder)}`,
    `  reviewer (review) ${pct(r.firstPass["reviewer-review"])}`,
    "",
    "Failures per gate:",
    ...(gates.length ? gates.map(([g, v]) => `  ${g.padEnd(28)} ${v.failures} in ${v.runs} run(s)`) : ["  none"]),
    "",
    `Judged failures: ${Object.entries(r.judgements.judged).map(([fault, n]) => `${fault} ${n}`).join(", ") || "none"}; answered by a person: ${r.judgements.answered}, overruling the judge: ${r.judgements.overruled}; blind checks passed: ${r.judgements.blindPassed}, refused: ${r.judgements.blindRefused}`,
    "",
    `Cost: ${fmtCost(r.cost.totalUsd)} over ${r.cost.tasks} task(s)${r.cost.perTaskUsd === null ? "" : `, ${fmtCost(r.cost.perTaskUsd)} per task`}`,
    `Tokens: ${r.cost.tokens.input} in, ${r.cost.tokens.output} out${r.cost.stepsWithoutCost ? `; ${r.cost.stepsWithoutCost} step(s) report no cost` : ""}`,
  ].join("\n");
}
