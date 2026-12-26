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
import { budgetWorkedMs, evaluateBudgets, stopOnBreach } from "../src/run/budgets.js";
import { budgetStopKind, ReopenError, reopenRun } from "../src/run/reopen.js";
import { transition } from "../src/run/state.js";
import { RunStore } from "../src/run/store.js";
import { BudgetsSchema } from "../src/schemas/config.js";
import { RunSchema, type Run } from "../src/schemas/run.js";
import { EventLog } from "../src/trace/log.js";

const HOUR = 3600 * 1000;
const at = (ms: number) => new Date(Date.UTC(2026, 0, 1) + ms);
const budgets = BudgetsSchema.parse({ maxElapsedMs: 2 * HOUR, maxCalls: 60 });

/** A run in a store whose clock the test moves, with an event log beside it. */
function fixture() {
  let now = at(0);
  const dir = mkdtempSync(join(tmpdir(), "reopen-"));
  const store = new RunStore(dir, () => now);
  const log = new EventLog(join(dir, "events.jsonl"), "r1", { factory: "0.0.0" }, () => now);
  const created = store.create("r1", [{ id: "T1", dependsOn: [] }]);
  store.save({ ...created, createdAt: at(0).toISOString() });
  const to = (ms: number) => { now = at(ms); };
  return { store, log, to, events: () => log.read() };
}

/** Run building from hour 0, then stopped by `kind` at the given hour, with the trace the pipeline writes. */
function stoppedRun(kind: "time" | "calls", stopHour: number) {
  const f = fixture();
  let run = transition(transition(f.store.load("r1"), "awaiting_plan_approval", at(0)), "building", at(0));
  if (kind === "calls") run = { ...run, calls: 61 };
  f.to(stopHour * HOUR);
  const breach = evaluateBudgets(run, budgets, at(stopHour * HOUR))!;
  expect(breach.kind).toBe(kind);
  const failed = f.store.save(stopOnBreach(run, breach, at(stopHour * HOUR)));
  f.log.append({ type: "stopped", ok: false, taskId: "T1", data: { reason: breach.message } });
  return { ...f, failed };
}

const ZERO = "0".repeat(40);

/** The finish record design D1 saves on a run; complete once `completedAt` is set, interrupted before that. */
function finishRecord(completed: boolean) {
  return {
    by: "ayesh",
    via: "cli" as const,
    at: at(HOUR).toISOString(),
    pullRequest: "none" as const,
    branches: [{ name: "factory/r1", commit: ZERO, ref: "refs/factory/finished/r1" }],
    commits: [],
    diff: { files: 0, insertions: 0, deletions: 0 },
    removed: [],
    freedBytes: 0,
    ...(completed ? { completedAt: at(2 * HOUR).toISOString() } : {}),
  };
}

