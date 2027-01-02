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

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { coveredScenarios } from "../planning/coverage.js";
import { changeDir } from "../planning/planner.js";
import { markTaskDone } from "../planning/tasks.js";
import { changedBetween, snapshot } from "../roles/privilege.js";
import { escalateRetries } from "../run/budgets.js";
import { completeTask, startAttempt } from "../run/tasks.js";
import type { Plan, PlanTask } from "../schemas/plan.js";
import { runCommands, timedOutText } from "../verify/commands.js";
import { failureFeedback } from "../verify/evaluate.js";
import { commitTask, revertPaths } from "../workspace/git.js";
import { runWorkItem, type TaskOutcome, type WorkItemInput } from "./loop.js";
import { codePrompt, reviewPrompt, supersedePrompt, verifyPrompt, testRequestPrompt, fixTestsPrompt, judgePrompt } from "./prompts.js";

export type { RoleAgent, TaskOutcome } from "./loop.js";

export interface TaskInput extends WorkItemInput {
  plan: Plan;
  task: PlanTask;
}

/** Run a plan task with tests first, scenario claims, and a commit that ticks the approved task. */
export async function runTask(input: TaskInput): Promise<TaskOutcome> {
  const { store, runId, workspace: ws, plan, task, log } = input;
  input.signal?.throwIfAborted();
  const run = store.load(runId);
  const pinned = run.pinnedCommands;
  if (!pinned || pinned.length === 0) throw new Error(`run ${runId} has no pinned verification commands; approve the plan first`);
  const tasksFile = join(changeDir(ws.path, run.approval!.change), "tasks.md");
  const commit = async () => {
    markTaskDone(tasksFile, task.id);
    const sha = await commitTask(ws, task);
    store.save(completeTask(store.load(runId), task.id));
    return sha;
  };

  if (!task.verifyOnly) {
    return runWorkItem(input, {
      id: task.id,
      plan,
      testsFirst: true,
      claimsRequired: true,
      covered: coveredScenarios(plan, task),
      interface: task.interface,
      specText: specText(plan, task, coveredScenarios(plan, task)),
      testRefs: [...coveredScenarios(plan, task), ...task.testerNotes],
      prompts: {
        judge: (diff, failure, settled) => judgePrompt(plan, task, diff, failure, settled),
        fixTests: (note, files, by) => fixTestsPrompt(verifyPrompt(plan, task), note, files, by),
        addTests: (requests, files, feedback) => testRequestPrompt(verifyPrompt(plan, task, feedback), requests, files),
        verify: (feedback) => verifyPrompt(plan, task, feedback),
        code: (files, feedback, settled) => codePrompt(plan, task, files, pinned, feedback, settled),
        review: (diff, settled) => reviewPrompt(plan, task, diff, settled),
        supersede: (paths) => supersedePrompt(plan, task, paths),
      },
      onSuccess: async ({ attempts, concerns }) => {
        const sha = await commit();
        log.append({ type: "task.done", ok: true, taskId: task.id, attempt: attempts, data: { commit: sha, concerns: concerns.join(" | ").slice(0, 500) } });
        return sha;
      },
    });
  }

  // Verify-only tasks run the pinned commands and escalate any failure directly to a person.
  const { signal, clock = () => new Date() } = input;
  store.save(startAttempt(run, task.id));
  log.append({ type: "attempt", taskId: task.id, attempt: 1 });
  const before = await snapshot(ws.path);
  let touched: string[] = [];
  const results = await runCommands(ws.path, pinned, { timeoutMs: input.budgets.maxCommandMs, signal }).finally(async () => {
    touched = changedBetween(before, await snapshot(ws.path));
    if (touched.length > 0) await revertPaths(ws, touched);
  });
  signal?.throwIfAborted();
  const failing = results.filter((r) => !r.ok).length;
  const problem = failing > 0 ? failureFeedback(results) : touched.length > 0
    ? `a verify-only task may not change files, and the commands changed: ${touched.join(", ")} (reverted)` : "";
  const evidenceRef = problem ? writeVerificationEvidence(input, problem) : undefined;
  const gate = log.append({ type: "gate", gate: "verification", ok: !problem, taskId: task.id, attempt: 1, evidenceRef, data: { failing, verifyOnly: true } });
  if (problem) {
    const timedOut = results.filter((r) => r.timedOut);
    // Commands that ran out of time are named first, so that the cut to the reason never removes them.
    const reason = `verification: ${timedOut.length > 0
      ? [...timedOut.map(timedOutText), failureFeedback(results.filter((r) => !r.timedOut)).slice(0, 300)].filter(Boolean).join("; ")
      : problem.slice(0, 300)}`;
    const stopped = store.save(escalateRetries(store.load(runId), task.id, reason, clock()));
    log.append({ type: "escalated", ok: false, taskId: task.id, parent: gate.seq, data: { reason: reason.slice(0, 300) } });
    return { status: "escalated", reason: stopped.reason ?? reason, attempts: 1 };
  }

  const sha = await commit();
  log.append({ type: "task.done", ok: true, taskId: task.id, attempt: 1, data: { commit: sha, verifyOnly: true } });
  return { status: "done", commit: sha, attempts: 1 };
}

function writeVerificationEvidence(input: TaskInput, problem: string): string | undefined {
  if (!input.evidenceDir) return undefined;
  const file = `${input.task.id}-1-verification.txt`;
  mkdirSync(input.evidenceDir, { recursive: true });
  writeFileSync(join(input.evidenceDir, file), problem);
  return `evidence/${file}`;
}

/** The words behind each scenario and tester direction of a task, for checking a quote against. */
function specText(plan: Plan, task: PlanTask, covered: readonly string[]): Map<string, string> {
  const scenarios = plan.requirements.flatMap((r) => r.scenarios.filter((s) => covered.includes(s.id))
    .map((s): [string, string] => [s.id, `${r.text}\n${s.name}\nWHEN ${s.when}\nTHEN ${s.then}`]));
  return new Map([...scenarios, ...task.testerNotes.map((note): [string, string] => [note, note])]);
}
