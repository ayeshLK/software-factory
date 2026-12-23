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

import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { handle } from "../src/control-plane/server.js";
import { RunStore } from "../src/run/store.js";
import { EventLog } from "../src/trace/log.js";
import { readEvents } from "../src/trace/events.js";
import { runFiles } from "../src/trace/paths.js";
import { aggregate } from "../src/trace/report.js";

const TOKEN = "a".repeat(64);
const PORT = 43210;
const EVIDENCE_SECRET = "EVIDENCE-FILE-CONTENT-do-not-serve";

let root: string;
let store: RunStore;
let tick = 0;

const mk = (): RunStore => {
  root = mkdtempSync(join(tmpdir(), "sf-cp-"));
  tick = 0;
  return new RunStore(join(root, "runs"), () => new Date(Date.UTC(2026, 0, 1, 0, tick++, 0)));
};

const VERSIONS = { factory: "test" };
const log = (id: string) => new EventLog(runFiles(store, id).events, id, VERSIONS);

function seed() {
  store.create("run-a", [{ id: "1.1", dependsOn: [] }, { id: "1.2", dependsOn: ["1.1"] }]);
  store.patch("run-a", { idea: "first request" });
  store.move("run-a", "awaiting_plan_approval");
  store.move("run-a", "building");
  store.move("run-a", "shipping");
  const a = store.load("run-a");
  store.save({
    ...a,
    calls: 5,
    pullRequestUrl: "https://example.test/pr/1",
    tasks: a.tasks.map((t) => ({ ...t, status: "done" as const, attempts: 2 })),
  });
  store.move("run-a", "done");

  store.create("run-b", [{ id: "1.1", dependsOn: [] }]);
  store.patch("run-b", { idea: "second request" });
  store.move("run-b", "awaiting_plan_approval");
  store.move("run-b", "building");
  store.move("run-b", "awaiting_human", { reason: "needs a decision", resumeTo: "building" });

  log("run-a").append({ type: "run.started" });
  log("run-a").append({ type: "gate", gate: "tests", ok: false, taskId: "1.1", attempt: 1 });
  log("run-a").append({ type: "gate", gate: "tests", ok: true, taskId: "1.1", attempt: 2, evidenceRef: "evidence/secret.txt" });
  mkdirSync(runFiles(store, "run-a").evidence, { recursive: true });
  writeFileSync(join(runFiles(store, "run-a").evidence, "secret.txt"), EVIDENCE_SECRET);
}

interface Res { status: number; headers: Record<string, string>; text: string }
const call = (method: string, path: string, headers: Record<string, string> = {}): Res => {
  const r = handle({ method, path, headers } as never, { store, token: TOKEN, port: PORT } as never) as unknown as {
    status: number; headers: Record<string, string>; body: unknown;
  };
  const body = r.body;
  const text = typeof body === "string" ? body : Buffer.isBuffer(body) ? body.toString("utf8") : body === undefined ? "" : JSON.stringify(body);
  const h = Object.fromEntries(Object.entries(r.headers ?? {}).map(([k, v]) => [k.toLowerCase(), String(v)]));
  return { status: r.status, headers: h, text };
};
const authed = (path: string, extra: Record<string, string> = {}, method = "GET") =>
  call(method, path, { host: `127.0.0.1:${PORT}`, authorization: `Bearer ${TOKEN}`, ...extra });
const json = (r: Res) => JSON.parse(r.text);

function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else out[p] = readFileSync(p, "utf8");
    }
  };
  walk(dir);
  return out;
}

beforeEach(() => {
  store = mk();
  seed();
});

