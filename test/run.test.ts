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

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { canRetry, escalateRetries, evaluateBudgets, recordCall, stopOnBreach, workedMs } from "../src/run/budgets.js";
import { InvalidTransitionError, transition } from "../src/run/state.js";
import { RunStore, TerminalRunError } from "../src/run/store.js";
import { abandonTask, blockedTasks, completeTask, eligibleTasks, startAttempt } from "../src/run/tasks.js";
import { BudgetsSchema } from "../src/schemas/config.js";
import { RunSchema } from "../src/schemas/run.js";

const tasks = [
  { id: "T1", dependsOn: [] },
  { id: "T2", dependsOn: [] },
  { id: "T3", dependsOn: ["T1", "T2"] },
];
const store = () => new RunStore(mkdtempSync(join(tmpdir(), "runs-")));
const at = (ms: number) => new Date(Date.UTC(2026, 0, 1) + ms);

describe("run state machine", () => {
  it("persists state across a restart (a new store instance reads it back)", () => {
    const s = store();
    s.create("r1", tasks);
    s.move("r1", "awaiting_plan_approval");
    const again = new RunStore(s.root);
    expect(again.load("r1").state).toBe("awaiting_plan_approval");
  });

  it("makes waiting for approval a state, not a process", () => {
    const s = store();
    s.create("r1", tasks);
    s.move("r1", "awaiting_plan_approval");
    s.move("r1", "building");
    s.move("r1", "awaiting_human", { reason: "spec contradiction", resumeTo: "building" });
    expect(s.load("r1")).toMatchObject({ state: "awaiting_human", reason: "spec contradiction", resumeTo: "building" });
    expect(s.resolveHuman("r1").state).toBe("building");
  });

  it("rejects illegal transitions and awaiting_human without a resume target", () => {
    const s = store();
    const run = s.create("r1", tasks);
    expect(() => transition(run, "done", at(0))).toThrow(InvalidTransitionError);
    expect(() => transition(run, "awaiting_human", at(0))).toThrow(InvalidTransitionError);
  });

  it("resumes without repeating completed tasks and refuses terminal runs", () => {
    const s = store();
    s.create("r1", tasks);
    s.move("r1", "awaiting_plan_approval");
    s.move("r1", "building");
    let run = s.load("r1");
    run = completeTask(startAttempt(run, "T1"), "T1");
    run = startAttempt(run, "T2"); // interrupted mid-attempt
    s.save(run);
    const resumed = new RunStore(s.root).resume("r1");
    expect(resumed.tasks.find((t) => t.id === "T1")?.status).toBe("done");
    expect(resumed.tasks.find((t) => t.id === "T2")?.status).toBe("pending");
    s.move("r1", "failed", { reason: "x" });
    expect(() => s.resume("r1")).toThrow(TerminalRunError);
  });
});

describe("budgets", () => {
  const budgets = BudgetsSchema.parse({ maxCalls: 2, maxRetriesPerTask: 2, maxElapsedMs: 1000 });

  it("allows exactly maxRetriesPerTask retries, then escalates to a human with evidence", () => {
    let run = new RunStore(mkdtempSync(join(tmpdir(), "b-"))).create("r1", tasks);
    for (let i = 0; i < 3; i++) run = startAttempt(run, "T1");
    const t1 = run.tasks.find((t) => t.id === "T1")!;
    expect(t1.attempts).toBe(3);
    expect(canRetry(t1, budgets)).toBe(false);
    expect(canRetry({ ...t1, attempts: 2 }, budgets)).toBe(true);
    let building = transition(transition(run, "awaiting_plan_approval", at(0)), "building", at(0));
    building = escalateRetries(building, "T1", "tests failed", at(0));
    expect(building.state).toBe("awaiting_human");
    expect(building.reason).toContain("tests failed");
  });

  it("stops the run and names the exhausted budget", () => {
    let run = new RunStore(mkdtempSync(join(tmpdir(), "b-"))).create("r1", tasks);
    run = recordCall(recordCall(recordCall(run)));
    const calls = evaluateBudgets(run, budgets, new Date(run.createdAt));
    expect(calls?.kind).toBe("calls");
    const time = evaluateBudgets({ ...run, calls: 0 }, budgets, new Date(new Date(run.createdAt).getTime() + 5000));
    expect(time?.kind).toBe("time");
    expect(evaluateBudgets({ ...run, calls: 0 }, budgets, new Date(run.createdAt))).toBeNull();
    expect(stopOnBreach(run, calls!, at(0))).toMatchObject({ state: "failed", reason: expect.stringContaining("call budget") });
  });
});

