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

// The contract these tests set, from design D1 of the finish-runs change: a run with a finish record, complete or
// interrupted, is refused by follow-up rounds with a message that the run is finished, and is left unchanged.
//
//   src/run/follow-up.ts
//     startFollowUp(store, runId, { maxRounds, log, now? }): Run
//     startFollowUpLocked(store, runId, { maxRounds, log, now? }): Run
//       The second takes the same options as the first. It is called by a caller that already holds the run's lock,
//       so these tests hold the lock with acquireRunLock before calling it.
//   src/run/lock.ts
//     acquireRunLock(store, runId, holder): () => void

import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { startFollowUp, startFollowUpLocked } from "../src/run/follow-up.js";
import { acquireRunLock } from "../src/run/lock.js";
import { transition } from "../src/run/state.js";
import { RunStore } from "../src/run/store.js";
import type { Run } from "../src/schemas/run.js";
import { EventLog } from "../src/trace/log.js";

const HOUR = 3600 * 1000;
const at = (ms: number) => new Date(Date.UTC(2026, 0, 1) + ms);
const ZERO = "0".repeat(40);

/** The finish record design D1 saves on a run; complete once `completedAt` is set, interrupted before that. */
function finishRecord(completed: boolean) {
  return {
    by: "ayesh",
    via: "cli" as const,
    at: at(HOUR).toISOString(),
    pullRequest: "merged" as const,
    branches: [{ name: "factory/r1", commit: ZERO, ref: "refs/factory/finished/r1" }],
    commits: [],
    diff: { files: 0, insertions: 0, deletions: 0 },
    removed: [],
    freedBytes: 0,
    ...(completed ? { completedAt: at(2 * HOUR).toISOString() } : {}),
  };
}

/** A done run with a pull request, built as the round tests build one; `finish` says whether it carries a finish record. */
function doneRun(finish: "none" | "complete" | "interrupted") {
  let now = at(0);
  const dir = mkdtempSync(join(tmpdir(), "follow-finished-"));
  const store = new RunStore(dir, () => now);
  const log = new EventLog(join(dir, "events.jsonl"), "r1", { factory: "0.0.0" }, () => now);
  const created = store.create("r1", [{ id: "T1", dependsOn: [] }]);
  let run = transition(transition({ ...created, createdAt: at(0).toISOString() }, "awaiting_plan_approval", at(0)), "building", at(0));
  run = transition(transition(run, "shipping", at(HOUR)), "done", at(HOUR));
  now = at(HOUR);
  const withFinish = finish === "none" ? {} : { finished: finishRecord(finish === "complete") };
  store.save({ ...run, calls: 70, pullRequestUrl: "https://example.test/pr/1", ...withFinish } as Run);
  /** What a refused round must leave alone: the run file and the event trace. */
  const snapshot = () => ({
    runJson: readFileSync(join(store.dir("r1"), "run.json"), "utf8"),
    events: existsSync(join(dir, "events.jsonl")) ? readFileSync(join(dir, "events.jsonl"), "utf8") : "",
  });
  return { store, log, snapshot };
}

describe("a finished run stays closed to follow-up rounds", () => {
  // scenario: a-finished-run-stays-closed/follow-up-refused
  it("refuses startFollowUp for a finished run, complete or interrupted, with a message that it is finished, and changes nothing", () => {
    for (const finish of ["complete", "interrupted"] as const) {
      const d = doneRun(finish);
      const before = d.snapshot();
      expect(() => startFollowUp(d.store, "r1", { maxRounds: 3, log: d.log })).toThrow(/finished/);
      expect(d.store.load("r1").followUp).toBeUndefined();
      expect(d.snapshot()).toEqual(before);
    }
  });

  // scenario: a-finished-run-stays-closed/follow-up-refused
  it("refuses startFollowUpLocked for a finished run, complete or interrupted, with a message that it is finished, and changes nothing", () => {
    for (const finish of ["complete", "interrupted"] as const) {
      const d = doneRun(finish);
      const before = d.snapshot();
      const release = acquireRunLock(d.store, "r1", "cli");
      try {
        expect(() => startFollowUpLocked(d.store, "r1", { maxRounds: 3, log: d.log })).toThrow(/finished/);
      } finally {
        release();
      }
      expect(d.store.load("r1").followUp).toBeUndefined();
      expect(d.snapshot()).toEqual(before);
    }
  });

  it("still starts a round for the same done run without a finish record, so the refusals above come from the finish record", () => {
    const plain = doneRun("none");
    const started = startFollowUp(plain.store, "r1", { maxRounds: 3, log: plain.log });
    expect(started.state).toBe("building");

    const locked = doneRun("none");
    const release = acquireRunLock(locked.store, "r1", "cli");
    try {
      expect(startFollowUpLocked(locked.store, "r1", { maxRounds: 3, log: locked.log }).state).toBe("building");
    } finally {
      release();
    }
  });
});
