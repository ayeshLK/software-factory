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

import type { AgentRole, RoleBinding } from "../schemas/config.js";
import type { FactoryEvent } from "../schemas/events.js";
import { roleUnits, type RoleStep, type RoleUnit, type RunData } from "./report.js";

const rules = ["low-first-pass", "recurring-gate", "prompt-change", "cheaper-model"] as const;

export interface Suggestion {
  rule: (typeof rules)[number];
  step?: RoleStep;
  confidence: "normal" | "low";
  message: string;
  evidence: Record<string, number>;
  runIds: string[];
  target: {
    promptFiles?: string[];
    configSnippets?: string[];
  };
}

export type SuggestionReport =
  | { status: "insufficient"; needed: string }
  | { status: "none" }
  | { status: "some"; suggestions: Suggestion[] };

const roles: Record<RoleStep, AgentRole> = {
  planner: "planner",
  "tester-verify": "tester",
  coder: "coder",
  "reviewer-review": "reviewer",
};

/** Gates that earlier runs recorded under the reviewer's name, now the tester's. They count with the new names. */
const renamedGates = new Map([
  ["reviewer-verify-step", "tester-verify-step"],
  ["privilege-reviewer-verify", "privilege-tester-verify"],
]);

const gateSteps = new Map<string, RoleStep>([
  ["plan-exists", "planner"],
  ["plan-valid", "planner"],
  ["plan-purpose", "planner"],
  ["planner-plan-dir-only", "planner"],
  // Runs recorded before the tester was a role of its own used the reviewer's names for the same gates.
  ["reviewer-verify-step", "tester-verify"],
  ["privilege-reviewer-verify", "tester-verify"],
  ["tester-verify-step", "tester-verify"],
  ["privilege-tester-verify", "tester-verify"],
  ["acceptance-tests-valid", "tester-verify"],
  ["red", "tester-verify"],
  ["coder-step", "coder"],
  ["spec-immutable", "coder"],
  ["privilege-coder", "coder"],
  ["verification", "coder"],
  ["traceability", "coder"],
  ["review", "coder"],
  ["final-verification", "coder"],
  ["final-traceability", "coder"],
  ["review-verdict", "reviewer-review"],
]);

const stepPrompts = {
  "tester-verify": "tester.verify.md",
  coder: "coder.md",
  "reviewer-review": "reviewer.review.md",
} satisfies Record<Exclude<RoleStep, "planner">, string>;

const stepDescriptions: Record<RoleStep, string> = {
  planner: "planner",
  "tester-verify": "tester writing acceptance tests (tester-verify)",
  coder: "coder",
  "reviewer-review": "reviewer assessing the implementation (reviewer-review)",
};

function plannerPrompt(run: RunData): string {
  const kind = run.events.find((event) => event.type === "plan.attempt")?.data?.planner;
  return kind === "builtin" ? "planner.builtin.md" : "planner.openspec.md";
}

function promptPath(name: string): string {
  return `.software-factory/prompts/${name}`;
}

function formatRate(firstPass: number, units: number): string {
  return `${Math.round((firstPass / units) * 100)}% (${firstPass}/${units})`;
}

function bindingSnippet(role: AgentRole, binding: RoleBinding): string {
  return JSON.stringify({ roles: { [role]: binding } }, null, 2);
}

function lowFirstPass(step: RoleStep, units: RoleUnit[], promptFiles: string[]): Suggestion | undefined {
  if (units.length < 5) return;
  const firstPass = units.filter((unit) => unit.firstPass).length;
  const rate = firstPass / units.length;
  if (rate >= 0.5) return;

  const bindings = new Map<string, RoleUnit[]>();
  for (const unit of units) {
    const key = JSON.stringify([unit.harness, unit.model]);
    const group = bindings.get(key);
    if (group) group.push(unit);
    else bindings.set(key, [unit]);
  }
  const breakdown: string[] = [];
  const configSnippets: string[] = [];
  const role = roles[step];
  for (const group of bindings.values()) {
    const { harness, model } = group[0]!;
    const passes = group.filter((unit) => unit.firstPass).length;
    breakdown.push(`${harness ?? "unknown harness"}/${model ?? "unknown model"} ${formatRate(passes, group.length)}`);
    if (harness !== undefined && model !== undefined) {
      configSnippets.push(bindingSnippet(role, { harness, model }));
    }
  }

  const action = configSnippets.length
    ? `Try another model or harness in the ${role} role binding, or add project context to the step's prompt.`
    : "Add project context to the step's prompt.";
  return {
    rule: "low-first-pass",
    step,
    confidence: "normal",
    message: `${step} first-pass rate is ${formatRate(firstPass, units.length)}. By binding: ${breakdown.join(", ")}. ${action}`,
    evidence: { firstPass, units: units.length, rate },
    runIds: [...new Set(units.map((unit) => unit.runId))],
    target: { promptFiles, configSnippets },
  };
}

