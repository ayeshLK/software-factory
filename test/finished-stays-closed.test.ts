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
import { startFollowUp, startFollowUpLocked } from "../src/run/follow-up.js";
import { reopenRun } from "../src/run/reopen.js";
import { RunStore } from "../src/run/store.js";
import type { Run } from "../src/schemas/run.js";
import { EventLog } from "../src/trace/log.js";

const record: NonNullable<Run["finished"]> = {
  by: "Ada", via: "cli", at: "2026-01-01T00:00:00.000Z", pullRequest: "merged",
  branches: [], commits: [], diff: { files: 0, insertions: 0, deletions: 0 }, removed: [], freedBytes: 0,
};

function finishedRun(state: "done" | "failed", completedAt?: string) {
  const dir = mkdtempSync(join(tmpdir(), "finished-"));
  const store = new RunStore(dir);
  const log = new EventLog(join(dir, "events.jsonl"), "r1", { factory: "0.0.0" });
  store.save({
    ...store.create("r1", []),
    state,
    reason: state === "failed" ? "time budget exhausted (2ms of working time > 1ms)" : undefined,
    pullRequestUrl: state === "done" ? "https://example.test/pr/1" : undefined,
    finished: { ...record, completedAt },
  });
  log.append({ type: "stopped", ok: false, data: { reason: store.load("r1").reason ?? null } });
  return { store, log, before: store.load("r1"), events: log.read() };
}

describe.each<[string, string | undefined]>([
  ["complete", "2026-01-01T00:01:00.000Z"],
  ["interrupted", undefined],
])("a run with a %s finish record", (_, completedAt: string | undefined) => {
  it("scenario: a-budget-stopped-run-can-be-reopened/finished-run-refused - is not reopened", () => {
    const f = finishedRun("failed", completedAt);
    expect(() => reopenRun(f.store, "r1", f.events, f.log)).toThrow(/is finished/);
    expect(f.store.load("r1")).toEqual(f.before);
    expect(f.log.read()).toEqual(f.events);
  });

  it("scenario: a-finished-run-stays-closed/follow-up-refused - starts no follow-up round", () => {
    const f = finishedRun("done", completedAt);
    for (const start of [startFollowUp, startFollowUpLocked]) {
      expect(() => start(f.store, "r1", { maxRounds: 3, log: f.log })).toThrow(/is finished/);
    }
    expect(f.store.load("r1")).toEqual(f.before);
    expect(f.log.read()).toEqual(f.events);
  });
});
