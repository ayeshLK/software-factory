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
const PORT = 43213;

let store: RunStore;

beforeEach(() => {
  const root = mkdtempSync(join(tmpdir(), "sf-cp-ui-"));
  store = new RunStore(join(root, "runs"), () => new Date(Date.UTC(2026, 0, 1, 0, 0, 0)));
});

const get = (path: string): string => {
  const r = handle({ method: "GET", path, headers: { host: `127.0.0.1:${PORT}` } } as never, { store, token: TOKEN, port: PORT } as never) as unknown as {
    body: unknown;
  };
  return typeof r.body === "string" ? r.body : Buffer.isBuffer(r.body) ? r.body.toString("utf8") : "";
};

/** Body of the first brace-balanced block after `from`. */
const blockAfter = (src: string, from: number): string => {
  const open = src.indexOf("{", from);
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}" && --depth === 0) return src.slice(open, i + 1);
  }
  return "";
};

describe("board script: cards and DOM construction", () => {
  // scenario: run-cards/progress-text, run-cards/no-tasks-yet, run-cards/title-fallback, run-cards/unsafe-pull-request-url, run-cards/relative-time
  it("renders cards with the shared logic, using only safe DOM APIs", () => {
    const js = get("/app.js");
    for (const fn of ["groupRuns", "progress", "runTitle", "relativeTime", "safeLink"]) {
      expect(js, `${fn} is called by the UI`).toMatch(new RegExp(`\\b${fn}\\(`));
    }
    expect(js).toContain("createElement");
    expect(js).toContain("createElementNS");
    expect(js).toContain("textContent");
    expect(js).toContain("tabindex");
    expect(js).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(/);
  });

  // scenario: decisions-highlighted/commands-for-a-waiting-run, decisions-highlighted/shell-quoting
  it("renders approve and reject commands with type=button copy buttons", () => {
    const js = get("/app.js");
    expect(js).toMatch(/\bdecisionCommands\(/);
    expect(js).toMatch(/createElement\(\s*["']button["']\s*\)/);
    expect(js).toMatch(/["']type["']\s*,\s*["']button["']|\.type\s*=\s*["']button["']/);
    expect(js).toContain("clipboard");
    expect(js).toMatch(/select/i); // select-text fallback
  });

  // scenario: keyword-filter/filter-matches-request-text, keyword-filter/empty-filter
  it("applies the keyword filter to cards and column counts", () => {
    const js = get("/app.js");
    expect(js).toMatch(/\bmatchesFilter\(/);
    expect(js).toMatch(/["']input["']/); // the filter input is listened to
  });

  // scenario: summary-strip/no-finished-work
  it("fills the summary strip from the runs and the report, with n/a as fallback", () => {
    const js = get("/app.js");
    expect(js).toMatch(/\bsummary\(/);
    expect(js).toContain("/api/report");
    expect(js).toContain("n/a");
  });

  // scenario: refresh-keeps-context/polling-interval-kept
  it("refreshes every 3000 ms", () => {
    expect(get("/app.js")).toMatch(/setInterval\([\s\S]*3000/);
  });
});

describe("read-only dashboard with buttons", () => {
  // scenario: read-only-control-plane/only-get-requests-from-the-dashboard, read-only-control-plane/dashboard-points-to-the-cli-for-decisions
  it("allows buttons but no form, non-GET method, XHR or WebSocket", () => {
    const page = get("/");
    const js = get("/app.js");
    const all = page + "\n" + js;
    expect(all).not.toMatch(/<form/i);
    expect(all).not.toMatch(/["'](POST|PUT|DELETE|PATCH)["']/i);
    expect(all).not.toMatch(/method\s*:/);
    expect(all).not.toContain("XMLHttpRequest");
    expect(all).not.toContain("WebSocket");
    expect(all).toContain("software-factory approve");
    expect(all).toContain("software-factory reject");
    // buttons exist and are plain buttons (never submit)
    expect(js).toMatch(/createElement\(\s*["']button["']\s*\)/);
    expect(page).not.toMatch(/<button(?![^>]*type="button")/i);
  });

  // scenario: read-only-control-plane/only-get-requests-from-the-dashboard
  it("uses fetch only inside the read helper, which sends the bearer token", () => {
    const js = get("/app.js");
    expect(js.match(/\bfetch\(/g) ?? []).toHaveLength(1);
    const def = js.search(/function\s+read\s*\(|(?:const|let|var)\s+read\s*=/);
    expect(def, "a read helper is defined").toBeGreaterThanOrEqual(0);
    const body = blockAfter(js, def);
    expect(body).toMatch(/\bfetch\(/);
    expect(body).toContain("Authorization");
    expect(body).toContain("Bearer");
  });
});
