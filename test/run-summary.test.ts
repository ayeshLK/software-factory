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

import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { newRun, transition } from "../src/run/state.js";
import { EventLog } from "../src/trace/log.js";
import { readEvents, summarizeRun } from "../src/trace/events.js";

const T0 = new Date("2026-01-01T00:00:00.000Z");
const T1 = new Date("2026-01-01T01:00:00.000Z");

describe("run summary", () => {
  // scenario: run-list-api/runs-listed
  it("summarises a finished run with its pull request and task counts", () => {
    const base = newRun("r-done", [{ id: "1.1", dependsOn: [] }, { id: "1.2", dependsOn: ["1.1"] }], T0);
    const run = {
      ...base,
      state: "done" as const,
      idea: "add a thing",
      calls: 7,
      pullRequestUrl: "https://example.test/pr/1",
      updatedAt: T1.toISOString(),
      tasks: base.tasks.map((t) => ({ ...t, status: "done" as const })),
    };
    const s = summarizeRun(run);
    expect(s).toMatchObject({
      id: "r-done",
      state: "done",
      request: "add a thing",
      tasksDone: 2,
      tasksTotal: 2,
      calls: 7,
      pullRequestUrl: "https://example.test/pr/1",
      createdAt: T0.toISOString(),
      updatedAt: T1.toISOString(),
      waiting: false,
    });
  });

  // scenario: run-list-api/runs-listed
  it("marks only a run in awaiting_human as waiting for a person and keeps its reason", () => {
    const base = newRun("r-wait", [{ id: "1.1", dependsOn: [] }], T0);
    const building = transition(transition(base, "awaiting_plan_approval", T0), "building", T0);
    const waiting = transition(building, "awaiting_human", T1, { reason: "budget exhausted", resumeTo: "building" });
    const s = summarizeRun(waiting);
    expect(s.waiting).toBe(true);
    expect(s.reason).toBe("budget exhausted");
    expect(s.tasksDone).toBe(0);
    expect(s.tasksTotal).toBe(1);
    expect(summarizeRun(building).waiting).toBe(false);
  });
});

describe("shared event reader", () => {
  // scenario: run-detail-api/run-events
  it("reads events in the order they were appended", () => {
    const file = join(mkdtempSync(join(tmpdir(), "ev-")), "events.jsonl");
    const log = new EventLog(file, "r1", { factory: "0.0.0" });
    log.append({ type: "step" });
    log.append({ type: "gate", gate: "tests", ok: false });
    log.append({ type: "attempt", taskId: "1.1", attempt: 2 });
    expect(readEvents(file).map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(readEvents(file).map((e) => e.type)).toEqual(["step", "gate", "attempt"]);
  });

  // scenario: run-list-api/no-runs
  it("returns no events for a missing file", () => {
    expect(readEvents(join(mkdtempSync(join(tmpdir(), "ev-")), "none.jsonl"))).toEqual([]);
  });

  // scenario: run-detail-api/run-events
  it("rejects a malformed line instead of skipping it", () => {
    const file = join(mkdtempSync(join(tmpdir(), "ev-")), "events.jsonl");
    writeFileSync(file, "{\"nope\":1}\n");
    expect(() => readEvents(file)).toThrow();
  });
});
