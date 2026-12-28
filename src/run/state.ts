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

import { RunSchema, TERMINAL_STATES, type Run, type RunState, type TaskRecord } from "../schemas/run.js";

const ALLOWED: Record<RunState, readonly RunState[]> = {
  planning: ["awaiting_plan_approval", "awaiting_human", "failed"],
  awaiting_plan_approval: ["planning", "building", "failed"],
  building: ["awaiting_human", "shipping", "failed"],
  awaiting_human: ["planning", "building", "shipping", "failed"],
  shipping: ["done", "awaiting_human", "failed"],
  done: [],
  failed: [],
};

export function isTerminal(state: RunState): boolean {
  return TERMINAL_STATES.includes(state);
}

/** States where nothing runs until a person acts. The elapsed-time budget does not count them. */
export const WAITING_STATES: readonly RunState[] = ["awaiting_human", "awaiting_plan_approval"];

export class InvalidTransitionError extends Error {}

export interface TransitionOptions {
  reason?: string;
  /** Required when moving to awaiting_human: where the run goes once a human resolves it. */
  resumeTo?: RunState;
}

export function newRun(id: string, tasks: Pick<TaskRecord, "id" | "dependsOn">[], now: Date): Run {
  const ts = now.toISOString();
  return RunSchema.parse({
    version: 1,
    id,
    createdAt: ts,
    updatedAt: ts,
    state: "planning",
    tasks: tasks.map((t) => ({ id: t.id, dependsOn: t.dependsOn, status: "pending", attempts: 0 })),
    calls: 0,
  });
}

/** Pure transition. Returns a new run; throws if the move is not allowed. */
export function transition(run: Run, to: RunState, now: Date, options: TransitionOptions = {}): Run {
  if (!ALLOWED[run.state].includes(to)) {
    throw new InvalidTransitionError(`cannot move run ${run.id} from ${run.state} to ${to}`);
  }
  if (to === "awaiting_human" && !options.resumeTo) {
    throw new InvalidTransitionError("awaiting_human needs resumeTo");
  }
  const next: Run = { ...run, state: to, updatedAt: now.toISOString() };
  // Time spent waiting for a person is not working time. A run that began waiting before this was recorded has no start
  // time, so its last update stands in; that can only under-count the wait.
  const wasWaiting = WAITING_STATES.includes(run.state);
  const willWait = WAITING_STATES.includes(to);
  if (wasWaiting && !willWait) {
    next.waitedMs = run.waitedMs + Math.max(0, now.getTime() - new Date(run.waitingSince ?? run.updatedAt).getTime());
    next.waitingSince = undefined;
  } else if (!wasWaiting && willWait) {
    next.waitingSince = now.toISOString();
  }
  // It belongs to one stop.
  next.coderReport = undefined;
  if (to === "awaiting_human") {
    next.reason = options.reason;
    next.resumeTo = options.resumeTo;
  } else {
    next.reason = to === "failed" ? options.reason : undefined;
    next.resumeTo = undefined;
  }
  return next;
}
