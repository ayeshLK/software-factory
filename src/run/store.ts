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

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { RunSchema, type Run, type RunState, type Workspace } from "../schemas/run.js";
import { isTerminal, newRun, transition, type TransitionOptions } from "./state.js";

export class RunNotFoundError extends Error {}
export class TerminalRunError extends Error {}

/** Persists each run as <root>/<id>/run.json, rewritten atomically after every change. */
export class RunStore {
  constructor(
    readonly root: string,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  dir(id: string): string {
    return join(this.root, id);
  }

  create(id: string, tasks: { id: string; dependsOn: string[] }[]): Run {
    const run = newRun(id, tasks, this.clock());
    mkdirSync(this.root, { recursive: true });
    // Reserve the id before publishing run.json. A concurrent start may already own it.
    mkdirSync(this.dir(id));
    this.save(run);
    return run;
  }

  load(id: string): Run {
    const file = join(this.dir(id), "run.json");
    if (!existsSync(file)) throw new RunNotFoundError(`no run ${id} in ${this.root}`);
    return RunSchema.parse(JSON.parse(readFileSync(file, "utf8")));
  }

  save(run: Run): Run {
    const next = { ...run, updatedAt: this.clock().toISOString() };
    const file = join(this.dir(run.id), "run.json");
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify(next, null, 2) + "\n");
    renameSync(tmp, file);
    return next;
  }

  /** Run ids in this store, oldest first. */
  list(): string[] {
    if (!existsSync(this.root)) return [];
    return readdirSync(this.root).filter((n) => existsSync(join(this.dir(n), "run.json"))).sort();
  }

  /** The plan names its tasks only after planning, so they are added then. */
  setTasks(id: string, tasks: { id: string; description?: string; dependsOn: string[] }[]): Run {
    const run = this.load(id);
    return this.save({ ...run, tasks: tasks.map((t) => ({ id: t.id, description: t.description, dependsOn: t.dependsOn, status: "pending" as const, attempts: 0 })) });
  }

  /** Fields a driver records as the run progresses (idea, planner, change). */
  patch(id: string, fields: Partial<Pick<Run, "idea" | "plannerKind" | "planningMode" | "planningUi" | "change">>): Run {
    return this.save({ ...this.load(id), ...fields });
  }

  setWorkspace(id: string, workspace: Workspace): Run {
    return this.save({ ...this.load(id), workspace });
  }

  /** Change state and persist it, along with any `fields` that belong to the change, in one write. */
  move(id: string, to: RunState, options?: TransitionOptions, fields?: Partial<Pick<Run, "title" | "tasks" | "pinnedCommands" | "pinnedSetup" | "pinnedRedCheck" | "approval">>): Run {
    return this.save(transition({ ...this.load(id), ...fields }, to, this.clock(), options));
  }

  /**
   * Resume a run from persisted state. Completed tasks stay completed; a task interrupted mid-attempt
   * goes back to pending. Terminal runs cannot be resumed.
   */
  resume(id: string): Run {
    const run = this.load(id);
    if (isTerminal(run.state)) throw new TerminalRunError(`run ${id} is ${run.state} and cannot be resumed`);
    const tasks = run.tasks.map((t) => (t.status === "in_progress" ? { ...t, status: "pending" as const } : t));
    return this.save({ ...run, tasks });
  }

  /** A human has resolved awaiting_human: continue where the run said it would continue. */
  resolveHuman(id: string): Run {
    const run = this.load(id);
    if (run.state !== "awaiting_human" || !run.resumeTo) throw new Error(`run ${id} is not awaiting a human`);
    return this.move(id, run.resumeTo);
  }
}
