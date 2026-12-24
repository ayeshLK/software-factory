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

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { main } from "../src/cli.js";
import type { StepRequest } from "../src/harness/types.js";
import { changeDir } from "../src/planning/planner.js";
import { TaskRecordSchema } from "../src/schemas/run.js";
import { RunStore } from "../src/run/store.js";
import { runFiles } from "../src/trace/paths.js";
import { approvePlan } from "../src/verify/approval.js";
import { factoryDir } from "../src/workspace/git.js";
import { world } from "./support/e2e.js";
import { put } from "./support/git.js";
import { planFixture, type Fixture } from "./support/workspace.js";

/** The plan the planner writes for the first scenario: the task line names the description exactly. */
const PLAN_TASKS = `# Tasks

## 1. Implementation

- [ ] 1.1 Implement slugify (covers: slugify-text)
- [ ] 1.2 Implement truncate_words (depends: none) (covers: truncate-by-words)
- [ ] 1.3 Add a README usage section (depends: 1.1, 1.2)
`;

type Task = { id: string; dependsOn: string[]; status: string; attempts: number; description?: string };

/** The tasks as they are in the run's run.json on disk. */
const onDisk = (store: RunStore, id: string): Task[] => JSON.parse(readFileSync(runFiles(store, id).run, "utf8")).tasks;
const descriptionOf = (tasks: Task[], id: string) => tasks.find((t) => t.id === id)?.description;
const shape = (tasks: Task[]) => tasks.map(({ id, dependsOn, status, attempts }) => ({ id, dependsOn, status, attempts }));

/** A person rewords the description of task 1.1 in the plan's tasks.md, keeping its markers. */
function rewordFirstTask(f: Fixture, text: string): void {
  const file = join(changeDir(f.ws.path, f.change), "tasks.md");
  writeFileSync(file, readFileSync(file, "utf8").replace(/^- \[ \] 1\.1 .*$/m, `- [ ] 1.1 ${text} (covers: slugify-text)`));
}

describe("work item descriptions kept with the run", () => {
  // scenario: work-item-descriptions-kept-with-the-run/descriptions-stored-after-planning
  it("stores each task's description, without its trailing plan markers, when planning succeeds", async () => {
    const w = await world();
    const base = w.env().adapters!;
    // The stub planner writes the fixture's plan; this planner writes the plan the scenario names, then lets the stub do the rest.
    const adapters = {
      ...base,
      claude: {
        ...base.claude,
        run: async (req: StepRequest) => {
          const result = await base.claude.run(req);
          if (req.role === "planner") put(req.cwd, "openspec/changes/add-slugify/tasks.md", PLAN_TASKS);
          return result;
        },
      },
    };
    const store = new RunStore(join(await factoryDir(w.repo), "runs"));
    let atTheGate: Task[] = [];
    w.decisions.push(() => {
      // Planning has finished and the plan is waiting for a person: the descriptions must already be in run.json.
      atTheGate = onDisk(store, store.list().at(-1)!);
      return { approved: true, by: "ayesh", at: "2026-01-01T00:00:00Z" };
    });

    expect(await main(["run", "add a slugify helper"], w.env({ adapters }))).toBe(0);

    expect(descriptionOf(atTheGate, "1.1")).toBe("Implement slugify");
    expect(descriptionOf(onDisk(store, store.list().at(-1)!), "1.1")).toBe("Implement slugify");
  });

  // scenario: work-item-descriptions-kept-with-the-run/description-edited-at-the-plan-gate
  it("keeps the description a person reworded at the plan gate, and nothing else about the task", async () => {
    const f = await planFixture();
    // Give task 1.1 a history, so that "unchanged" means something.
    const run = f.run();
    run.tasks[0]!.attempts = 2;
    f.store.save(run);
    const before = shape(onDisk(f.store, f.runId));

    rewordFirstTask(f, "Implement slugify with unicode support");
    await approvePlan(f.store, f.runId, f.ws, f.change, { approvedBy: "ayesh", commands: [{ name: "test", command: "node --test" }] });

    const after = onDisk(f.store, f.runId);
    expect(descriptionOf(after, "1.1")).toBe("Implement slugify with unicode support");
    expect(shape(after)).toEqual(before);
    expect(before.find((t) => t.id === "1.1")).toMatchObject({ attempts: 2 });
  });

  // scenario: work-item-descriptions-kept-with-the-run/run-from-before-descriptions
  it("loads a run.json saved without descriptions, and fills them in when its plan is approved", async () => {
    const f = await planFixture(); // a run whose tasks carry no description, as before this change
    expect(() => f.run()).not.toThrow();
    expect(f.run().tasks.map((t) => (t as Task).description)).toEqual([undefined, undefined, undefined]);

    // The run continues: approving its plan records the descriptions.
    rewordFirstTask(f, "Implement slugify");
    await approvePlan(f.store, f.runId, f.ws, f.change, { approvedBy: "ayesh", commands: [{ name: "test", command: "node --test" }] });
    expect(f.run().state).toBe("building");
    expect(descriptionOf(onDisk(f.store, f.runId), "1.1")).toBe("Implement slugify");

    // The schema keeps the optional field, and a record without it stays valid.
    const parsed = (input: object) => (TaskRecordSchema.parse(input) as Task).description;
    expect(parsed({ id: "1.1", dependsOn: [], status: "pending", attempts: 0 })).toBeUndefined();
    expect(parsed({ id: "1.1", dependsOn: [], status: "pending", attempts: 0, description: "Implement slugify" })).toBe("Implement slugify");
  });
});
