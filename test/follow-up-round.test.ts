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

// The contract these tests set for entering a follow-up round and for the per-run lock:
//
//   src/run/follow-up.ts
//     startFollowUp(store, runId, { maxRounds, log, now? }): Run
//       Takes a done run with a pull request to `building` with `followUp.active.stage === "sync"` and fresh budgets.
//       When `followUp.rounds` has reached `maxRounds`, the run is left `awaiting_human` instead, and `approve`
//       renews the allowance and runs the round. Any other run is refused with an error.
//   src/run/lock.ts
//     lockRun(store, runId): { release(): void }
//       Takes the run's lock; throws an error saying the run is in use when it is held, also by this process.
//   src/schemas/run.ts
//     Run.followUp?: { rounds: number; active?: { stage: string; ... }; ... }
//
// The round itself is driven by the existing `resume` and `approve` commands.

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { main } from "../src/cli.js";
import { budgetWorkedMs, evaluateBudgets } from "../src/run/budgets.js";
import { startFollowUp } from "../src/run/follow-up.js";
import { lockRun } from "../src/run/lock.js";
import { transition } from "../src/run/state.js";
import { RunStore } from "../src/run/store.js";
import { BudgetsSchema } from "../src/schemas/config.js";
import { RunSchema } from "../src/schemas/run.js";
import { EventLog } from "../src/trace/log.js";
import { runFiles } from "../src/trace/paths.js";
import { factoryDir } from "../src/workspace/git.js";
import { sh } from "./support/git.js";
import { CONFIG, world, type World } from "./support/e2e.js";

/** A real run that has opened its pull request. */
async function doneRun(w: World) {
  expect(await main(["run", "add a slugify helper"], w.env())).toBe(0);
  const store = new RunStore(join(await factoryDir(w.repo), "runs"));
  const id = store.list().at(-1)!;
  const run = store.load(id);
  expect(run).toMatchObject({ state: "done", pullRequestUrl: "https://example.test/pr/1" });
  const log = new EventLog(runFiles(store, id).events, id, { factory: "0.0.0" });
  const pushed = () => sh(w.bare, ["rev-parse", `factory/${id}`]);
  const agentCalls = () => ({ planner: w.calls.planner.length, verify: w.calls.verify, code: w.calls.code, review: w.calls.review, publish: w.calls.publish });
  const start = (maxRounds = 3) => startFollowUp(store, id, { maxRounds, log });
  const cli = (...args: string[]) => {
    w.clearOutput();
    return main(args, w.env());
  };
  return { store, id, run, log, pushed, agentCalls, start, cli };
}

/** A done run that has had one complete round, with its round counter then set to `rounds`. */
async function runWithRounds(w: World, rounds: number) {
  const d = await doneRun(w);
  d.start();
  expect(await d.cli("resume", d.id)).toBe(0);
  const run = d.store.load(d.id);
  expect(run.state).toBe("done");
  d.store.save({ ...run, followUp: { ...run.followUp!, rounds } });
  return d;
}