describe("reopening a run that a budget stopped", () => {
  // scenario: a-budget-stopped-run-can-be-reopened/time-budget-stop-reopened
  it("reopens a time-budget stop for a person to approve, and gives it a fresh allowance without counting the days it sat failed", () => {
    const f = stoppedRun("time", 3); // worked 3h of a 2h allowance
    expect(budgetStopKind(f.failed, f.events())).toBe("time");
    f.to(30 * HOUR);
    const reopened = reopenRun(f.store, "r1", f.events(), f.log, at(30 * HOUR));
    expect(reopened).toMatchObject({ state: "awaiting_human", resumeTo: "building" });
    expect(reopened.reason).toContain("time budget");
    f.to(31 * HOUR);
    const approved = f.store.resolveHuman("r1"); // what approve does
    expect(approved.state).toBe("building");
    expect(budgetWorkedMs(approved, at(32 * HOUR))).toBe(1 * HOUR); // only the hour since approval
    expect(evaluateBudgets(approved, budgets, at(32 * HOUR))).toBeNull();
    expect(evaluateBudgets(approved, budgets, at(33 * HOUR + 60_000))?.kind).toBe("time"); // two hours of new work
  });

  // scenario: a-budget-stopped-run-can-be-reopened/call-budget-stop-reopened
  it("reopens a call-budget stop and allows the configured number of calls again", () => {
    const f = stoppedRun("calls", 1);
    expect(budgetStopKind(f.failed, f.events())).toBe("calls");
    const reopened = reopenRun(f.store, "r1", f.events(), f.log, at(2 * HOUR));
    expect(reopened).toMatchObject({ state: "awaiting_human", callsBaseline: 61 });
    expect(reopened.reason).toContain("call budget");
    const building = f.store.resolveHuman("r1");
    expect(evaluateBudgets({ ...building, calls: 61 + 60 }, budgets, at(2 * HOUR))).toBeNull();
    expect(evaluateBudgets({ ...building, calls: 61 + 61 }, budgets, at(2 * HOUR))?.message).toBe("agent call budget exhausted (61 > 60)");
  });

  it("leaves the recorded totals alone, so the report still shows the run's full cost", () => {
    const f = stoppedRun("calls", 1);
    const reopened = reopenRun(f.store, "r1", f.events(), f.log, at(2 * HOUR));
    expect(reopened.calls).toBe(61);
    expect(reopened.createdAt).toBe(at(0).toISOString());
  });

  it("records the reopening with the budget kind and nothing else", () => {
    const f = stoppedRun("time", 3);
    reopenRun(f.store, "r1", f.events(), f.log, at(4 * HOUR));
    const event = f.events().find((e) => e.type === "run.reopened")!;
    expect(event).toMatchObject({ ok: true, data: { budget: "time" } });
    expect(Object.keys(event.data!)).toEqual(["budget"]);
  });

  // scenario: a-budget-stopped-run-can-be-reopened/rejected-run-refused
  it("refuses a run that a person rejected, says only budget stops can be reopened, and leaves it failed", () => {
    const f = fixture();
    const run = f.store.load("r1");
    f.store.save({ ...run, state: "failed", reason: "rejected by a person: not needed" });
    expect(() => reopenRun(f.store, "r1", f.events(), f.log)).toThrow(/only budget stops can be reopened/);
    expect(f.store.load("r1").state).toBe("failed");
  });

  // scenario: a-budget-stopped-run-can-be-reopened/plan-tampering-refused
  it("refuses a run stopped because an agent changed the approved plan", () => {
    const f = fixture();
    f.store.save({ ...f.store.load("r1"), state: "failed", reason: "an agent modified the approved plan; its changes were discarded and the run stopped" });
    expect(() => reopenRun(f.store, "r1", f.events(), f.log)).toThrow(/changed the approved plan/);
    expect(f.store.load("r1").state).toBe("failed");
  });

  it("refuses a failure with another reason, and a budget-sounding reason that the trace does not back", () => {
    const f = fixture();
    f.store.save({ ...f.store.load("r1"), state: "failed", reason: "planning failed" });
    expect(() => reopenRun(f.store, "r1", f.events(), f.log)).toThrow(/failed for another reason \(planning failed\)/);
    const claimed: Run = { ...f.store.load("r1"), reason: "time budget exhausted (7200001ms of working time > 7200000ms)" };
    f.store.save(claimed);
    expect(budgetStopKind(claimed, f.events())).toBeUndefined(); // no matching stopped event
    expect(() => reopenRun(f.store, "r1", f.events(), f.log)).toThrow(ReopenError);
    expect(f.events().some((e) => e.type === "run.reopened")).toBe(false);
  });

  // scenario: a-budget-stopped-run-can-be-reopened/run-that-is-not-failed
  it("refuses a run that is not failed and leaves it as it was", () => {
    const f = fixture();
    const before = f.store.load("r1");
    expect(() => reopenRun(f.store, "r1", f.events(), f.log)).toThrow(/only a failed run can be reopened/);
    expect(f.store.load("r1")).toEqual(before);
  });

  // scenario: a-budget-stopped-run-can-be-reopened/finished-run-refused
  it("refuses a budget-stopped run that a person finished, whether the finish completed or was interrupted, and leaves it unchanged", () => {
    for (const completed of [true, false]) {
      const f = stoppedRun("time", 3);
      f.store.save({ ...f.store.load("r1"), finished: finishRecord(completed) } as Run);
      const before = f.store.load("r1");
      expect(() => reopenRun(f.store, "r1", f.events(), f.log, at(4 * HOUR))).toThrow(/finished/);
      expect(f.store.load("r1")).toEqual(before);
      expect(f.events().some((e) => e.type === "run.reopened")).toBe(false);
    }
  });

  it("loads a run saved before the baselines existed, with both at zero", () => {
    const f = fixture();
    const legacy = RunSchema.parse(JSON.parse(JSON.stringify({ ...f.store.load("r1"), callsBaseline: undefined, workedBaselineMs: undefined })));
    expect(legacy).toMatchObject({ callsBaseline: 0, workedBaselineMs: 0 });
  });
});
