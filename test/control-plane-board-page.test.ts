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
const PORT = 43212;

let store: RunStore;

beforeEach(() => {
  const root = mkdtempSync(join(tmpdir(), "sf-cp-board-"));
  store = new RunStore(join(root, "runs"), () => new Date(Date.UTC(2026, 0, 1, 0, 0, 0)));
});

const get = (path: string): string => {
  const r = handle({ method: "GET", path, headers: { host: `127.0.0.1:${PORT}` } } as never, { store, token: TOKEN, port: PORT } as never) as unknown as {
    body: unknown;
  };
  return typeof r.body === "string" ? r.body : Buffer.isBuffer(r.body) ? r.body.toString("utf8") : "";
};

describe("board page", () => {
  // scenario: board-columns-by-run-state/columns-in-lifecycle-order, visual-design-and-accessibility/status-region
  it("lists the seven column names in lifecycle order", () => {
    const page = get("/");
    expect(page).toMatch(/role="status"/); // scenario: visual-design-and-accessibility/status-region
    let from = 0;
    for (const name of ["Planning", "Plan approval", "Building", "Needs you", "Shipping", "Done", "Failed"]) {
      const at = page.indexOf(name, from);
      expect(at, `column ${name} after position ${from}`).toBeGreaterThanOrEqual(0);
      from = at + name.length;
    }
  });

  // scenario: visual-design-and-accessibility/themes-and-motion
  it("has theme and motion rules and no external fonts or urls", () => {
    const page = get("/");
    expect(page).toContain("prefers-color-scheme");
    expect(page).toContain("prefers-reduced-motion");
    expect(page).not.toContain("@font-face");
    expect(page).not.toContain("url(");
  });

  // scenario: keyword-filter/filter-matches-request-text
  it("offers a Filter by keyword input", () => {
    expect(get("/")).toContain("Filter by keyword");
  });

  // scenario: detail-panel-navigation/escape-closes
  it("handles Escape in the script", () => {
    expect(get("/app.js")).toContain("Escape");
  });

  // scenario: refresh-keeps-context/polling-interval-kept
  it("schedules a refresh every 3000 milliseconds", () => {
    const js = get("/app.js");
    expect(js).toMatch(/setInterval\([\s\S]*3000/);
  });

  // scenario: read-only-control-plane/only-get-requests-from-the-dashboard, read-only-control-plane/dashboard-points-to-the-cli-for-decisions
  it("makes every request through one GET read helper with the bearer token", () => {
    const page = get("/");
    const js = get("/app.js");
    expect(page + js).not.toMatch(/<form/i);
    expect(page + js).not.toMatch(/["'](POST|PUT|DELETE|PATCH)["']/i);
    expect(page + js).not.toMatch(/method\s*:/);
    expect(page + js).not.toContain("XMLHttpRequest");
    expect(page + js).not.toContain("WebSocket");
    expect(js.match(/\bfetch\(/g) ?? []).toHaveLength(1);
    expect(js).toContain("Bearer");
    expect(page + js).toContain("software-factory approve");
    expect(page + js).toContain("software-factory reject");
    // the board and the panel read runs, the report and run details
    expect(js).toContain("/api/report");
    expect(js).toContain("/api/runs/");
  });

  // scenario: run-detail-panel/panel-content, run-detail-panel/run-disappears, detail-panel-sidebar/sidebar-fields
  it("builds the panel from the run API and the shared board logic", () => {
    const js = get("/app.js");
    expect(js).toContain("groupRuns");
    expect(js).toContain("parseFragment");
    expect(js).toContain("reportedCost");
    expect(js).toContain("could not be loaded");
    expect(js).toContain("—");
    expect(js).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(/);
  });
});