describe("a follow-up round reopens the finished run", () => {
  it("scenario: a-round-reopens-the-finished-run/round-completes - goes to building on the same worktree, plan and commands, and back to done", async () => {
    const w = await world();
    const d = await doneRun(w);
    const agents = d.agentCalls();

    const started = d.start();

    expect(started.state).toBe("building");
    expect(started.followUp?.active?.stage).toBe("sync");
    expect(d.store.load(d.id)).toEqual(started);

    expect(await d.cli("resume", d.id)).toBe(0);

    const after = d.store.load(d.id);
    expect(after.state).toBe("done");
    expect(after.followUp?.active).toBeUndefined();
    expect(after.pullRequestUrl).toBe(d.run.pullRequestUrl);
    expect(after.workspace!.path).toBe(d.run.workspace!.path);
    expect(after.workspace!.branch).toBe(d.run.workspace!.branch);
    expect(after.approval).toEqual(d.run.approval);
    expect(after.pinnedCommands).toEqual(d.run.pinnedCommands);
    expect(after.tasks).toEqual(d.run.tasks);
    expect(w.prs).toHaveLength(1); // no second pull request
    expect(d.agentCalls()).toEqual(agents); // no comments and no conflict: no task is built again
  });

  it("scenario: a-round-reopens-the-finished-run/resume-still-refuses-a-done-run - also after a round, and no transition leaves done", async () => {
    const w = await world();
    const d = await runWithRounds(w, 1);
    const before = d.store.load(d.id);

    expect(await d.cli("resume", d.id)).toBe(1);

    expect(w.stderr()).toMatch(/is done and cannot be resumed/);
    expect(d.store.load(d.id)).toEqual(before);
    expect(() => transition(before, "building", new Date())).toThrow();
    expect(await d.cli("approve", d.id)).toBe(1);
    expect(d.store.load(d.id).state).toBe("done");
  });
});

describe("rounds are limited", () => {
  it("scenario: rounds-are-limited-and-budgeted/round-limit-reached - waits for a person and runs no agent", async () => {
    const w = await world();
    const d = await runWithRounds(w, 3);
    const agents = d.agentCalls();
    const pushed = await d.pushed();

    const stopped = d.start(3);

    expect(stopped.state).toBe("awaiting_human");
    expect(stopped.reason).toMatch(/round/i);
    expect(d.store.load(d.id).state).toBe("awaiting_human");
    expect(await d.cli("resume", d.id)).toBe(1); // only approval continues it
    expect(d.store.load(d.id).state).toBe("awaiting_human");
    expect(d.agentCalls()).toEqual(agents);
    expect(await d.pushed()).toBe(pushed);
  });

  it("scenario: rounds-are-limited-and-budgeted/round-limit-reached - follows the configured number of rounds", async () => {
    const w = await world();
    const d = await runWithRounds(w, 1);
    expect(d.start(2).state).toBe("building");
    expect(await d.cli("resume", d.id)).toBe(0);
    const run = d.store.load(d.id);
    d.store.save({ ...run, followUp: { ...run.followUp!, rounds: 2 } });
    expect(d.start(2).state).toBe("awaiting_human");
  });

  it("scenario: rounds-are-limited-and-budgeted/approval-renews-the-rounds - approve runs a new round and the allowance starts again", async () => {
    const w = await world();
    const d = await runWithRounds(w, 3);
    expect(d.start(3).state).toBe("awaiting_human");

    expect(await d.cli("approve", d.id)).toBe(0);

    const run = d.store.load(d.id);
    expect(run.state).toBe("done");
    expect(run.followUp?.active).toBeUndefined();
    expect(run.followUp!.rounds).toBeLessThanOrEqual(1);
    expect(w.prs).toHaveLength(1);
    expect(d.start(3).state).toBe("building");
  });
});

