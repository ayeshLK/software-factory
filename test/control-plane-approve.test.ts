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

import { existsSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { handle } from "../src/control-plane/server.js";
import { FACTORY_VERSION } from "../src/version.js";
import { acquireRunLock } from "../src/run/lock.js";
import { RunStore } from "../src/run/store.js";
import { EventLog } from "../src/trace/log.js";
import { runFiles } from "../src/trace/paths.js";
import { branchFingerprint } from "../src/workspace/git.js";
import { initRepo, sh } from "./support/git.js";

const TOKEN = "b".repeat(64);
const PORT = 43212;
const GOOD = { host: `127.0.0.1:${PORT}`, authorization: `Bearer ${TOKEN}`, origin: `http://127.0.0.1:${PORT}`, "content-type": "application/json" };

let store: RunStore;
let tick = 0;
let launched: string[];
const launch = (runId: string) => {
  launched.push(runId);
  return { pid: undefined, exited: new Promise(() => {}), stop() {} };
};

function seed() {
  launched = [];
  store = new RunStore(join(mkdtempSync(join(tmpdir(), "sf-cpa-")), "runs"), () => new Date(Date.UTC(2026, 0, 1, 0, tick++, 0)));
  const waiting = (id: string, resumeTo: "building" | "shipping") => {
    store.create(id, [{ id: "1.1", dependsOn: [] }]);
    store.move(id, "awaiting_plan_approval");
    store.move(id, "building");
    if (resumeTo === "shipping") store.move(id, "shipping");
    store.move(id, "awaiting_human", { reason: "retry limit reached for task 1.1", resumeTo });
  };
  waiting("wait", "building");
  const r = store.load("wait");
  store.save({ ...r, tasks: r.tasks.map((t) => ({ ...t, status: "in_progress" as const, attempts: 3 })) });
  waiting("ship", "shipping");
  store.create("busy", [{ id: "1.1", dependsOn: [] }]);
  store.move("busy", "awaiting_plan_approval");
  store.move("busy", "building");
}

async function approve(id: string, ctxExtra: Record<string, unknown> = {}) {
  const r = (await handle(
    { method: "POST", path: `/api/runs/${id}/approve`, headers: GOOD, body: JSON.stringify({ name: "Ada" }) } as never,
    { store, token: TOKEN, port: PORT, launch, ...ctxExtra } as never,
  )) as unknown as { status: number; body: unknown };
  const b = r.body;
  const text = typeof b === "string" ? b : Buffer.isBuffer(b) ? b.toString("utf8") : JSON.stringify(b ?? "");
  return { status: r.status, text };
}
const snap = (id: string) => ({
  run: readFileSync(runFiles(store, id).run, "utf8"),
  events: existsSync(runFiles(store, id).events) ? readFileSync(runFiles(store, id).events, "utf8") : "",
});

beforeEach(seed);

describe("dashboard approve", () => {
  it("scenario: decision-endpoints/approve-continues-the-run resets the task, resumes and launches once", async () => {
    const r = await approve("wait");
    expect(r.status).toBe(200);
    expect(JSON.parse(r.text)).toMatchObject({ id: "wait", state: "building" });
    const run = store.load("wait");
    expect(run.state).toBe("building");
    expect(run.tasks[0]).toMatchObject({ status: "pending", attempts: 0 });
    expect(launched).toEqual(["wait"]);
    const events = readFileSync(runFiles(store, "wait").events, "utf8");
    expect(events).toContain('"dashboard"');
    expect(events).toContain("Ada");
  });

  it("scenario: decision-refusals/run-not-waiting no launch when the run is not waiting", async () => {
    const before = snap("busy");
    expect((await approve("busy")).status).toBe(409);
    expect(snap("busy")).toEqual(before);
    expect(launched).toEqual([]);
  });

  it("scenario: decision-refusals/ship-approval-stays-in-the-terminal no launch for ship approval", async () => {
    const before = snap("ship");
    expect((await approve("ship")).status).toBe(409);
    expect(snap("ship")).toEqual(before);
    expect(launched).toEqual([]);
  });

  it("scenario: decision-refusals/already-driven no launch while the lock is held", async () => {
    const release = acquireRunLock(store, "wait", "cli");
    try {
      const before = snap("wait");
      const r = await approve("wait");
      expect(r.status).toBe(409);
      expect(r.text).toMatch(/already running/);
      expect(snap("wait")).toEqual(before);
      expect(launched).toEqual([]);
    } finally {
      release();
    }
  });

  it("scenario: decision-endpoints/unknown-run starts no process", async () => {
    expect((await approve("does-not-exist")).status).toBe(404);
    expect(launched).toEqual([]);
  });

  it("scenario: decision-refusals/blocked-and-unchanged is approved like any other run, as `approve` does, and its checks run again", async () => {
    const repo = await initRepo();
    await sh(repo, ["checkout", "-q", "-b", "factory/blocked"]);
    store.create("blocked", [{ id: "1.1", dependsOn: [] }]);
    store.move("blocked", "awaiting_plan_approval");
    store.move("blocked", "building");
    const run0 = store.load("blocked");
    store.save({ ...run0, tasks: run0.tasks.map((t) => ({ ...t, status: "done" as const })) });
    store.move("blocked", "awaiting_human", { reason: "final checks failed: tests failed", resumeTo: "building" });
    const base = await sh(repo, ["rev-parse", "HEAD"]);
    store.setWorkspace("blocked", { repo, path: repo, branch: "factory/blocked", baseBranch: "main", baseCommit: base });
    mkdirSync(runFiles(store, "blocked").dir, { recursive: true });
    new EventLog(runFiles(store, "blocked").events, "blocked", { factory: FACTORY_VERSION }).append({
      type: "gate", gate: "final-traceability", ok: false, data: { fingerprint: await branchFingerprint(repo) },
    });
    const r = await approve("blocked");
    expect(r.status).toBe(200); // since `approve` re-checks an unchanged branch instead of refusing it, so does the dashboard
    expect(store.load("blocked").state).toBe("building");
    expect(launched).toEqual(["blocked"]);
  });
});
