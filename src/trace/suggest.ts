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
import { roleUnits, type RoleStep, type RoleUnit, type RunData } from "./report.js";

const rules = ["low-first-pass", "recurring-gate", "prompt-change", "cheaper-model"] as const;

export interface Suggestion {
  rule: (typeof rules)[number];
  step: RoleStep;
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
  "reviewer-verify": "reviewer",
  coder: "coder",
  "reviewer-review": "reviewer",
};

function formatRate(firstPass: number, units: number): string {
  return `${Math.round((firstPass / units) * 100)}% (${firstPass}/${units})`;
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
      const binding: RoleBinding = { harness, model };
      configSnippets.push(JSON.stringify({ roles: { [role]: binding } }, null, 2));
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

export function suggest(runs: RunData[]): SuggestionReport {
  const units: Record<RoleStep, RoleUnit[]> = {
    planner: [],
    "reviewer-verify": [],
    coder: [],
    "reviewer-review": [],
  };
  const promptNames: Record<RoleStep, Set<string>> = {
    planner: new Set(),
    "reviewer-verify": new Set(["reviewer.verify.md"]),
    coder: new Set(["coder.md"]),
    "reviewer-review": new Set(["reviewer.review.md"]),
  };
  const steps = Object.keys(units) as RoleStep[];
  for (const run of runs) {
    const work = roleUnits(run);
    for (const step of steps) {
      for (const unit of work[step]) units[step].push(unit);
    }
    if (work.planner.length) {
      const kind = run.events.find((event) => event.type === "plan.attempt")?.data?.planner;
      promptNames.planner.add(kind === "builtin" ? "planner.builtin.md" : "planner.openspec.md");
    }
  }

  if (runs.length < 3 && steps.every((step) => units[step].length < 5)) {
    return {
      status: "insufficient",
      needed: "not enough run history yet: suggestions need at least 3 runs or 5 units of work for one role",
    };
  }

  const suggestions: Suggestion[] = [];
  for (const step of steps) {
    const promptFiles = [...promptNames[step]].map((name) => `.software-factory/prompts/${name}`);
    const suggestion = lowFirstPass(step, units[step], promptFiles);
    if (suggestion) suggestions.push(suggestion);
  }
  return suggestions.length ? { status: "some", suggestions } : { status: "none" };
}

export function renderSuggestions(report: SuggestionReport): string {
  if (report.status === "insufficient") return report.needed;
  if (report.status === "none") return "no suggestions";

  const suggestions = [...report.suggestions].sort(
    (a, b) => rules.indexOf(a.rule) - rules.indexOf(b.rule) || a.step.localeCompare(b.step),
  );
  return suggestions.map(({ confidence, message, runIds, target }) => [
    `${confidence === "low" ? "[low confidence] " : ""}${message}`,
    ...(target.promptFiles ?? []).map((file) => `  Prompt: ${file}`),
    ...(target.configSnippets ?? []).map((snippet) =>
      `  Observed binding in .software-factory/config.json format (edit harness or model to try a different binding):\n${snippet}`),
    `  Runs: ${runIds.join(", ")}`,
  ].join("\n")).join("\n\n");
}