describe("rounds are budgeted", () => {
  it("scenario: rounds-are-limited-and-budgeted/budget-exhausted-in-a-round - waits for a person, pushes nothing, and approve continues with a fresh budget", async () => {
    const w = await world();
    const d = await doneRun(w);
    const started = d.start();
    const used = started.callsBaseline + CONFIG.budgets.maxCalls + 1;
    d.store.save({ ...started, calls: used });
    const agents = d.agentCalls();
    const pushed = await d.pushed();

    expect(await d.cli("resume", d.id)).toBe(0); // not a failed run

    const stopped = d.store.load(d.id);
    expect(stopped.state).toBe("awaiting_human");
    expect(stopped.reason).toMatch(/call budget exhausted/);
    expect(stopped.followUp?.active).toBeDefined();
    expect(d.agentCalls()).toEqual(agents);
    expect(await d.pushed()).toBe(pushed);

    expect(await d.cli("approve", d.id)).toBe(0);

    const after = d.store.load(d.id);
    expect(after.state).toBe("done");
    expect(after.callsBaseline).toBeGreaterThanOrEqual(used);
    expect(after.followUp?.active).toBeUndefined();
  });

  it("scenario: rounds-are-limited-and-budgeted/budget-exhausted-in-a-round - each round starts with a fresh call and time budget, also for a run saved before follow-up existed", () => {
    const HOUR = 3600 * 1000;
    const at = (ms: number) => new Date(Date.UTC(2026, 0, 1) + ms);
    const dir = mkdtempSync(join(tmpdir(), "follow-"));
    let now = at(0);
    const store = new RunStore(dir, () => now);
    const log = new EventLog(join(dir, "events.jsonl"), "r1", { factory: "0.0.0" }, () => now);
    const created = store.create("r1", [{ id: "T1", dependsOn: [] }]);
    let run = transition(transition({ ...created, createdAt: at(0).toISOString() }, "awaiting_plan_approval", at(0)), "building", at(0));
    run = transition(transition(run, "shipping", at(HOUR)), "done", at(HOUR));
    now = at(HOUR);
    store.save({ ...run, calls: 70, pullRequestUrl: "https://example.test/pr/1" });
    const old = store.load("r1");
    expect(RunSchema.parse(JSON.parse(JSON.stringify(old))).followUp).toBeUndefined();

    const later = 30 * 24 * HOUR;
    now = at(later);
    const started = startFollowUp(store, "r1", { maxRounds: 3, log, now: at(later) });

    const budgets = BudgetsSchema.parse({ maxCalls: 60, maxElapsedMs: 2 * HOUR });
    expect(started).toMatchObject({ state: "building", calls: 70, callsBaseline: 70 });
    expect(evaluateBudgets(started, budgets, at(later + HOUR))).toBeNull();
    expect(budgetWorkedMs(started, at(later + HOUR))).toBe(HOUR);
  });

  it("scenario: a-round-reopens-the-finished-run/round-completes - only a done run with a pull request can be reopened", () => {
    const dir = mkdtempSync(join(tmpdir(), "follow-"));
    const store = new RunStore(dir);
    const log = new EventLog(join(dir, "events.jsonl"), "r1", { factory: "0.0.0" });
    const created = store.create("r1", []);
    for (const state of ["building", "failed", "done"] as const) {
      store.save({ ...created, state }); // the done one has no pull request
      const before = store.load("r1");
      expect(() => startFollowUp(store, "r1", { maxRounds: 3, log })).toThrow();
      expect(store.load("r1")).toEqual(before);
    }
  });
});

describe("one process works on a run at a time", () => {
  it("scenario: one-round-at-a-time/run-in-use-by-another-process - approve, resume and reject refuse a run that is in use", async () => {
    const w = await world();
    const d = await runWithRounds(w, 3);
    expect(d.start(3).state).toBe("awaiting_human");
    const before = d.store.load(d.id);

    const held = lockRun(d.store, d.id);
    expect(() => lockRun(d.store, d.id)).toThrow(/in use/);
    for (const command of ["approve", "reject"]) {
      expect(await d.cli(command, d.id)).toBe(1);
      expect(w.stderr()).toMatch(/in use/);
      expect(d.store.load(d.id)).toEqual(before);
    }
    held.release();

    expect(await d.cli("approve", d.id)).toBe(0);
    expect(d.store.load(d.id).state).toBe("done");

    d.start();
    const building = d.store.load(d.id);
    const again = lockRun(d.store, d.id); // approve released its lock
    expect(await d.cli("resume", d.id)).toBe(1);
    expect(w.stderr()).toMatch(/in use/);
    expect(d.store.load(d.id)).toEqual(building);
    again.release();
    expect(await d.cli("resume", d.id)).toBe(0);
    expect(d.store.load(d.id).state).toBe("done");
  });
});
