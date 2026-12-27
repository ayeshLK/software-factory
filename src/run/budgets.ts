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

import type { Budgets } from "../schemas/config.js";
import type { Run, TaskRecord } from "../schemas/run.js";
import { transition, WAITING_STATES } from "./state.js";

export type BudgetKind = "calls" | "retries" | "time";

export interface BudgetBreach {
  kind: BudgetKind;
  taskId?: string;
  message: string;
}

/** Time the run has been working: since it began, without the time spent waiting for a person (including a wait still going on). */
export function workedMs(run: Run, now: Date): number {
  const waitingNow = WAITING_STATES.includes(run.state) ? now.getTime() - new Date(run.waitingSince ?? run.updatedAt).getTime() : 0;
  return Math.max(0, now.getTime() - new Date(run.createdAt).getTime() - run.waitedMs - Math.max(0, waitingNow));
}

/** A task may be retried while the retries already used are below the limit. attempts counts the first try. */
export function canRetry(task: Pick<TaskRecord, "attempts">, budgets: Budgets): boolean {
  return task.attempts - 1 < budgets.maxRetriesPerTask;
}

/** Working time counted against the time budget: all of it, less what was already used when the run was last reopened. */
export function budgetWorkedMs(run: Run, now: Date): number {
  return Math.max(0, workedMs(run, now) - run.workedBaselineMs);
}

export function recordCall(run: Run): Run {
  return { ...run, calls: run.calls + 1 };
}

/** Pure check of every budget. Returns the first breach, or null. */
export function evaluateBudgets(run: Run, budgets: Budgets, now: Date): BudgetBreach | null {
  const calls = run.calls - run.callsBaseline;
  if (calls > budgets.maxCalls) {
    return { kind: "calls", message: `agent call budget exhausted (${calls} > ${budgets.maxCalls})` };
  }
  const worked = budgetWorkedMs(run, now);
  if (worked > budgets.maxElapsedMs) return timeBreach(worked, budgets);
  return null;
}

/**
 * Read just before an agent step: the time it may take, which is the step limit or what is left of the run's time
 * when that is less. When no time is left, the breach instead, and the step must not be started.
 */
export function stepAllowance(run: Run, budgets: Budgets, now: Date): { timeoutMs: number } | { breach: BudgetBreach } {
  const worked = budgetWorkedMs(run, now);
  const left = budgets.maxElapsedMs - worked;
  if (left <= 0) return { breach: timeBreach(worked, budgets) };
  return { timeoutMs: Math.min(budgets.maxStepMs, left) };
}

/**
 * The time breach after an agent step, or null. The run's time is spent when nothing is left of the budget, whatever the
 * step reported, or when the step timed out and the run's time ran out no later than the step limit did.
 */
export function stepTimeBreach(run: Run, budgets: Budgets, timeoutMs: number, timedOut: boolean, now: Date): BudgetBreach | null {
  const worked = budgetWorkedMs(run, now);
  const cutShort = timedOut && (timeoutMs < budgets.maxStepMs || worked >= budgets.maxElapsedMs);
  if (!cutShort && worked < budgets.maxElapsedMs) return null;
  return timeBreach(worked, budgets);
}

function timeBreach(worked: number, budgets: Budgets): BudgetBreach {
  // The reason reports the time as measured. It can be level with the budget, or just under it when the timer of a
  // step cut short at the run's remaining time fires a little early by the clock.
  const measured = worked > budgets.maxElapsedMs
    ? `${worked}ms of working time > ${budgets.maxElapsedMs}ms`
    : `${worked}ms of working time, budget ${budgets.maxElapsedMs}ms`;
  return { kind: "time", message: `time budget exhausted (${measured})` };
}

/** Retry exhaustion escalates to a human with evidence; call and time exhaustion stop the run. */
export function escalateRetries(run: Run, taskId: string, evidence: string, now: Date): Run {
  return transition(run, "awaiting_human", now, {
    reason: `retry limit reached for task ${taskId}: ${evidence}`,
    resumeTo: "building",
  });
}

export function stopOnBreach(run: Run, breach: BudgetBreach, now: Date): Run {
  if (run.followUp?.active) {
    return transition(run, "awaiting_human", now, { reason: breach.message, resumeTo: run.state });
  }
  return transition(run, "failed", now, { reason: breach.message });
}
