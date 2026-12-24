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

import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { handle, safeJson } from "../src/control-plane/server.js";
import { acquireRunLock } from "../src/run/lock.js";
import { RunStore } from "../src/run/store.js";
import { readEvents } from "../src/trace/events.js";
import { runFiles } from "../src/trace/paths.js";

const TOKEN = "a".repeat(64);
const PORT = 43211;
const ORIGIN = `http://127.0.0.1:${PORT}`;

let store: RunStore;
let tick = 0;

function seed() {
  store = new RunStore(join(mkdtempSync(join(tmpdir(), "sf-cpd-")), "runs"), () => new Date(Date.UTC(2026, 0, 1, 0, tick++, 0)));
  const waiting = (id: string, resumeTo: "building" | "shipping") => {
    store.create(id, [{ id: "1.1", dependsOn: [] }]);
    store.patch(id, { idea: `request ${id}` });
    store.move(id, "awaiting_plan_approval");
    store.move(id, "building");
    if (resumeTo === "shipping") store.move(id, "shipping");
    store.move(id, "awaiting_human", { reason: "needs a decision", resumeTo });
  };
  waiting("wait", "building");
  waiting("ship", "shipping");
  store.create("busy", [{ id: "1.1", dependsOn: [] }]);
  store.move("busy", "awaiting_plan_approval");
  store.move("busy", "building");
}

interface Res { status: number; headers: Record<string, string>; text: string }
const send = async (method: string, path: string, headers: Record<string, string>, body?: string): Promise<Res> => {
  const r = (await handle({ method, path, headers, body } as never, { store, token: TOKEN, port: PORT } as never)) as unknown as {
    status: number; headers: Record<string, string>; body: unknown;
  };
  const b = r.body;
  const text = typeof b === "string" ? b : Buffer.isBuffer(b) ? b.toString("utf8") : b === undefined ? "" : JSON.stringify(b);
  return { status: r.status, headers: Object.fromEntries(Object.entries(r.headers ?? {}).map(([k, v]) => [k.toLowerCase(), String(v)])), text };
};
const GOOD = { host: `127.0.0.1:${PORT}`, authorization: `Bearer ${TOKEN}`, origin: ORIGIN, "content-type": "application/json" };
const post = (path: string, body: unknown, extra: Record<string, string> = {}) =>
  send("POST", path, { ...GOOD, ...extra }, typeof body === "string" ? body : JSON.stringify(body));
const runJson = (id: string) => readFileSync(runFiles(store, id).run, "utf8");
const eventsText = (id: string) => (existsSync(runFiles(store, id).events) ? readFileSync(runFiles(store, id).events, "utf8") : "");
const state = (id: string) => ({ run: runJson(id), events: eventsText(id) });

beforeEach(seed);

describe("request restrictions on decision paths", () => {
  it("scenario: request-restrictions/foreign-host-header refuses a foreign Host on POST", async () => {
    const before = state("wait");
    const r = await post("/api/runs/wait/reject", { name: "Ada" }, { host: `attacker.example:${PORT}` });
    expect(r.status).toBe(403);
    expect(r.text).not.toContain("wait");
    expect(state("wait")).toEqual(before);
  });

  it("scenario: request-restrictions/mutating-method POST on a run path is 405", async () => {
    const before = runJson("wait");
    expect((await post("/api/runs/wait", { name: "Ada" })).status).toBe(405);
    expect(runJson("wait")).toBe(before);
    expect((await send("GET", "/api/whoami", GOOD)).status).toBe(200);
  });

  it("scenario: request-restrictions/wrong-method-on-a-decision-path is 405", async () => {
    const before = state("wait");
    expect((await send("GET", "/api/runs/wait/approve", GOOD)).status).toBe(405);
    expect((await send("DELETE", "/api/runs/wait/reject", GOOD)).status).toBe(405);
    expect((await send("PUT", "/api/runs/wait/reject", GOOD, "{}")).status).toBe(405);
    expect(state("wait")).toEqual(before);
  });

  it("scenario: request-restrictions/no-cors sends no Access-Control-Allow-Origin", async () => {
    const g = await send("GET", "/api/runs", { ...GOOD, origin: "http://evil.example" });
    const p = await post("/api/runs/wait/reject", { name: "Ada" });
    const bad = await post("/api/runs/wait/reject", { name: "Ada" }, { origin: "http://evil.example" });
    expect(p.status).toBe(200);
    for (const r of [g, p, bad]) expect(Object.keys(r.headers).filter((k) => k.startsWith("access-control-"))).toEqual([]);
  });
});

