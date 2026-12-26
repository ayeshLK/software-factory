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

// The dashboard's HTTP rules: host, method and CORS checks over a real socket, the checks on decision requests,
// the run list, and what happens to dashboard processes when the server stops.

import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { handle, startControlPlane } from "../src/control-plane/server.js";
import { startBackground } from "../src/platform/index.js";
import { acquireRunLock, isRunDriven } from "../src/run/lock.js";
import { RunStore } from "../src/run/store.js";
import { runFiles } from "../src/trace/paths.js";

const TOKEN = "d".repeat(64);
const PORT = 43214;
const GOOD = { host: `127.0.0.1:${PORT}`, authorization: `Bearer ${TOKEN}`, origin: `http://127.0.0.1:${PORT}`, "content-type": "application/json" };
const AUTH = { host: `127.0.0.1:${PORT}`, authorization: `Bearer ${TOKEN}` };
const REJECT_BODY = JSON.stringify({ name: "Ada", reason: "not needed" });

const withoutKey = (headers: Record<string, string>, key: string): Record<string, string> =>
  Object.fromEntries(Object.entries(headers).filter(([k]) => k !== key));

let store: RunStore;
let tick = 0;
let root: string;
const closers: (() => Promise<void>)[] = [];

function newStore(): RunStore {
  root = mkdtempSync(join(tmpdir(), "sf-cpr-"));
  return new RunStore(join(root, "runs"), () => new Date(Date.UTC(2026, 0, 1, 0, tick++, 0)));
}

/** `wait` is awaiting a person (resume state building); `busy` is building. */
function seed(): void {
  store = newStore();
  store.create("wait", [{ id: "1.1", dependsOn: [] }]);
  store.move("wait", "awaiting_plan_approval");
  store.move("wait", "building");
  store.move("wait", "awaiting_human", { reason: "retry limit reached for task 1.1", resumeTo: "building" });
  store.create("busy", [{ id: "1.1", dependsOn: [] }]);
  store.move("busy", "awaiting_plan_approval");
  store.move("busy", "building");
}

const snap = (id: string) => ({
  run: readFileSync(runFiles(store, id).run, "utf8"),
  events: existsSync(runFiles(store, id).events) ? readFileSync(runFiles(store, id).events, "utf8") : "",
});

/** A run that finished its work: building, shipping, then done. */
function toDone(id: string): void {
  store.create(id, [{ id: "1.1", dependsOn: [] }]);
  store.move(id, "awaiting_plan_approval");
  store.move(id, "building");
  store.move(id, "shipping");
  store.move(id, "done");
}

/** Sends a request through the handler with the server's token and port. */
async function send(method: string, path: string, headers: Record<string, string>, body?: string): Promise<{ status: number; text: string }> {
  const r = (await handle({ method, path, headers, body } as never, { store, token: TOKEN, port: PORT } as never)) as unknown as {
    status: number;
    body: unknown;
  };
  const b = r.body;
  const text = typeof b === "string" ? b : Buffer.isBuffer(b) ? b.toString("utf8") : b === undefined ? "" : JSON.stringify(b);
  return { status: r.status, text };
}

interface Res {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  text: string;
}

/** A request over a real loopback socket, so the status and headers are the ones a client sees. */
const wire = (port: number, method: string, path: string, headers: Record<string, string>, body?: string): Promise<Res> =>
  new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path, method, headers }, (res) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (c: string) => (text += c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, text }));
    });
    req.on("error", reject);
    req.end(body);
  });

async function start(extra: Record<string, unknown> = {}) {
  const cp = await startControlPlane({ store, port: 0, ...extra } as never);
  closers.push(() => cp.close());
  return cp;
}

afterEach(async () => {
  while (closers.length) await closers.pop()!();
});