function recurringGateFailures(runs: RunData[]): Suggestion[] {
  const failuresByGate = new Map<string, { count: number; runs: Map<string, RunData> }>();
  for (const run of runs) {
    for (const event of run.events) {
      if (event.type !== "gate" || event.ok !== false || !event.gate) continue;
      const gate = renamedGates.get(event.gate) ?? event.gate;
      let failures = failuresByGate.get(gate);
      if (!failures) {
        failures = { count: 0, runs: new Map() };
        failuresByGate.set(gate, failures);
      }
      failures.count++;
      failures.runs.set(run.id, run);
    }
  }

  const suggestions: Suggestion[] = [];
  for (const [gate, failures] of failuresByGate) {
    const runIds = [...failures.runs.keys()];
    if (runIds.length < 3) continue;
    const suggestion: Suggestion = {
      rule: "recurring-gate",
      confidence: "normal",
      message: `${gate} gate had ${failures.count} failures across ${runIds.length} runs.`,
      evidence: { failures: failures.count, runs: runIds.length },
      runIds,
      target: {},
    };
    const step = gateSteps.get(gate);
    if (step) {
      const prompts = step === "planner"
        ? [...new Set([...failures.runs.values()].map(plannerPrompt))]
        : [stepPrompts[step]];
      suggestion.step = step;
      suggestion.message += ` Give the ${stepDescriptions[step]} more guidance on this gate in the step's prompt.`;
      suggestion.target.promptFiles = prompts.map(promptPath);
    }
    suggestions.push(suggestion);
  }
  return suggestions;
}

function promptChanges(step: RoleStep, units: RoleUnit[], promptFiles: string[]): Suggestion[] {
  if (units.length < 6) return [];

  const segments: RoleUnit[][] = [];
  for (const unit of [...units].sort((a, b) => a.ts.localeCompare(b.ts))) {
    const segment = segments.at(-1);
    if (segment && segment[0]!.promptHash === unit.promptHash) segment.push(unit);
    else segments.push([unit]);
  }

  const suggestions: Suggestion[] = [];
  for (let i = 1; i < segments.length; i++) {
    const before = segments[i - 1]!;
    const after = segments[i]!;
    if (before.length < 3 || after.length < 3) continue;
    if (before[0]!.promptHash === undefined || after[0]!.promptHash === undefined) continue;

    const beforePasses = before.filter((unit) => unit.firstPass).length;
    const afterPasses = after.filter((unit) => unit.firstPass).length;
    // Compare the rate difference as a fraction to include exactly 20 percentage points.
    const difference = afterPasses * before.length - beforePasses * after.length;
    const denominator = before.length * after.length;
    if (Math.abs(difference) * 5 < denominator) continue;

    const date = after[0]!.ts.slice(0, 10);
    const direction = difference > 0 ? "rose" : "dropped";
    suggestions.push({
      rule: "prompt-change",
      step,
      confidence: "normal",
      message: `${step} first-pass rate ${direction} from ${formatRate(beforePasses, before.length)} to ${formatRate(afterPasses, after.length)} after the prompt change on ${date}.`,
      evidence: {
        beforePasses,
        beforeUnits: before.length,
        afterPasses,
        afterUnits: after.length,
        changePercentagePoints: (difference * 100) / denominator,
      },
      runIds: [...new Set([...before, ...after].map((unit) => unit.runId))],
      target: { promptFiles },
    });
  }
  return suggestions;
}

function callStep(event: FactoryEvent): RoleStep | undefined {
  if (event.type === "plan.step") return "planner";
  if (event.type !== "step") return;
  switch (event.data?.phase) {
    case "verify": return "tester-verify";
    case "code": return "coder";
    case "review": return "reviewer-review";
  }
}

