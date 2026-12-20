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
import { transition } from "./state.js";

export type BudgetKind = "calls" | "retries" | "time";

export interface BudgetBreach {
  kind: BudgetKind;
  taskId?: string;
  message: string;
}

/** A task may be retried while the retries already used are below the limit. attempts counts the first try. */
export function canRetry(task: TaskRecord, budgets: Budgets): boolean {
  return task.attempts - 1 < budgets.maxRetriesPerTask;
}

export function recordCall(run: Run): Run {
  return { ...run, calls: run.calls + 1 };
}

/** Pure check of every budget. Returns the first breach, or null. */
export function evaluateBudgets(run: Run, budgets: Budgets, now: Date): BudgetBreach | null {
  if (run.calls > budgets.maxCalls) {
    return { kind: "calls", message: `agent call budget exhausted (${run.calls} > ${budgets.maxCalls})` };
  }
  const elapsed = now.getTime() - new Date(run.createdAt).getTime();
  if (elapsed > budgets.maxElapsedMs) {
    return { kind: "time", message: `time budget exhausted (${elapsed}ms > ${budgets.maxElapsedMs}ms)` };
  }
  return null;
}

/** Retry exhaustion escalates to a human with evidence; call and time exhaustion stop the run. */
export function escalateRetries(run: Run, taskId: string, evidence: string, now: Date): Run {
  return transition(run, "awaiting_human", now, {
    reason: `retry limit reached for task ${taskId}: ${evidence}`,
    resumeTo: "building",
  });
}

export function stopOnBreach(run: Run, breach: BudgetBreach, now: Date): Run {
  return transition(run, "failed", now, { reason: breach.message });
}
