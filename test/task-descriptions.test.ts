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
import { changeDir } from "../src/planning/planner.js";
import { RunStore } from "../src/run/store.js";
import { approvePlan } from "../src/verify/approval.js";
import { world } from "./support/e2e.js";
import { planFixture } from "./support/workspace.js";

const DESCRIPTION = "Implement slugify and verify its scenarios pass in pytest";

describe("work item descriptions in run state", () => {
  // scenario: work-item-descriptions-kept-with-the-run/descriptions-stored-after-planning
  it("stores each description, without its markers, when planning succeeds", async () => {
    const w = await world();
    let atPlanGate: string | undefined;
    w.decisions.push((r) => {
      const store = new RunStore(join(w.repo, ".git", "factory", "runs"));
      atPlanGate = store.load(store.list()[0]!).tasks[0]?.description;
      return { approved: false, by: "ayesh", at: "2026-01-01T00:00:00Z", comment: `stop after ${r.kind}` };
    });
    await main(["run", "add slugify"], w.env());
    expect(atPlanGate).toBe(DESCRIPTION);
  });

  // scenario: work-item-descriptions-kept-with-the-run/description-edited-at-the-plan-gate
  it("takes a reworded description from the approved plan and changes nothing else", async () => {
    const f = await planFixture();
    // Persist the original descriptions, as planning does, so that approval has an outdated one to replace.
    const run = f.run();
    f.store.save({ ...run, tasks: run.tasks.map((t, i) => ({ ...t, description: i === 0 ? DESCRIPTION : `Original ${t.id}`, attempts: i === 0 ? 2 : 0 })) });
    const before = f.run().tasks;
    expect(before[0]).toMatchObject({ description: DESCRIPTION, attempts: 2 });
    const file = join(changeDir(f.ws.path, f.change), "tasks.md");
    writeFileSync(file, readFileSync(file, "utf8").replace(DESCRIPTION, "Write slugify"));
    await approvePlan(f.store, f.runId, f.ws, f.change, { approvedBy: "ayesh", commands: [{ name: "test", command: "true" }] });
    const after = f.run().tasks;
    expect(after[0]).toEqual({ ...before[0], description: "Write slugify" });
    const shape = (tasks: typeof before) => tasks.map(({ id, dependsOn, status, attempts }) => ({ id, dependsOn, status, attempts }));
    expect(shape(after)).toEqual(shape(before));
  });

  // scenario: work-item-descriptions-kept-with-the-run/run-from-before-descriptions
  it("loads a run whose tasks have no description", async () => {
    const f = await planFixture();
    expect(f.run().tasks.map((t) => t.description)).toEqual([undefined, undefined, undefined]);
  });
});
