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

/** Whose input is being built: an agent reads its own role's directions, and the reviewer reads both. */
export type Audience = "coder" | "tester" | "reviewer";

function directions(task: PlanTask, audience: Audience): string {
  const list = (title: string, notes: readonly string[]) => (notes.length ? `\n${title}:\n${notes.map((note) => `- ${note}`).join("\n")}` : "");
  if (audience !== "reviewer") return list("DIRECTIONS FOR YOU", audience === "coder" ? task.coderNotes : task.testerNotes);
  return `${list("DIRECTIONS FOR THE CODER", task.coderNotes)}${list("DIRECTIONS FOR THE TESTER (its tests must meet each)", task.testerNotes)}`;
}

/** The plan's design, given to reviews so that they hold to the decisions a person approved. */
export function designSection(plan: Plan): string {
  return plan.design ? `\n\nDESIGN (the plan's design.md):\n${plan.design.trim()}` : "";
}

/** What a person decided about lines of the design that a task's review contradicted. */
export function settledSection(conflicts: readonly { line: string; request: string; ending?: string }[]): string {
  const notes = conflicts.flatMap(({ line, request, ending }) => {
    if (ending === "kept") return [`- A person decided that this design line holds: "${line}"`];
    if (ending === "taken") return [`- A person accepted a departure from the design line "${line}". The accepted change is to be made, and is no reason to reject:\n${request}`];
    return [];
  });
  return section("DECISIONS A PERSON MADE ABOUT design.md", [...new Set(notes)].join("\n"));
}

export function planContext(plan: Plan, task?: PlanTask, audience: Audience = "reviewer"): string {
  const reqs = plan.requirements
    .map((r) => `### ${r.name}\n${r.text}\n${r.scenarios.map((s) => `- scenario id \`${s.id}\`: ${s.name}\n    WHEN ${s.when}\n    THEN ${s.then}`).join("\n")}`)
    .join("\n\n");
  const removed = plan.removed.length
    ? `\n\nREQUIREMENTS THIS PLAN REMOVES (existing behavior and tests for these no longer hold)\n${plan.removed.map((r) => `- ${r.name}${r.reason ? `: ${r.reason}` : ""}`).join("\n")}`
    : "";
  return `PLAN: ${plan.name}\n${plan.purpose}\n\nREQUIREMENTS AND SCENARIOS\n${reqs}${removed}${task ? `\n\nTASK ${task.id}: ${task.description}${directions(task, audience)}${interfaceSection(task)}` : ""}`;
}

const section = (title: string, body: string | undefined) => (body ? `\n\n${title}:\n${body}` : "");

export function verifyPrompt(plan: Plan, task: PlanTask, feedback?: string): string {
  const covered = coveredScenarios(plan, task);
  const coverage = covered.length
    ? `Each scenario needs a test that claims it with \`scenario: <id>\`.\n${covered.map((id) => `- ${id}`).join("\n")}`
    : undefined;
  return `PHASE: VERIFY\n${planContext(plan, task, "tester")}\n\nWrite the acceptance tests for this task's scenarios.${section("SCENARIOS THIS TASK MUST PROVE", coverage)}${section("YOUR PREVIOUS TESTS WERE REJECTED", feedback)}`;
}

/** The tester's input when the reviewer asked for tests. It holds the plan and the requests, never the diff. */
export function testRequestPrompt(base: string, requests: readonly { for: string; assert: string }[], testFiles: readonly string[]): string {
  const asked = requests.map((r) => `- for ${r.for}: ${r.assert}`).join("\n");
  return `${base}\n\nYOUR ACCEPTED TESTS ARE IN THIS COPY: ${testFiles.join(", ") || "none"}\nA review found tests missing or weak. Add or strengthen the tests below, and keep every scenario claim and assertion the tests already have:\n${asked}`;
}