function cheaperModelHints(runs: RunData[], units: Record<RoleStep, RoleUnit[]>, steps: RoleStep[]): Suggestion[] {
  const costByStep: Record<RoleStep, number> = {
    planner: 0,
    "tester-verify": 0,
    coder: 0,
    "reviewer-review": 0,
  };
  const callRunIds = new Set<string>();
  let totalUsd = 0;
  let callsWithoutCost = 0;
  for (const run of runs) {
    for (const event of run.events) {
      const step = callStep(event);
      if (step === undefined) continue;
      callRunIds.add(run.id);
      if (typeof event.costUsd === "number") {
        costByStep[step] += event.costUsd;
        totalUsd += event.costUsd;
      } else {
        callsWithoutCost++;
      }
    }
  }
  if (totalUsd === 0) return [];

  const suggestions: Suggestion[] = [];
  for (const step of steps) {
    const work = units[step];
    if (work.length < 5) continue;
    const firstPass = work.filter((unit) => unit.firstPass).length;
    const rate = firstPass / work.length;
    const costUsd = costByStep[step];
    const costShare = costUsd / totalUsd;
    if (rate < 0.8 || costShare < 0.5) continue;

    const role = roles[step];
    const configSnippets = new Set<string>();
    for (const { harness, model } of work) {
      if (harness !== undefined && model !== undefined) {
        configSnippets.add(bindingSnippet(role, { harness, model }));
      }
    }
    const binding = configSnippets.size ? ` in the ${role} role binding` : "";
    const calls = callsWithoutCost === 1 ? "call" : "calls";
    suggestions.push({
      rule: "cheaper-model",
      step,
      confidence: "low",
      message: `${step} passed first time in ${formatRate(firstPass, work.length)} and accounts for ${Math.round(costShare * 100)}% of reported cost. Try a cheaper model${binding}. ${callsWithoutCost} ${calls} without cost were left out.`,
      evidence: { firstPass, units: work.length, rate, costUsd, totalUsd, costShare, callsWithoutCost },
      runIds: [...new Set([...work.map((unit) => unit.runId), ...callRunIds])],
      target: { configSnippets: [...configSnippets] },
    });
  }
  return suggestions;
}

export function suggest(runs: RunData[]): SuggestionReport {
  const units: Record<RoleStep, RoleUnit[]> = {
    planner: [],
    "tester-verify": [],
    coder: [],
    "reviewer-review": [],
  };
  const promptNames: Record<RoleStep, Set<string>> = {
    planner: new Set(),
    "tester-verify": new Set([stepPrompts["tester-verify"]]),
    coder: new Set([stepPrompts.coder]),
    "reviewer-review": new Set([stepPrompts["reviewer-review"]]),
  };
  const steps = Object.keys(units) as RoleStep[];
  for (const run of runs) {
    const work = roleUnits(run);
    for (const step of steps) {
      for (const unit of work[step]) units[step].push(unit);
    }
    if (work.planner.length) {
      promptNames.planner.add(plannerPrompt(run));
    }
  }

  if (runs.length < 3 && steps.every((step) => units[step].length < 5)) {
    return {
      status: "insufficient",
      needed: "not enough run history yet: suggestions need at least 3 runs or 5 units of work for one role",
    };
  }

  const suggestions = recurringGateFailures(runs);
  for (const step of steps) {
    const promptFiles = [...promptNames[step]].map(promptPath);
    const suggestion = lowFirstPass(step, units[step], promptFiles);
    if (suggestion) suggestions.push(suggestion);
    suggestions.push(...promptChanges(step, units[step], promptFiles));
  }
  suggestions.push(...cheaperModelHints(runs, units, steps));
  return suggestions.length ? { status: "some", suggestions } : { status: "none" };
}

export function renderSuggestions(report: SuggestionReport): string {
  if (report.status === "insufficient") return report.needed;
  if (report.status === "none") return "no suggestions";

  const suggestions = [...report.suggestions].sort(
    (a, b) => rules.indexOf(a.rule) - rules.indexOf(b.rule) || (a.step ?? "").localeCompare(b.step ?? ""),
  );
  return suggestions.map(({ confidence, message, runIds, target }) => [
    `${confidence === "low" ? "[low confidence] " : ""}${message}`,
    ...(target.promptFiles ?? []).map((file) => `  Prompt: ${file}`),
    ...(target.configSnippets ?? []).map((snippet) =>
      `  Observed binding in .software-factory/config.json format (edit harness or model to try a different binding):\n${snippet}`),
    `  Runs: ${runIds.join(", ")}`,
  ].join("\n")).join("\n\n");
}