describe("access token", () => {
  it("answers 401 without run data when no Authorization header is sent", () => {
    const r = call("GET", "/api/runs", { host: `127.0.0.1:${PORT}` });
    expect(r.status).toBe(401);
    expect(r.text).not.toContain("run-a");
    expect(r.text).not.toContain("run-b");
  });

  it("answers 401 for a different bearer token", () => {
    const r = call("GET", "/api/runs", { host: `127.0.0.1:${PORT}`, authorization: `Bearer ${"b".repeat(64)}` });
    expect(r.status).toBe(401);
    expect(r.text).not.toContain("run-a");
  });

  it("does not accept the token in the query string", () => {
    const r = call("GET", `/api/runs?token=${TOKEN}`, { host: `127.0.0.1:${PORT}` });
    expect(r.status).toBe(401);
    expect(r.text).not.toContain("run-a");
  });
});

describe("request restrictions", () => {
  // scenario: request-restrictions/foreign-host-header
  it("refuses a foreign Host header with 403 and no run data", () => {
    const r = authed("/api/runs", { host: `attacker.example:${PORT}` });
    expect(r.status).toBe(403);
    expect(r.text).not.toContain("run-a");
  });

  it("accepts localhost:<port> and refuses a wrong port", () => {
    expect(authed("/api/runs", { host: `localhost:${PORT}` }).status).toBe(200);
    expect(authed("/api/runs", { host: `127.0.0.1:${PORT + 1}` }).status).toBe(403);
  });

  // scenario: request-restrictions/mutating-method
  it("answers 405 to POST and leaves run.json unchanged", () => {
    const file = runFiles(store, "run-a").run;
    const before = readFileSync(file, "utf8");
    for (const m of ["POST", "PUT", "DELETE", "PATCH"]) {
      expect(authed("/api/runs/run-a", {}, m).status).toBe(405);
    }
    expect(readFileSync(file, "utf8")).toBe(before);
  });

  it("allows HEAD", () => {
    expect(authed("/api/runs", {}, "HEAD").status).toBe(200);
  });

  // scenario: request-restrictions/no-cors
  it("sends no Access-Control-Allow-Origin header, and the hardening headers", () => {
    for (const r of [authed("/api/runs", { origin: "http://evil.example" }), call("GET", "/api/runs", { host: `127.0.0.1:${PORT}`, origin: "http://evil.example" })]) {
      expect(Object.keys(r.headers).filter((k) => k.startsWith("access-control-"))).toEqual([]);
      expect(r.headers["cache-control"]).toBe("no-store");
      expect(r.headers["x-content-type-options"]).toBe("nosniff");
      expect(r.headers["referrer-policy"]).toBe("no-referrer");
    }
  });
});

describe("run list API", () => {
  // scenario: run-list-api/runs-listed
  it("lists runs oldest first, matching run.json", () => {
    const r = authed("/api/runs");
    expect(r.status).toBe(200);
    const list = json(r) as Record<string, unknown>[];
    expect(list.map((x) => x.id)).toEqual(["run-a", "run-b"]);
    const a = store.load("run-a");
    const b = store.load("run-b");
    expect(list[0]).toMatchObject({ id: "run-a", state: "done", request: "first request", tasksDone: 2, tasksTotal: 2, calls: 5, pullRequestUrl: "https://example.test/pr/1", createdAt: a.createdAt, updatedAt: a.updatedAt, waiting: false });
    expect(list[1]).toMatchObject({ id: "run-b", state: "awaiting_human", reason: "needs a decision", tasksDone: 0, tasksTotal: 1, createdAt: b.createdAt, waiting: true });
    expect(list.filter((x) => x.waiting === true)).toHaveLength(1);
  });

  // scenario: run-list-api/no-runs
  it("returns an empty array with 200 when there are no runs", () => {
    store = mk();
    const r = authed("/api/runs");
    expect(r.status).toBe(200);
    expect(json(r)).toEqual([]);
  });
});