describe("task dependencies", () => {
  it("marks independent tasks eligible together and holds dependents back", () => {
    let run = new RunStore(mkdtempSync(join(tmpdir(), "t-"))).create("r1", tasks);
    expect(eligibleTasks(run).map((t) => t.id)).toEqual(["T1", "T2"]);
    run = completeTask(run, "T1");
    expect(eligibleTasks(run).map((t) => t.id)).toEqual(["T2"]);
    run = completeTask(run, "T2");
    expect(eligibleTasks(run).map((t) => t.id)).toEqual(["T3"]);
  });

  it("reports tasks blocked by an abandoned dependency", () => {
    let run = new RunStore(mkdtempSync(join(tmpdir(), "t-"))).create("r1", tasks);
    run = abandonTask(run, "T1");
    expect(blockedTasks(run).map((t) => t.id)).toEqual(["T3"]);
    expect(eligibleTasks(run).map((t) => t.id)).toEqual(["T2"]);
  });
});

describe("the elapsed-time budget counts working time only", () => {
  const HOUR = 3600 * 1000;
  const twoHours = BudgetsSchema.parse({ maxElapsedMs: 2 * HOUR });
  // created at hour 0 and building straight away; the tests move it around from there
  const building = () => {
    let run = new RunStore(mkdtempSync(join(tmpdir(), "b-"))).create("r1", tasks);
    run = { ...run, createdAt: at(0).toISOString(), updatedAt: at(0).toISOString() };
    return transition(transition(run, "awaiting_plan_approval", at(0)), "building", at(0));
  };

  // scenario: run-lifecycle/run-waits-for-a-person-for-hours
  it("does not count the hours a run waited for a person", () => {
    const waiting = transition(building(), "awaiting_human", at(1 * HOUR), { resumeTo: "building", reason: "needs a person" });
    const resumed = transition(waiting, "building", at(4 * HOUR));
    expect(resumed.waitedMs).toBe(3 * HOUR);
    expect(workedMs(resumed, at(4 * HOUR + 60_000))).toBe(1 * HOUR + 60_000);
    expect(evaluateBudgets({ ...resumed, calls: 0 }, twoHours, at(4 * HOUR + 60_000))).toBeNull();
  });

  // scenario: run-lifecycle/run-waits-for-a-person-for-hours
  it("does not count a wait that is still going on", () => {
    const waiting = transition(building(), "awaiting_human", at(1 * HOUR), { resumeTo: "building", reason: "needs a person" });
    expect(waiting.waitingSince).toBe(at(1 * HOUR).toISOString());
    expect(workedMs(waiting, at(9 * HOUR))).toBe(1 * HOUR);
    expect(evaluateBudgets({ ...waiting, calls: 0 }, twoHours, at(9 * HOUR))).toBeNull();
  });

  // scenario: run-lifecycle/working-time-exceeds-the-allowance
  it("still stops a run whose working time exceeds the allowance, and says so", () => {
    const waiting = transition(building(), "awaiting_human", at(1 * HOUR), { resumeTo: "building", reason: "needs a person" });
    const resumed = transition(waiting, "building", at(2 * HOUR)); // waited one hour, worked one hour so far
    expect(evaluateBudgets({ ...resumed, calls: 0 }, twoHours, at(2 * HOUR + 30 * 60_000))).toBeNull();
    const breach = evaluateBudgets({ ...resumed, calls: 0 }, twoHours, at(3 * HOUR + 60_000));
    expect(breach?.kind).toBe("time");
    expect(breach?.message).toContain("working time");
    expect(breach?.message).toContain(String(2 * HOUR + 60_000));
  });

  it("counts the wait for plan approval as waiting too", () => {
    let run = new RunStore(mkdtempSync(join(tmpdir(), "b-"))).create("r1", tasks);
    run = { ...run, createdAt: at(0).toISOString(), updatedAt: at(0).toISOString() };
    const awaiting = transition(run, "awaiting_plan_approval", at(1 * HOUR));
    const approved = transition(awaiting, "building", at(5 * HOUR));
    expect(approved.waitedMs).toBe(4 * HOUR);
    expect(workedMs(approved, at(5 * HOUR))).toBe(1 * HOUR);
  });

  // scenario: run-lifecycle/run-already-waiting-before-this-rule
  it("uses the last update as the start of a wait recorded before waiting time was kept, and still loads such a run", () => {
    const waiting = transition(building(), "awaiting_human", at(1 * HOUR), { resumeTo: "building", reason: "needs a person" });
    const legacy = RunSchema.parse(JSON.parse(JSON.stringify({ ...waiting, waitedMs: undefined, waitingSince: undefined })));
    expect(legacy.waitedMs).toBe(0);
    expect(legacy.waitingSince).toBeUndefined();
    const resumed = transition(legacy, "building", at(4 * HOUR));
    expect(resumed.waitedMs).toBe(3 * HOUR);
  });

  // scenario: run-lifecycle/default-allowance
  it("allows four hours of working time by default", () => {
    expect(BudgetsSchema.parse({}).maxElapsedMs).toBe(4 * HOUR);
  });
});