describe("decision request checks", () => {
  it("scenario: decision-request-checks/foreign-or-missing-origin is 403 and changes nothing", async () => {
    const before = state("wait");
    expect((await post("/api/runs/wait/reject", { name: "Ada" }, { origin: "http://attacker.example" })).status).toBe(403);
    const { origin: _o, ...noOrigin } = GOOD;
    expect((await send("POST", "/api/runs/wait/reject", noOrigin, JSON.stringify({ name: "Ada" }))).status).toBe(403);
    expect((await post("/api/runs/wait/reject", { name: "Ada" }, { origin: `http://localhost:${PORT + 1}` })).status).toBe(403);
    expect(state("wait")).toEqual(before);
  });

  it("scenario: decision-request-checks/wrong-content-type is 415", async () => {
    const before = state("wait");
    expect((await post("/api/runs/wait/reject", { name: "Ada" }, { "content-type": "text/plain" })).status).toBe(415);
    expect(state("wait")).toEqual(before);
  });

  it("scenario: decision-request-checks/oversized-or-malformed-body is 400", async () => {
    const before = state("wait");
    expect((await post("/api/runs/wait/reject", JSON.stringify({ name: "Ada", reason: "x".repeat(5000) }))).status).toBe(400);
    expect((await post("/api/runs/wait/reject", "[1]")).status).toBe(400);
    expect((await post("/api/runs/wait/reject", "{not json")).status).toBe(400);
    expect(state("wait")).toEqual(before);
  });

  it("scenario: decision-request-checks/decision-without-token is 401", async () => {
    const before = state("wait");
    const { authorization: _a, ...noAuth } = GOOD;
    expect((await send("POST", "/api/runs/wait/approve", noAuth, JSON.stringify({ name: "Ada" }))).status).toBe(401);
    expect(state("wait")).toEqual(before);
  });
});

describe("decision endpoints", () => {
  it("scenario: decision-endpoints/reject-from-the-dashboard fails the run and records the decision", async () => {
    const branch = (JSON.parse(runJson("wait")) as { branch?: string }).branch;
    const r = await post("/api/runs/wait/reject", { name: "Ada", reason: "not needed" });
    expect(r.status).toBe(200);
    expect(JSON.parse(r.text)).toMatchObject({ id: "wait", state: "failed" });
    const run = JSON.parse(runJson("wait")) as { state: string; reason: string; branch?: string };
    expect(run.state).toBe("failed");
    expect(run.reason).toBe("rejected by a person: not needed");
    expect(run.branch).toBe(branch);
  });

  it("scenario: needs-you-decisions-recorded/dashboard-rejection-recorded keeps the reason out of the trace", async () => {
    const r = await post("/api/runs/wait/reject", { name: "Grace", reason: "secret detail" });
    expect(r.status).toBe(200);
    const decisions = readEvents(runFiles(store, "wait").events).filter((e) => e.type === "approval" && e.gate === "human");
    expect(decisions).toHaveLength(1);
    expect(decisions[0]).toMatchObject({ ok: false, data: { by: "Grace", via: "dashboard" } });
    expect(eventsText("wait")).not.toContain("secret detail");
  });

  it("scenario: decision-endpoints/reject-without-a-reason", async () => {
    expect((await post("/api/runs/wait/reject", { name: "Ada" })).status).toBe(200);
    expect(JSON.parse(runJson("wait")).reason).toBe("rejected by a person: no reason given");
  });

  it("scenario: decision-endpoints/blank-name is 400 and changes nothing", async () => {
    const before = state("wait");
    expect((await post("/api/runs/wait/approve", { name: "   " })).status).toBe(400);
    expect((await post("/api/runs/wait/reject", { name: "   " })).status).toBe(400);
    expect((await post("/api/runs/wait/reject", {})).status).toBe(400);
    expect((await post("/api/runs/wait/reject", { name: "n".repeat(101) })).status).toBe(400);
    expect((await post("/api/runs/wait/reject", { name: "Ada", reason: "r".repeat(501) })).status).toBe(400);
    expect(state("wait")).toEqual(before);
  });

  it("scenario: decision-endpoints/unknown-run is 404", async () => {
    expect((await post("/api/runs/does-not-exist/approve", { name: "Ada" })).status).toBe(404);
    expect((await post("/api/runs/does-not-exist/reject", { name: "Ada" })).status).toBe(404);
    expect((await post("/api/runs/..%2F..%2Fetc/reject", { name: "Ada" })).status).toBe(404);
  });
});

