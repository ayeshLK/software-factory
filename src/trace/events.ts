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

import { existsSync, readFileSync } from "node:fs";
import { EventSchema, type FactoryEvent } from "../schemas/events.js";
import type { Run } from "../schemas/run.js";

export function readEvents(file: string): FactoryEvent[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => EventSchema.parse(JSON.parse(line)));
}

/** Whether a done run has an OpenSpec plan and a pull request, and `archive-plan` has not archived the plan. */
export function planNotArchived(run: Run, events: readonly FactoryEvent[]): boolean {
  return run.state === "done" && Boolean(run.pullRequestUrl) && run.plannerKind === "openspec" && !events.some((e) => e.type === "archive.pr");
}

export function summarizeRun(run: Run) {
  return {
    id: run.id,
    state: run.state,
    reason: run.reason,
    title: run.title,
    request: run.idea ?? "",
    tasksDone: run.tasks.filter((task) => task.status === "done").length,
    tasksTotal: run.tasks.length,
    calls: run.calls,
    pullRequestUrl: run.pullRequestUrl,
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
    finishedAt: run.finished?.completedAt,
    waiting: run.state === "awaiting_human",
  };
}
