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

import { coveredScenarios } from "../planning/coverage.js";
import type { Plan, PlanTask } from "../schemas/plan.js";

// The role instructions and rules live in src/prompts (core layer) and assets/prompts. These build the run input.

/** The files a task creates or changes and the names they export, so tests and code agree on them. */
function interfaceSection(task: PlanTask): string {
  if (task.interface.length === 0) return "";
  return `\nINTERFACE (use exactly these paths and names):\n${task.interface.map((entry) => `  ${entry.path} exports ${entry.exports.join(", ")}`).join("\n")}`;
}

export function planContext(plan: Plan, task?: PlanTask): string {
  const reqs = plan.requirements
    .map((r) => `### ${r.name}\n${r.text}\n${r.scenarios.map((s) => `- scenario id \`${s.id}\`: ${s.name}\n    WHEN ${s.when}\n    THEN ${s.then}`).join("\n")}`)
    .join("\n\n");
  const removed = plan.removed.length
    ? `\n\nREQUIREMENTS THIS PLAN REMOVES (existing behavior and tests for these no longer hold)\n${plan.removed.map((r) => `- ${r.name}${r.reason ? `: ${r.reason}` : ""}`).join("\n")}`
    : "";
  return `PLAN: ${plan.name}\n${plan.purpose}\n\nREQUIREMENTS AND SCENARIOS\n${reqs}${removed}${task ? `\n\nTASK ${task.id}: ${task.description}${interfaceSection(task)}` : ""}`;
}

const section = (title: string, body: string | undefined) => (body ? `\n\n${title}:\n${body}` : "");

export function verifyPrompt(plan: Plan, task: PlanTask, feedback?: string): string {
  const covered = coveredScenarios(plan, task);
  const coverage = covered.length
    ? `Each scenario needs a test that claims it with \`scenario: <id>\`.\n${covered.map((id) => `- ${id}`).join("\n")}`
    : undefined;
  return `PHASE: VERIFY\n${planContext(plan, task)}\n\nWrite the acceptance tests for this task's scenarios.${section("SCENARIOS THIS TASK MUST PROVE", coverage)}${section("YOUR PREVIOUS TESTS WERE REJECTED", feedback)}`;
}

export function supersedePrompt(plan: Plan, task: PlanTask, paths: readonly string[]): string {
  return `PHASE: SUPERSEDE\n${planContext(plan, task)}\n\nThe implementation for this task now exists. The coder says these existing tests check behavior this plan removes or changes: ${paths.join(", ")}.\nFor each one decide: if the plan removes or changes the behavior it checks, update the test to the new behavior or delete it, and remove the claims of the scenarios the plan removes or replaces, keeping every other scenario claim the file already has. If it still describes behavior the plan keeps, leave it exactly as it is. Change nothing else.`;
}

export function codePrompt(plan: Plan, task: PlanTask, acceptanceFiles: readonly string[], commands: readonly { name: string; command: string }[], feedback?: string): string {
  const tests = acceptanceFiles.length > 0
    ? `PROTECTED ACCEPTANCE TESTS (do not modify): ${acceptanceFiles.join(", ")}`
    : "ACCEPTANCE TESTS: another agent writes them from the plan at the same time, and you cannot see them. Follow the INTERFACE exactly, so they find the paths and names they expect.";
  return `PHASE: CODE\n${planContext(plan, task)}\n\n${tests}\nVERIFICATION COMMANDS: ${commands.map((c) => `${c.name}: ${c.command}`).join("; ")}${section("FEEDBACK FROM THE LAST ATTEMPT", feedback)}`;
}

export function reviewPrompt(plan: Plan, task: PlanTask, diff: string): string {
  return `PHASE: REVIEW\n${planContext(plan, task)}\n\nDIFF:\n${diff}`;
}