describe("decision refusals", () => {
  it("scenario: decision-refusals/run-not-waiting is 409", async () => {
    const before = state("busy");
    expect((await post("/api/runs/busy/approve", { name: "Ada" })).status).toBe(409);
    expect((await post("/api/runs/busy/reject", { name: "Ada" })).status).toBe(409);
    expect(state("busy")).toEqual(before);
  });

  it("scenario: decision-refusals/ship-approval-stays-in-the-terminal is 409", async () => {
    const before = state("ship");
    expect((await post("/api/runs/ship/approve", { name: "Ada" })).status).toBe(409);
    expect((await post("/api/runs/ship/reject", { name: "Ada" })).status).toBe(409);
    expect(state("ship")).toEqual(before);
  });

  it("scenario: decision-refusals/already-driven is 409 saying the run is already running", async () => {
    const release = acquireRunLock(store, "wait", "cli");
    try {
      const before = state("wait");
      const r = await post("/api/runs/wait/approve", { name: "Ada" });
      expect(r.status).toBe(409);
      expect(r.text).toMatch(/already running/);
      expect((await post("/api/runs/wait/reject", { name: "Ada" })).status).toBe(409);
      expect(state("wait")).toEqual(before);
    } finally {
      release();
    }
  });
});

describe("whoami and summaries", () => {
  it("scenario: metadata-only/who-am-i returns only the OS user name", async () => {
    const r = await send("GET", "/api/whoami", GOOD);
    expect(r.status).toBe(200);
    expect(JSON.parse(r.text)).toEqual({ name: userInfo().username });
  });

  it("scenario: run-list-api/runs-listed carries resumeTo and driving=false", async () => {
    const list = JSON.parse((await send("GET", "/api/runs", GOOD)).text) as Record<string, unknown>[];
    const w = list.find((x) => x.id === "wait")!;
    expect(w).toMatchObject({ waiting: true, resumeTo: "building", reason: "needs a decision", driving: false });
    expect(list.find((x) => x.id === "ship")).toMatchObject({ resumeTo: "shipping", driving: false });
    expect(list.find((x) => x.id === "busy")!.resumeTo).toBeUndefined();
    expect(list.find((x) => x.id === "busy")).toMatchObject({ waiting: false, driving: false });
  });

  it("scenario: run-list-api/driven-run marks a run whose lock is held", async () => {
    const release = acquireRunLock(store, "wait", "cli");
    try {
      const list = JSON.parse((await send("GET", "/api/runs", GOOD)).text) as Record<string, unknown>[];
      expect(list.find((x) => x.id === "wait")!.driving).toBe(true);
      expect(list.find((x) => x.id === "ship")!.driving).toBe(false);
    } finally {
      release();
    }
  });

  it("scenario: requests-that-read-change-nothing/serving-changes-nothing for GET and refused POSTs", async () => {
    const before = { w: state("wait"), s: state("ship"), b: state("busy") };
    expect((await send("GET", "/api/whoami", GOOD)).status).toBe(200);
    await send("GET", "/api/runs", GOOD);
    await send("HEAD", "/api/runs/wait", GOOD);
    await send("GET", "/api/runs/wait/approve", GOOD);
    await post("/api/runs/busy/approve", { name: "Ada" });
    expect({ w: state("wait"), s: state("ship"), b: state("busy") }).toEqual(before);
  });
});

describe("JSON served by the dashboard", () => {
  const get = (path: string) => send("GET", path, { host: GOOD.host, authorization: GOOD.authorization });

  it("writes markup characters as escapes in what a person posted, and the value still round-trips", async () => {
    const reason = "<img src=x onerror=alert(1)> & </script> \u2028 \u2029";
    const posted = await post("/api/runs/wait/reject", { name: "Ada <b>", reason });
    expect(posted.status).toBe(200);
    expect(posted.text).not.toMatch(/[<>&\u2028\u2029]/);
    for (const path of ["/api/runs/wait", "/api/runs/wait/events", "/api/runs", "/api/runs/nope"]) {
      expect((await get(path)).text, path).not.toMatch(/[<>&\u2028\u2029]/);
    }
    expect(JSON.parse((await get("/api/runs/wait")).text).reason).toContain(reason);
    expect(JSON.parse((await get("/api/runs/wait/events")).text).some((e: { data?: { by?: string } }) => e.data?.by === "Ada <b>")).toBe(true);
  });

  it("changes nothing else about the JSON", () => {
    const value = { a: [1, "x", null, true], b: { c: "plain \"quoted\" text \n" } };
    expect(safeJson(value)).toBe(JSON.stringify(value));
    expect(JSON.parse(safeJson({ s: "<&>\u2028" }))).toEqual({ s: "<&>\u2028" });
  });
});
