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
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startControlPlane } from "../src/control-plane/server.js";
import { startBackground } from "../src/platform/index.js";
import { isRunDriven } from "../src/run/lock.js";
import { RunStore } from "../src/run/store.js";
import { EventLog } from "../src/trace/log.js";
import { runFiles } from "../src/trace/paths.js";

let root: string;
let store: RunStore;
const closers: (() => Promise<void> | void)[] = [];

interface Res { status: number; headers: Record<string, string | string[] | undefined>; text: string }
const get = (port: number, path: string, headers: Record<string, string> = {}, method = "GET"): Promise<Res> =>
  new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path, method, headers }, (res) => {
      let text = "";
      res.on("data", (c) => (text += c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, text }));
    });
    req.on("error", reject);
    req.end();
  });

const start = async () => {
  const cp = await startControlPlane({ store, port: 0 });
  closers.push(() => cp.close());
  return cp;
};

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
  root = mkdtempSync(join(tmpdir(), "sf-cp-e2e-"));
  let tick = 0;
  store = new RunStore(join(root, "runs"), () => new Date(Date.UTC(2026, 0, 1, 0, tick++, 0)));
  store.create("run-a", [{ id: "1.1", dependsOn: [] }]);
  store.move("run-a", "awaiting_plan_approval");
  store.move("run-a", "building");
  store.move("run-a", "awaiting_human", { reason: "needs a decision", resumeTo: "building" });
  const log = new EventLog(runFiles(store, "run-a").events, "run-a", { factory: "test" });
  log.append({ type: "run.started" });
  log.append({ type: "gate", gate: "tests", ok: true, taskId: "1.1", attempt: 1, evidenceRef: "evidence/secret.txt" });
  mkdirSync(runFiles(store, "run-a").evidence, { recursive: true });
  writeFileSync(join(runFiles(store, "run-a").evidence, "secret.txt"), "EVIDENCE-SECRET");
});

afterEach(async () => {
  while (closers.length) await closers.pop()!();
});

