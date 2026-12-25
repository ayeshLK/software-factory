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
import type { Run } from "../schemas/run.js";
import type { EventLog } from "../trace/log.js";
import { workedMs, type BudgetKind } from "./budgets.js";
import type { RunStore } from "./store.js";

export class ReopenError extends Error {}

const BUDGET_REASON = /^(agent call|time) budget exhausted \(/;

/**
 * Which budget stopped the run, or undefined when something else did. Two facts must agree: the run's recorded stop reason
 * and a `stopped` event in its trace with the same reason. Only the budget stop in the pipeline writes both.
 */
export function budgetStopKind(run: Run, events: readonly FactoryEvent[]): Extract<BudgetKind, "calls" | "time"> | undefined {
  if (run.state !== "failed" || !run.reason) return undefined;
  const m = BUDGET_REASON.exec(run.reason);
  if (!m) return undefined;
  if (!events.some((e) => e.type === "stopped" && e.data?.reason === run.reason)) return undefined;
  return m[1] === "time" ? "time" : "calls";
}

/**
 * Let a person continue a run that only ran out of a budget. The run moves from failed to awaiting human, as if it had
 * asked for a person, and `approve` continues it. The allowance starts afresh from now: calls and working time are
 * counted from here, the days spent failed are not work, and the totals the report shows are left as they were.
 * Nothing else changes: the plan, the branch and the approvals are untouched, and nothing is shipped.
 */
export function reopenRun(store: RunStore, runId: string, events: readonly FactoryEvent[], log: EventLog, now: Date = new Date()): Run {
  const run = store.load(runId);
  // Any finish record counts: an interrupted finish may already have removed the worktree.
  if (run.finished) throw new ReopenError(`run ${runId} is finished; it cannot be reopened`);
  if (run.state !== "failed") throw new ReopenError(`run ${runId} is ${run.state}; only a failed run can be reopened`);
  const why = run.reason ?? "no reason recorded";
  if (why.startsWith("rejected by a person")) throw new ReopenError(`run ${runId} was rejected by a person; only budget stops can be reopened`);
  if (why.includes("modified the approved plan")) throw new ReopenError(`run ${runId} was stopped because an agent changed the approved plan; only a run stopped by a budget can be reopened`);
  const kind = budgetStopKind(run, events);
  if (!kind) throw new ReopenError(`run ${runId} failed for another reason (${why}); only a run stopped by a budget can be reopened`);

  const stoppedAt = new Date(run.updatedAt);
  const gap = Math.max(0, now.getTime() - stoppedAt.getTime());
  const next: Run = {
    ...run,
    state: "awaiting_human",
    resumeTo: "building",
    reason: `reopened after the ${kind === "time" ? "time" : "call"} budget stopped it`,
    callsBaseline: run.calls,
    workedBaselineMs: workedMs(run, stoppedAt),
    waitedMs: run.waitedMs + gap,
    waitingSince: now.toISOString(),
  };
  const saved = store.save(next);
  log.append({ type: "run.reopened", ok: true, data: { budget: kind } });
  return saved;
}
