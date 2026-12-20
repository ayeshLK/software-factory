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

import type { Run, TaskRecord } from "../schemas/run.js";

function update(run: Run, id: string, patch: Partial<TaskRecord>): Run {
  if (!run.tasks.some((t) => t.id === id)) throw new Error(`unknown task ${id}`);
  return { ...run, tasks: run.tasks.map((t) => (t.id === id ? { ...t, ...patch } : t)) };
}

function task(run: Run, id: string): TaskRecord {
  const t = run.tasks.find((x) => x.id === id);
  if (!t) throw new Error(`unknown task ${id}`);
  return t;
}

/** Pending tasks whose dependencies are all done. Independent tasks appear together. */
export function eligibleTasks(run: Run): TaskRecord[] {
  const done = new Set(run.tasks.filter((t) => t.status === "done").map((t) => t.id));
  return run.tasks.filter((t) => t.status === "pending" && t.dependsOn.every((d) => done.has(d)));
}

/** Tasks that can never run because a dependency was abandoned. */
export function blockedTasks(run: Run): TaskRecord[] {
  const dead = new Set(run.tasks.filter((t) => t.status === "abandoned").map((t) => t.id));
  let changed = true;
  const blocked = new Set<string>();
  while (changed) {
    changed = false;
    for (const t of run.tasks) {
      if (t.status === "pending" && !blocked.has(t.id) && t.dependsOn.some((d) => dead.has(d) || blocked.has(d))) {
        blocked.add(t.id);
        changed = true;
      }
    }
  }
  return run.tasks.filter((t) => blocked.has(t.id));
}

export function startAttempt(run: Run, id: string): Run {
  const t = task(run, id);
  if (t.status === "done" || t.status === "abandoned") throw new Error(`task ${id} is ${t.status}`);
  return update(run, id, { status: "in_progress", attempts: t.attempts + 1 });
}

export function completeTask(run: Run, id: string): Run {
  return update(run, id, { status: "done" });
}

export function abandonTask(run: Run, id: string): Run {
  return update(run, id, { status: "abandoned" });
}

export function allDone(run: Run): boolean {
  return run.tasks.every((t) => t.status === "done");
}