export function judgePrompt(plan: Plan, task: PlanTask | undefined, diff: string, failure: string, settled = ""): string {
  return `PHASE: JUDGE\n${planContext(plan, task)}${designSection(plan)}${settled}\n\nDIFF:\n${diff}\n\nFAILING CHECKS:\n${failure}`;
}

/** The tester's input when a person said its tests are at fault. The output comes from its own copy, never from the run's worktree. */
export function fixTestsPrompt(base: string, note: string, testFiles: readonly string[], by: "person" | "judge" = "person"): string {
  const said = note ? `\n${by === "person" ? "What the person said" : "What is at fault"}:\n${note}` : "";
  const who = by === "person" ? "A person has looked at a failing run and says these tests are at fault." : "A judgement of a failing run says these tests are at fault.";
  return `${base}\n\nYOUR ACCEPTED TESTS ARE IN THIS COPY: ${testFiles.join(", ") || "none"}\n${who} Correct what is wrong. Change or remove an assertion only when it is wrong by the plan, and keep every scenario claim.${said}\n\nRun the checks in your copy to see what they say of your tests. The implementation does not exist there.`;
}

/** The blind check's input: the words of the plan and two versions of the tests, with nothing saying which came first. */
export function comparePrompt(spec: string, a: string, b: string): string {
  return `PHASE: COMPARE\nWHAT THE PLAN SAYS:\n${spec}\n\nVERSION A:\n${a}\n\nVERSION B:\n${b}`;
}

/** The usual review input, with the line the coder says the comments it answered contradict. */
export function reconsiderPrompt(review: string, line: string, comments: string): string {
  return `PHASE: RECONSIDER${section("QUOTED LINE OF design.md", line)}${section("THE COMMENTS THE CODER ANSWERED", comments)}\n\n${review.replace(/^PHASE: REVIEW\n/, "")}`;
}

export function supersedePrompt(plan: Plan, task: PlanTask, paths: readonly string[]): string {
  return `PHASE: SUPERSEDE\n${planContext(plan, task, "tester")}\n\nThe implementation for this task now exists. The coder says these existing tests check behavior this plan removes or changes: ${paths.join(", ")}.\nFor each one decide: if the plan removes or changes the behavior it checks, update the test to the new behavior or delete it, and remove the claims of the scenarios the plan removes or replaces, keeping every other scenario claim the file already has. If it still describes behavior the plan keeps, leave it exactly as it is. Change nothing else.`;
}

export function codePrompt(plan: Plan, task: PlanTask, acceptanceFiles: readonly string[], commands: readonly { name: string; command: string }[], feedback?: string, settled = ""): string {
  const tests = acceptanceFiles.length > 0
    ? `PROTECTED ACCEPTANCE TESTS (do not modify): ${acceptanceFiles.join(", ")}`
    : "ACCEPTANCE TESTS: another agent writes them from the plan at the same time, and you cannot see them. Follow the INTERFACE exactly, so they find the paths and names they expect.";
  // A review comment may quote the tester's directions, which the coder is not given.
  const withoutDirections = (text: string) => task.testerNotes.reduce((out, note) => out.split(note).join("(a direction for the tester)"), text);
  const own = feedback === undefined ? undefined : withoutDirections(feedback);
  return `PHASE: CODE\n${planContext(plan, task, "coder")}\n\n${tests}\nVERIFICATION COMMANDS: ${commands.map((c) => `${c.name}: ${c.command}`).join("; ")}${withoutDirections(settled)}${section("FEEDBACK FROM THE LAST ATTEMPT", own)}`;
}

export function reviewPrompt(plan: Plan, task: PlanTask, diff: string, settled = ""): string {
  const covered = coveredScenarios(plan, task);
  return `PHASE: REVIEW\n${planContext(plan, task)}${section("SCENARIOS THIS TASK COVERS", covered.map((id) => `- ${id}`).join("\n"))}${designSection(plan)}${settled}\n\nDIFF:\n${diff}`;
}