describe("request restrictions over a socket", () => {
  // scenario: request-restrictions/foreign-host-header
  it("scenario: request-restrictions/foreign-host-header answers 403 with no run data to a foreign Host, even with the right token", async () => {
    seed();
    const cp = await start();
    const r = await wire(cp.port, "GET", "/api/runs", { authorization: `Bearer ${cp.token}`, host: `attacker.example:${cp.port}` });
    expect(r.status).toBe(403);
    expect(r.text).not.toContain("wait");
    expect(r.text).not.toContain("awaiting_human");
  });

  // scenario: request-restrictions/mutating-method
  it("scenario: request-restrictions/mutating-method answers 405 to POST on a run and leaves its run.json unchanged", async () => {
    seed();
    const cp = await start();
    const before = snap("wait");
    const r = await wire(cp.port, "POST", "/api/runs/wait", { authorization: `Bearer ${cp.token}`, host: `127.0.0.1:${cp.port}` });
    expect(r.status).toBe(405);
    expect(snap("wait")).toEqual(before);
  });

  // scenario: request-restrictions/wrong-method-on-a-decision-path
  it("scenario: request-restrictions/wrong-method-on-a-decision-path answers 405 to GET on approve and finish and DELETE on reject, and leaves run.json unchanged", async () => {
    seed();
    const cp = await start();
    const before = snap("wait");
    const headers = { authorization: `Bearer ${cp.token}`, host: `127.0.0.1:${cp.port}` };
    expect((await wire(cp.port, "GET", "/api/runs/wait/approve", headers)).status).toBe(405);
    expect((await wire(cp.port, "DELETE", "/api/runs/wait/reject", headers)).status).toBe(405);
    expect((await wire(cp.port, "GET", "/api/runs/wait/finish", headers)).status).toBe(405);
    expect(snap("wait")).toEqual(before);
  });

  // scenario: request-restrictions/no-cors
  it("scenario: request-restrictions/no-cors sends no Access-Control-Allow-Origin header on a GET or a POST with an Origin", async () => {
    seed();
    const cp = await start();
    const host = `127.0.0.1:${cp.port}`;
    const get = await wire(cp.port, "GET", "/api/runs", { authorization: `Bearer ${cp.token}`, host, origin: "http://evil.example" });
    expect(get.status).toBe(200);
    expect(get.headers["access-control-allow-origin"]).toBeUndefined();
    const post = await wire(
      cp.port,
      "POST",
      "/api/runs/wait/reject",
      { authorization: `Bearer ${cp.token}`, host, origin: `http://127.0.0.1:${cp.port}`, "content-type": "application/json" },
      REJECT_BODY,
    );
    expect(post.headers["access-control-allow-origin"]).toBeUndefined();
  });
});

describe("decision request checks", () => {
  // scenario: decision-request-checks/foreign-or-missing-origin
  it("scenario: decision-request-checks/foreign-or-missing-origin answers 403 to a reject from a foreign or missing origin, and leaves run.json and events.jsonl unchanged", async () => {
    seed();
    const before = snap("wait");
    const path = "/api/runs/wait/reject";
    expect((await send("POST", path, { ...GOOD, origin: "http://attacker.example" }, REJECT_BODY)).status).toBe(403);
    expect((await send("POST", path, withoutKey(GOOD, "origin"), REJECT_BODY)).status).toBe(403);
    expect(snap("wait")).toEqual(before);
  });

  // scenario: decision-request-checks/wrong-content-type
  it("scenario: decision-request-checks/wrong-content-type answers 415 to a reject sent as text/plain and leaves the run unchanged", async () => {
    seed();
    const before = snap("wait");
    const r = await send("POST", "/api/runs/wait/reject", { ...GOOD, "content-type": "text/plain" }, REJECT_BODY);
    expect(r.status).toBe(415);
    expect(snap("wait")).toEqual(before);
  });

  // scenario: decision-request-checks/oversized-or-malformed-body
  it("scenario: decision-request-checks/oversized-or-malformed-body answers 400 to a body over 4096 bytes, a JSON array and invalid JSON, and leaves the run unchanged", async () => {
    seed();
    const before = snap("wait");
    const oversized = JSON.stringify({ name: "Ada", reason: "x".repeat(5000) });
    expect(Buffer.byteLength(oversized)).toBeGreaterThan(4096);
    for (const body of [oversized, "[1]", "{not json"]) {
      expect((await send("POST", "/api/runs/wait/reject", GOOD, body)).status).toBe(400);
    }
    expect(snap("wait")).toEqual(before);
  });

  // scenario: decision-request-checks/decision-without-token
  it("scenario: decision-request-checks/decision-without-token answers 401 to an approve with no Authorization header and leaves the run unchanged", async () => {
    seed();
    const before = snap("wait");
    const r = await send("POST", "/api/runs/wait/approve", withoutKey(GOOD, "authorization"), JSON.stringify({ name: "Ada" }));
    expect(r.status).toBe(401);
    expect(snap("wait")).toEqual(before);
  });
});

