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

// The run list API (GET /api/runs) and the summary behind it, with the approved title of a run.
// Runs are seeded in a throwaway store and read back through the same handler the server uses.

/* eslint-disable @typescript-eslint/no-explicit-any */

import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { handle } from "../src/control-plane/server.js";
import { acquireRunLock } from "../src/run/lock.js";
import { newRun } from "../src/run/state.js";
import { RunStore } from "../src/run/store.js";
import { summarizeRun } from "../src/trace/events.js";
import { runFiles } from "../src/trace/paths.js";

const TOKEN = "e".repeat(64);
const PORT = 43261;
const AUTH = { host: `127.0.0.1:${PORT}`, authorization: `Bearer ${TOKEN}` };
const TITLE = "Add a slugify helper";
const LONG_REQUEST = ("Add a slugify helper for the page links, ".repeat(20)).slice(0, 500);
const T0 = new Date("2026-01-01T00:00:00.000Z");

let tick = 0;
function newStore(): RunStore {
  const root = mkdtempSync(join(tmpdir(), "sf-run-list-"));
  return new RunStore(join(root, "runs"), () => new Date(Date.UTC(2026, 0, 1, 0, tick++, 0)));
}

/** The run list as the server answers it: status, and the parsed body whether the handler sent text or an object. */
function listOf(store: RunStore): { status: number; rows: any[] } {
  const r = handle({ method: "GET", path: "/api/runs", headers: AUTH } as never, { store, token: TOKEN, port: PORT } as never) as unknown as {
    status: number;
    body: unknown;
  };
  return { status: r.status, rows: JSON.parse(typeof r.body === "string" ? r.body : JSON.stringify(r.body)) };
}

const onDisk = (store: RunStore, id: string): any => JSON.parse(readFileSync(runFiles(store, id).run, "utf8"));

/** A run that finished, with its one task done. */
function doneRun(store: RunStore, id: string, request: string): void {
  store.create(id, [{ id: "1.1", dependsOn: [] }]);
  store.patch(id, { idea: request });
  store.move(id, "awaiting_plan_approval");
  store.move(id, "building");
  store.move(id, "shipping");
  store.move(id, "done");
  const run = store.load(id);
  store.save({ ...run, tasks: run.tasks.map((t) => ({ ...t, status: "done" as const })) });
}

/** A run that waits for a person, to resume building. */
function waitingRun(store: RunStore, id: string, request: string): void {
  store.create(id, [{ id: "1.1", dependsOn: [] }]);
  store.patch(id, { idea: request });
  store.move(id, "awaiting_plan_approval");
  store.move(id, "building");
  store.move(id, "awaiting_human", { reason: "budget exhausted", resumeTo: "building" });
}

describe("run list API", () => {
  // scenario: run-list-api/runs-listed
  it("lists both runs in creation order, with what their run.json files say, and marks only the waiting run as waiting", () => {
    const store = newStore();
    doneRun(store, "a-done", "add a thing");
    store.save({ ...store.load("a-done"), pullRequestUrl: "https://example.test/pr/1" });
    waitingRun(store, "b-wait", "wait for a person");

    const { status, rows } = listOf(store);
    expect(status).toBe(200);
    expect(rows.map((r) => r.id)).toEqual(["a-done", "b-wait"]);

    const a = onDisk(store, "a-done");
    expect(rows[0]).toMatchObject({
      id: "a-done",
      state: "done",
      request: "add a thing",
      pullRequestUrl: "https://example.test/pr/1",
      tasksDone: 1,
      tasksTotal: 1,
      createdAt: a.createdAt,
      updatedAt: a.updatedAt,
      waiting: false,
      driving: false,
    });
    expect(rows[0].reason).toBeUndefined();
    expect(rows[0].resumeTo).toBeUndefined();

    const b = onDisk(store, "b-wait");
    expect(rows[1]).toMatchObject({
      id: "b-wait",
      state: "awaiting_human",
      request: "wait for a person",
      reason: "budget exhausted",
      resumeTo: "building",
      tasksDone: 0,
      tasksTotal: 1,
      createdAt: b.createdAt,
      updatedAt: b.updatedAt,
      waiting: true,
      driving: false,
    });
    expect(rows[1].pullRequestUrl).toBeUndefined();
  });

  // scenario: run-list-api/driven-run
  it("marks a run whose driver lock is held by a live process, and no other", () => {
    const store = newStore();
    doneRun(store, "a-done", "add a thing");
    waitingRun(store, "b-wait", "wait for a person");
    const release = acquireRunLock(store, "b-wait", "cli");
    try {
      const { rows } = listOf(store);
      expect(rows.find((r) => r.id === "b-wait")!.driving).toBe(true);
      expect(rows.find((r) => r.id === "a-done")!.driving).toBe(false);
    } finally {
      release();
    }
  });

  // scenario: run-list-api/no-runs
  it("answers an empty JSON array with status 200 when the repository has no runs", () => {
    const r = listOf(newStore());
    expect(r.status).toBe(200);
    expect(r.rows).toEqual([]);
  });

  // scenario: run-list-api/finished-time-listed
  it("gives a finished time only to the finished run, not to one whose finish was interrupted or one never finished", () => {
    const store = newStore();
    for (const id of ["a-finished", "b-interrupted", "c-unfinished"]) doneRun(store, id, `request ${id}`);
    const ZERO = "0".repeat(40);
    const record = (id: string) => ({
      by: "ayesh",
      via: "cli" as const,
      at: "2026-02-03T04:05:06.000Z",
      pullRequest: "none" as const,
      branches: [{ name: `factory/${id}`, commit: ZERO, ref: `refs/factory/finished/${id}` }],
      commits: [],
      diff: { files: 0, insertions: 0, deletions: 0 },
      removed: [],
      freedBytes: 0,
    });
    const completedAt = "2026-02-03T05:00:00.000Z";
    store.save({ ...store.load("a-finished"), finished: { ...record("a-finished"), completedAt } });
    // Interrupted: the finish record was saved, but its completion time never was.
    store.save({ ...store.load("b-interrupted"), finished: record("b-interrupted") });

    const { rows } = listOf(store);
    const entry = (id: string) => rows.find((r) => r.id === id)!;
    expect(entry("a-finished").finishedAt).toBe(completedAt);
    expect(entry("b-interrupted").finishedAt).toBeUndefined();
    expect(entry("c-unfinished").finishedAt).toBeUndefined();
  });

  // scenario: run-list-api/title-listed
  it("lists the approved title with the full request, and gives no title to a run without one", () => {
    const store = newStore();
    doneRun(store, "a-titled", LONG_REQUEST);
    const titled = { ...store.load("a-titled"), title: TITLE };
    store.save(titled);
    waitingRun(store, "b-plain", "Add login page");

    const { rows } = listOf(store);
    expect(rows[0]).toMatchObject({ id: "a-titled", title: TITLE, request: LONG_REQUEST });
    expect(rows[1].id).toBe("b-plain");
    expect(Object.keys(rows[1])).not.toContain("title");
  });

  // scenario: run-list-api/title-listed
  it("summarises a run's title, and gives none to a run without one", () => {
    const base = newRun("r-titled", [{ id: "1.1", dependsOn: [] }], T0);
    const titled = { ...base, title: TITLE };
    // Read as a record, since the summary's type does not name the title until the task adds it.
    const title = (run: unknown) => (summarizeRun(run as never) as Record<string, unknown>).title;
    expect(title(titled)).toBe(TITLE);
    expect(title(base)).toBeUndefined();
  });
});
