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

// The served dashboard for finishing runs: grey, labelled finished cards, the finish request in the script,
// and read-only serving of every GET endpoint for every run.

import { mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { handle } from "../src/control-plane/server.js";
import { RunStore } from "../src/run/store.js";
import { EventLog } from "../src/trace/log.js";
import { runFiles } from "../src/trace/paths.js";

const TOKEN = "a".repeat(64);
const PORT = 43231;
const FINISHED_AT = "2026-01-02T00:00:00.000Z";
const VERSIONS = { factory: "test" };

let store: RunStore;
let tick = 0;

interface Res {
  status: number;
  headers: Record<string, string>;
  text: string;
}

/** Serves one request through the same handler the dashboard uses. Anything that is not text comes back as its JSON. */
async function call(method: string, path: string, headers: Record<string, string> = {}): Promise<Res> {
  const r = (await handle(
    { method, path, headers: { host: `127.0.0.1:${PORT}`, ...headers } } as never,
    { store, token: TOKEN, port: PORT } as never,
  )) as unknown as { status: number; headers?: Record<string, unknown>; body: unknown };
  const body = r.body;
  const text = typeof body === "string" ? body : Buffer.isBuffer(body) ? body.toString("utf8") : body === undefined ? "" : JSON.stringify(body);
  const h = Object.fromEntries(Object.entries(r.headers ?? {}).map(([k, v]) => [k.toLowerCase(), String(v)]));
  return { status: r.status, headers: h, text };
}

const authed = (method: string, path: string): Promise<Res> => call(method, path, { authorization: `Bearer ${TOKEN}` });

/** Every file under a directory, with its bytes, so that any write, rename or new file shows up. */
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
  tick = 0;
  store = new RunStore(join(mkdtempSync(join(tmpdir(), "sf-cp-finish-dash-")), "runs"), () => new Date(Date.UTC(2026, 0, 1, 0, tick++, 0)));
});

const log = (id: string) => new EventLog(runFiles(store, id).events, id, VERSIONS);

describe("finished cards in the served dashboard", () => {
  // scenario: finished-cards/grey-and-labelled
  it("has the script mark a finished run's card and add the text Finished", async () => {
    const js = await call("GET", "/app.js");
    expect(js.status).toBe(200);
    expect(js.text).toContain("finishedAt");
    expect(js.text).toContain("Finished");
  });

  // scenario: finished-cards/grey-and-labelled
  it("styles marked cards in the theme's muted text colour, with a border and a background", async () => {
    const page = await call("GET", "/");
    expect(page.status).toBe(200);
    // Styles may be inline or linked from this server; both are read.
    const linked = [...page.text.matchAll(/<link[^>]*href="([^"]+)"/g)].map((m) => m[1]!);
    const css = [page.text, ...(await Promise.all(linked.map(async (href) => (await call("GET", href)).text)))].join("\n");

    // The theme defines a muted text colour variable, and the marked rules use it.
    expect(css).toMatch(/--[\w-]*muted[\w-]*\s*:/);
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1]!.trim(), body: m[2]! }));
    const marked = rules.filter((r) => /finished/i.test(r.selector));
    expect(marked.length, "a rule styles finished cards").toBeGreaterThan(0);
    const decl = marked.map((r) => r.body).join(";");
    expect(decl).toMatch(/color\s*:\s*var\(--[\w-]*muted[\w-]*\)/);
    expect(decl).toMatch(/border\s*:/);
    expect(decl).toMatch(/background(-color)?\s*:/);
  });
});

describe("the finish request from the dashboard", () => {
  // scenario: requests-that-read-change-nothing/only-decision-posts-from-the-dashboard
  it("posts to the finish path, and every POST is one of approve, reject or finish", async () => {
    const js = (await call("GET", "/app.js")).text;
    expect(js).toMatch(/\/finish\b/);

    const methods = [...js.matchAll(/method\s*:\s*["'`](\w+)["'`]/g)].map((m) => m[1]!.toUpperCase());
    expect(methods.every((m) => m === "GET" || m === "POST")).toBe(true);

    const posts = [...js.matchAll(/method\s*:\s*["'`]POST["'`]/g)];
    expect(posts.length).toBeGreaterThan(0);
    for (const post of posts) {
      const near = js.slice(Math.max(0, post.index! - 300), post.index! + 300);
      expect(near).toMatch(/approve|reject|finish/);
    }
  });
});

describe("serving changes nothing", () => {
  beforeEach(() => {
    // A done run with a pull request, a run waiting for a person, and a run still building, each with an event.
    store.create("run-done", [{ id: "1.1", dependsOn: [] }]);
    store.patch("run-done", { idea: "shipped request" });
    store.move("run-done", "awaiting_plan_approval");
    store.move("run-done", "building");
    store.move("run-done", "shipping");
    const d = store.load("run-done");
    store.save({
      ...d,
      calls: 4,
      pullRequestUrl: "https://example.test/pr/1",
      tasks: d.tasks.map((t) => ({ ...t, status: "done" as const, attempts: 1 })),
      // A finished run, so the reads below cover one: serving it must change nothing either.
      finished: {
        by: "Ada",
        via: "dashboard",
        at: FINISHED_AT,
        completedAt: FINISHED_AT,
        pullRequest: "none",
        branches: [{ name: "factory/run-done", commit: "0".repeat(40), ref: "refs/factory/finished/run-done" }],
        commits: [],
        diff: { files: 0, insertions: 0, deletions: 0 },
        removed: [],
        freedBytes: 0,
      },
    });
    store.move("run-done", "done");
    log("run-done").append({ type: "run.started" });

    store.create("run-waiting", [{ id: "1.1", dependsOn: [] }]);
    store.patch("run-waiting", { idea: "second request" });
    store.move("run-waiting", "awaiting_plan_approval");
    store.move("run-waiting", "building");
    store.move("run-waiting", "awaiting_human", { reason: "needs a decision", resumeTo: "building" });
    log("run-waiting").append({ type: "run.started" });

    store.create("run-building", [{ id: "1.1", dependsOn: [] }]);
    store.patch("run-building", { idea: "third request" });
    store.move("run-building", "awaiting_plan_approval");
    store.move("run-building", "building");
    log("run-building").append({ type: "run.started" });
  });

  // scenario: requests-that-read-change-nothing/serving-changes-nothing
  it("leaves every run.json and events.jsonl byte-for-byte unchanged and adds no file, for every GET endpoint of every run", async () => {
    const before = snapshot(store.root);
    expect(Object.keys(before).some((p) => p.endsWith("run.json"))).toBe(true);
    expect(Object.keys(before).some((p) => p.endsWith("events.jsonl"))).toBe(true);

    const paths = ["/", "/app.js", "/api/runs", "/api/report", "/api/whoami"];
    for (const id of store.list()) {
      paths.push(
        `/api/runs/${id}`,
        `/api/runs/${id}/events`,
        `/api/runs/${id}/plan`,
        `/api/runs/${id}/diff`,
        `/api/runs/${id}/evidence`,
        `/api/runs/${id}/log`,
      );
    }
    for (const path of paths) {
      for (const method of ["GET", "HEAD"]) {
        const r = await authed(method, path);
        expect(r.status, `${method} ${path}`).toBeLessThan(500);
      }
    }

    const after = snapshot(store.root);
    expect(Object.keys(after).sort()).toEqual(Object.keys(before).sort());
    expect(after).toEqual(before);
  });
});
