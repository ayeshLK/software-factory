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
import { beforeEach, describe, expect, it } from "vitest";
import { handle } from "../src/control-plane/server.js";
import { RunStore } from "../src/run/store.js";

const TOKEN = "a".repeat(64);
const PORT = 43211;

let store: RunStore;

beforeEach(() => {
  const root = mkdtempSync(join(tmpdir(), "sf-cp-page-"));
  let tick = 0;
  store = new RunStore(join(root, "runs"), () => new Date(Date.UTC(2026, 0, 1, 0, tick++, 0)));
  store.create("run-secret-id-a", [{ id: "1.1", dependsOn: [] }]);
  store.patch("run-secret-id-a", { idea: "first request" });
  store.move("run-secret-id-a", "awaiting_plan_approval");
  store.move("run-secret-id-a", "building");
  store.move("run-secret-id-a", "awaiting_human", { reason: "needs a decision", resumeTo: "building" });
});

interface Res { status: number; headers: Record<string, string>; text: string }
const get = (path: string, headers: Record<string, string> = {}): Res => {
  const r = handle({ method: "GET", path, headers: { host: `127.0.0.1:${PORT}`, ...headers } } as never, { store, token: TOKEN, port: PORT } as never) as unknown as {
    status: number; headers: Record<string, string>; body: unknown;
  };
  const text = typeof r.body === "string" ? r.body : Buffer.isBuffer(r.body) ? r.body.toString("utf8") : "";
  return { status: r.status, headers: Object.fromEntries(Object.entries(r.headers ?? {}).map(([k, v]) => [k.toLowerCase(), String(v)])), text };
};

describe("self-contained dashboard", () => {
  // scenario: self-contained-dashboard/no-external-resources
  it("serves HTML with a strict CSP and no external URLs", () => {
    const page = get("/");
    expect(page.status).toBe(200);
    expect(page.headers["content-type"]).toMatch(/^text\/html/);
    const csp = page.headers["content-security-policy"] ?? "";
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("connect-src 'self'");
    expect(page.text).not.toMatch(/https?:\/\//);
    expect(page.text).toMatch(/<script[^>]*\ssrc="\/app\.js"/);
    expect(page.text).not.toMatch(/<script(?![^>]*\ssrc=)[^>]*>/); // no inline script
    expect(page.text).not.toMatch(/\son[a-z]+\s*=/i); // no inline handlers
  });

  // scenario: self-contained-dashboard/no-external-resources
  it("serves the script from the same server without external URLs", () => {
    const js = get("/app.js");
    expect(js.status).toBe(200);
    expect(js.headers["content-type"]).toMatch(/javascript/);
    expect(js.headers["content-security-policy"] ?? "").toContain("default-src 'self'");
    expect(js.text.length).toBeGreaterThan(0);
    expect(js.text).not.toMatch(/https?:\/\//);
  });

  // scenario: self-contained-dashboard/no-external-resources
  it("reads the token from the fragment, sends it as a bearer header and polls every 3 seconds", () => {
    const js = get("/app.js").text;
    expect(js).toContain("location.hash");
    expect(js).toContain("token=");
    expect(js).toContain("Authorization");
    expect(js).toContain("Bearer");
    expect(js).toContain("/api/runs");
    expect(js).toMatch(/setInterval|setTimeout/);
    expect(js).toMatch(/3000|3_000/);
    expect(js).toContain("textContent");
    expect(js).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(/);
  });

  // scenario: self-contained-dashboard/page-carries-no-data
  it("carries no run data and needs no token", () => {
    const page = get("/");
    expect(page.status).toBe(200);
    expect(page.text).not.toContain("run-secret-id-a");
    expect(page.text).not.toContain("first request");
    expect(page.text).not.toContain("needs a decision");
    expect(get("/app.js").text).not.toContain("run-secret-id-a");
  });
});

describe("read-only control plane dashboard", () => {
  // scenario: read-only-control-plane/dashboard-points-to-the-cli-for-decisions
  it("shows the approve and reject commands and sends only GET requests", () => {
    const all = get("/").text + "\n" + get("/app.js").text;
    expect(all).toContain("software-factory approve");
    expect(all).toContain("software-factory reject");
    expect(all).not.toMatch(/<form/i);
    expect(all).not.toMatch(/<button/i);
    expect(all).not.toMatch(/["'](POST|PUT|DELETE|PATCH)["']/i);
    expect(all).not.toMatch(/method\s*:/);
    expect(all).not.toContain("XMLHttpRequest");
    expect(all).not.toContain("WebSocket");
  });
});