describe("run detail API", () => {
  it("returns the persisted run including tasks", () => {
    const r = authed("/api/runs/run-a");
    expect(r.status).toBe(200);
    expect(json(r)).toEqual(JSON.parse(readFileSync(runFiles(store, "run-a").run, "utf8")));
    expect(json(r).tasks.map((t: { id: string; status: string; attempts: number }) => [t.id, t.status, t.attempts])).toEqual([["1.1", "done", 2], ["1.2", "done", 2]]);
  });

  it("returns the trace events in order", () => {
    const r = authed("/api/runs/run-a/events");
    expect(r.status).toBe(200);
    const events = json(r) as { seq: number; type: string }[];
    expect(events).toHaveLength(3);
    expect(events.map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(events).toEqual(readEvents(runFiles(store, "run-a").events));
  });

  it("returns an empty array for a run without a trace", () => {
    expect(json(authed("/api/runs/run-b/events"))).toEqual([]);
  });

  it("answers 404 for an unknown run", () => {
    expect(authed("/api/runs/does-not-exist").status).toBe(404);
    expect(authed("/api/runs/does-not-exist/events").status).toBe(404);
  });

  it("answers 404 for a traversal id and serves no outside file", () => {
    const outside = join(root, "outside");
    mkdirSync(join(outside), { recursive: true });
    writeFileSync(join(outside, "events.jsonl"), "SHOULD-NOT-BE-READ\n");
    for (const p of ["/api/runs/..%2F..%2Fetc/events", "/api/runs/../../etc/events", "/api/runs/..%2Foutside/events", "/api/runs/..", "/api/runs/%2e%2e/events"]) {
      const r = authed(p);
      expect(r.status).toBe(404);
      expect(r.text).not.toContain("SHOULD-NOT-BE-READ");
      expect(r.text).not.toContain("root:");
    }
  });
});

describe("aggregate report API", () => {
  it("returns the figures that report --all computes", () => {
    const r = authed("/api/report");
    expect(r.status).toBe(200);
    const expected = aggregate(store.list().map((id) => ({ id, events: readEvents(runFiles(store, id).events) })));
    expect(json(r)).toEqual(JSON.parse(JSON.stringify(expected)));
    expect(json(r).runs).toBe(2);
  });
});

describe("metadata only", () => {
  // scenario: metadata-only/evidence-is-not-served
  it("does not serve evidence files", () => {
    for (const p of ["/api/runs/run-a/evidence/secret.txt", "/api/runs/run-a/evidence", "/api/runs/run-a/plan", "/api/runs/run-a/diff"]) {
      const r = authed(p);
      expect(r.status).toBe(404);
      expect(r.text).not.toContain(EVIDENCE_SECRET);
    }
    expect(authed("/api/runs/run-a/events").text).not.toContain(EVIDENCE_SECRET);
  });

  // scenario: metadata-only/process-log-is-not-served
  it("does not serve the log of a process the dashboard started", () => {
    const LOG_SECRET = "log-secret-4f1c";
    writeFileSync(join(runFiles(store, "run-a").dir, "dashboard-resume.log"), `Resuming run "run-a"\n${LOG_SECRET}\n`);
    for (const p of ["/api/runs/run-a/log", "/api/runs/run-a/dashboard-resume.log", "/api/runs/run-a/logs"]) {
      const r = authed(p);
      expect(r.status, p).toBe(404);
      expect(r.text, p).not.toContain(LOG_SECRET);
    }
    expect(authed("/api/runs/run-a").text).not.toContain(LOG_SECRET);
    expect(authed("/api/runs/run-a/events").text).not.toContain(LOG_SECRET);
  });

  // scenario: metadata-only/unknown-api-path
  it("answers 404 for any other API path", () => {
    for (const p of ["/api/config", "/api/env", "/api", "/api/"]) expect(authed(p).status).toBe(404);
  });
});

describe("read-only control plane", () => {
  // scenario: requests-that-read-change-nothing/serving-changes-nothing
  it("leaves every file in the run store untouched and adds none", () => {
    const before = snapshot(store.root);
    for (const id of store.list()) {
      authed(`/api/runs/${id}`);
      authed(`/api/runs/${id}/events`);
    }
    authed("/api/runs");
    authed("/api/report");
    authed("/api/config");
    authed("/api/runs/nope");
    const after = snapshot(store.root);
    expect(after).toEqual(before);
    expect(Object.keys(after).length).toBeGreaterThan(0);
  });
});