describe("run list API", () => {
  /** `a-done` is done with a pull request and one finished task; `b-wait` is awaiting a person. */
  function listSeed(): void {
    store = newStore();
    store.create("a-done", [{ id: "1.1", dependsOn: [] }]);
    store.patch("a-done", { idea: "add a thing" });
    store.move("a-done", "awaiting_plan_approval");
    store.move("a-done", "building");
    store.move("a-done", "shipping");
    store.move("a-done", "done");
    const done = store.load("a-done");
    store.save({ ...done, pullRequestUrl: "https://example.test/pr/1", tasks: done.tasks.map((t) => ({ ...t, status: "done" as const })) });
    store.create("b-wait", [{ id: "1.1", dependsOn: [] }]);
    store.patch("b-wait", { idea: "wait for a person" });
    store.move("b-wait", "awaiting_plan_approval");
    store.move("b-wait", "building");
    store.move("b-wait", "awaiting_human", { reason: "needs a decision", resumeTo: "building" });
  }

  const list = async () => JSON.parse((await send("GET", "/api/runs", AUTH)).text) as Record<string, unknown>[];
  const entry = (rows: Record<string, unknown>[], id: string) => rows.find((x) => x.id === id)!;

  // scenario: run-list-api/runs-listed
  it("scenario: run-list-api/runs-listed lists both runs oldest first, with what their run.json files say, and marks only the waiting run as waiting", async () => {
    listSeed();
    const r = await send("GET", "/api/runs", AUTH);
    expect(r.status).toBe(200);
    const rows = JSON.parse(r.text) as Record<string, unknown>[];
    expect(rows.map((x) => x.id)).toEqual(["a-done", "b-wait"]);

    const a = JSON.parse(readFileSync(runFiles(store, "a-done").run, "utf8")) as Record<string, unknown>;
    expect(rows[0]).toMatchObject({
      id: "a-done",
      state: "done",
      request: "add a thing",
      pullRequestUrl: a.pullRequestUrl,
      tasksDone: 1,
      tasksTotal: 1,
      createdAt: a.createdAt,
      updatedAt: a.updatedAt,
      waiting: false,
      driving: false,
    });
    expect(rows[0]!.reason).toBeUndefined();
    expect(rows[0]!.resumeTo).toBeUndefined();

    const b = JSON.parse(readFileSync(runFiles(store, "b-wait").run, "utf8")) as Record<string, unknown>;
    expect(rows[1]).toMatchObject({
      id: "b-wait",
      state: "awaiting_human",
      reason: "needs a decision",
      resumeTo: "building",
      request: "wait for a person",
      tasksDone: 0,
      tasksTotal: 1,
      createdAt: b.createdAt,
      updatedAt: b.updatedAt,
      waiting: true,
      driving: false,
    });
    expect(rows[1]!.pullRequestUrl).toBeUndefined();
  });

  // scenario: run-list-api/driven-run
  it("scenario: run-list-api/driven-run marks a run whose driver lock is held by a live process, and no other", async () => {
    listSeed();
    const release = acquireRunLock(store, "b-wait", "cli");
    try {
      const rows = await list();
      expect(entry(rows, "b-wait")).toMatchObject({ driving: true });
      expect(entry(rows, "a-done")).toMatchObject({ driving: false });
    } finally {
      release();
    }
  });

  // scenario: run-list-api/no-runs
  it("scenario: run-list-api/no-runs answers an empty JSON array with status 200 when the repository has no runs", async () => {
    store = newStore();
    const r = await send("GET", "/api/runs", AUTH);
    expect(r.status).toBe(200);
    expect(JSON.parse(r.text)).toEqual([]);
  });

  // scenario: run-list-api/finished-time-listed
  it("scenario: run-list-api/finished-time-listed gives a finished time only to the finished run, not to one whose finish was interrupted", async () => {
    store = newStore();
    toDone("a-finished");
    toDone("b-interrupted");
    toDone("c-unfinished");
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
    // Interrupted: the record was saved, but completedAt was never set.
    store.save({ ...store.load("b-interrupted"), finished: record("b-interrupted") });

    const rows = await list();
    expect(entry(rows, "a-finished")).toMatchObject({ finishedAt: completedAt });
    expect(entry(rows, "b-interrupted").finishedAt).toBeUndefined();
    expect(entry(rows, "c-unfinished").finishedAt).toBeUndefined();
  });
});

describe("dashboard-started processes", () => {
  const alive = (p: number) => {
    try {
      process.kill(p, 0);
      return true;
    } catch {
      return false;
    }
  };

  // scenario: dashboard-started-processes-end-with-the-server/shutdown-stops-children
  it("scenario: dashboard-started-processes-end-with-the-server/shutdown-stops-children stops the approved run's process when the server stops, and the run is no longer driven", async () => {
    seed();
    let pid: number | undefined;
    const launch = async (runId: string) => {
      const bg = await startBackground("sh", ["-c", "sleep 60 & wait"], { logFile: join(runFiles(store, runId).dir, "dashboard-resume.log") });
      pid = bg.pid;
      // The driver lock names the child, as a resumed run's own lock would.
      writeFileSync(join(store.dir(runId), "driver.lock"), JSON.stringify({ pid: bg.pid, startedAt: "2026-01-01T00:00:00Z", via: "dashboard" }));
      return bg;
    };
    const cp = await startControlPlane({ store, port: 0, launch } as never);
    try {
      const r = await wire(
        cp.port,
        "POST",
        "/api/runs/wait/approve",
        { authorization: `Bearer ${cp.token}`, host: `127.0.0.1:${cp.port}`, origin: `http://127.0.0.1:${cp.port}`, "content-type": "application/json" },
        JSON.stringify({ name: "Ada" }),
      );
      expect(r.status).toBe(200);
      expect(pid).toBeGreaterThan(0);
      expect(alive(pid!)).toBe(true);
    } finally {
      await cp.close();
    }
    for (let i = 0; i < 100 && alive(pid!); i++) await new Promise((resolve) => setTimeout(resolve, 50));
    expect(alive(pid!)).toBe(false);
    expect(isRunDriven(store, "wait")).toBe(false);
  });
});