describe("startControlPlane over a real loopback socket", () => {
  // existing behaviour: bound address and serve output
  it("returns a 127.0.0.1 url with the token in the fragment and answers requests", async () => {
    const cp = await start();
    expect(cp.port).toBeGreaterThan(0);
    expect(cp.url).toBe(`http://127.0.0.1:${cp.port}/#token=${cp.token}`);
    expect(cp.token.length).toBeGreaterThanOrEqual(43); // 32 bytes encoded
    const r = await get(cp.port, "/", { host: `127.0.0.1:${cp.port}` });
    expect(r.status).toBe(200);
  });

  // existing behaviour: token checks
  it("rejects missing, wrong and query-string tokens and accepts the bearer token", async () => {
    const cp = await start();
    const host = `127.0.0.1:${cp.port}`;
    const none = await get(cp.port, "/api/runs", { host });
    expect(none.status).toBe(401);
    expect(none.text).not.toContain("run-a");
    expect((await get(cp.port, "/api/runs", { host, authorization: "Bearer wrong" })).status).toBe(401);
    expect((await get(cp.port, `/api/runs?token=${cp.token}`, { host })).status).toBe(401);
    const ok = await get(cp.port, "/api/runs", { host, authorization: `Bearer ${cp.token}` });
    expect(ok.status).toBe(200);
    expect(JSON.parse(ok.text).map((r: { id: string }) => r.id)).toEqual(["run-a"]);
  });

  // existing behaviour: token differs between starts
  it("uses a different token for each start", async () => {
    const a = await start();
    const b = await start();
    expect(a.token).not.toBe(b.token);
    expect(a.port).not.toBe(b.port);
  });

  // scenario: request-restrictions/foreign-host-header, request-restrictions/mutating-method, request-restrictions/no-cors
  it("refuses a foreign Host and mutating methods and sends no CORS header", async () => {
    const cp = await start();
    const auth = { authorization: `Bearer ${cp.token}` };
    const foreign = await get(cp.port, "/api/runs", { ...auth, host: `attacker.example:${cp.port}` });
    expect(foreign.status).toBe(403);
    expect(foreign.text).not.toContain("run-a");
    const before = readFileSync(runFiles(store, "run-a").run, "utf8");
    const post = await get(cp.port, "/api/runs/run-a", { ...auth, host: `localhost:${cp.port}` }, "POST");
    expect(post.status).toBe(405);
    expect(readFileSync(runFiles(store, "run-a").run, "utf8")).toBe(before);
    const cors = await get(cp.port, "/api/runs", { ...auth, host: `127.0.0.1:${cp.port}`, origin: "http://evil.example" });
    expect(cors.status).toBe(200);
    expect(cors.headers["access-control-allow-origin"]).toBeUndefined();
  });

  // scenario: run-list-api/runs-listed, metadata-only/evidence-is-not-served
  it("serves run list, detail, events and refuses evidence", async () => {
    const cp = await start();
    const h = { host: `127.0.0.1:${cp.port}`, authorization: `Bearer ${cp.token}` };
    const list = JSON.parse((await get(cp.port, "/api/runs", h)).text);
    expect(list[0]).toMatchObject({ id: "run-a", state: "awaiting_human", reason: "needs a decision" });
    const detail = await get(cp.port, "/api/runs/run-a", h);
    expect(JSON.parse(detail.text)).toEqual(JSON.parse(readFileSync(runFiles(store, "run-a").run, "utf8")));
    const events = JSON.parse((await get(cp.port, "/api/runs/run-a/events", h)).text);
    expect(events).toHaveLength(2);
    const ev = await get(cp.port, "/api/runs/run-a/evidence/secret.txt", h);
    expect(ev.status).toBe(404);
    expect(ev.text).not.toContain("EVIDENCE-SECRET");
  });

  // existing behaviour: serving changes nothing
  it("leaves every file in the run store unchanged after hitting every endpoint", async () => {
    const cp = await start();
    const h = { host: `localhost:${cp.port}`, authorization: `Bearer ${cp.token}` };
    const before = snapshot(root);
    for (const p of ["/", "/app.js", "/api/runs", "/api/runs/run-a", "/api/runs/run-a/events", "/api/report", "/api/runs/nope", "/api/config"]) {
      await get(cp.port, p, h);
    }
    await get(cp.port, "/api/runs/run-a", h, "POST");
    expect(snapshot(root)).toEqual(before);
  });

  // existing behaviour: loopback only
  it("stops listening after close", async () => {
    const cp = await startControlPlane({ store, port: 0 });
    await cp.close();
    await expect(get(cp.port, "/", { host: `127.0.0.1:${cp.port}` })).rejects.toThrow();
  });
});

describe("dashboard-started processes", () => {
  it("close() stops a started child and its group // scenario: dashboard-started-processes-end-with-the-server/shutdown-stops-children", async () => {
    let pid: number | undefined;
    const launch = async (runId: string) => {
      const dir = runFiles(store, runId).dir;
      mkdirSync(dir, { recursive: true });
      const bg = await startBackground("sh", ["-c", "sleep 60 & wait"], { logFile: join(dir, "dashboard-resume.log") });
      pid = bg.pid;
      return bg;
    };
    const cp = await startControlPlane({ store, port: 0, launch } as never);
    closers.push(() => cp.close());
    const port = Number(new URL(cp.url).port);
    const token = new URL(cp.url).hash.replace("#token=", "");
    const status = await new Promise<number>((resolve, reject) => {
      const req = request(
        { host: "127.0.0.1", port, path: "/api/runs/run-a/approve", method: "POST", headers: { authorization: `Bearer ${token}`, origin: `http://127.0.0.1:${port}`, "content-type": "application/json" } },
        (r) => { r.resume(); r.on("end", () => resolve(r.statusCode ?? 0)); },
      );
      req.on("error", reject);
      req.end(JSON.stringify({ name: "Ada" }));
    });
    expect(status).toBe(200);
    expect(pid).toBeGreaterThan(0);
    const alive = (p: number) => { try { process.kill(p, 0); return true; } catch { return false; } };
    expect(alive(pid!)).toBe(true);
    await cp.close();
    for (let i = 0; i < 100 && alive(pid!); i++) await new Promise((r) => setTimeout(r, 50));
    expect(alive(pid!)).toBe(false);
    expect(isRunDriven(store, "run-a")).toBe(false);
  });
});
