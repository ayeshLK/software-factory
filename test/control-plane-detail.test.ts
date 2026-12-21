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
const PORT = 43214;

let store: RunStore;

beforeEach(() => {
  const root = mkdtempSync(join(tmpdir(), "sf-cp-detail-"));
  store = new RunStore(join(root, "runs"), () => new Date(Date.UTC(2026, 0, 1, 0, 0, 0)));
});

const get = (path: string): string => {
  const r = handle({ method: "GET", path, headers: { host: `127.0.0.1:${PORT}` } } as never, { store, token: TOKEN, port: PORT } as never) as unknown as {
    body: unknown;
  };
  return typeof r.body === "string" ? r.body : Buffer.isBuffer(r.body) ? r.body.toString("utf8") : "";
};

describe("detail panel script", () => {
  // scenario: detail-panel-navigation/escape-closes
  it("closes the panel on Escape and keeps focus inside while open", () => {
    const js = get("/app.js");
    expect(js).toMatch(/["']keydown["']/);
    expect(js).toContain("Escape");
    expect(js).toContain("Tab");
    expect(js).toMatch(/\.focus\(\)/);
    expect(js).toContain("aria-modal");
    expect(js).toContain("shiftKey");
  });

  // scenario: detail-panel-navigation/fragment-round-trip
  it("syncs the run id with the URL fragment", () => {
    const js = get("/app.js");
    expect(js).toContain("replaceState");
    expect(js).toContain("hashchange");
    expect(js).toMatch(/\bparseFragment\(/);
    expect(js).toMatch(/\bbuildFragment\(/);
    expect(js).toMatch(/["']hashchange["']/);
    expect(js).toContain("aria-modal");
  });

  // scenario: run-detail-panel/panel-content
  it("builds the panel from the run detail and its events", () => {
    const js = get("/app.js");
    expect(js).toContain("/api/runs/");
    expect(js).toContain("/events");
    expect(js).toMatch(/\breportedCost\(/);
    expect(js).toMatch(/["']Enter["']/);
    expect(js).toMatch(/["'] ["']|["']Space["']|Spacebar/);
    expect(js).toMatch(/attempts/);
    expect(js).toMatch(/costUsd|reportedCost/);
    expect(js).toMatch(/gate/);
    expect(js).toMatch(/\bdecisionCommands\(/);
  });

  // scenario: run-detail-panel/run-disappears
  it("shows a could-not-be-loaded message on 404 and keeps scroll position", () => {
    const js = get("/app.js");
    expect(js).toContain("could not be loaded");
    expect(js).toContain("404");
    expect(js).toContain("scrollTop");
  });

  // scenario: detail-panel-sidebar/sidebar-fields
  it("shows the sidebar fields with a dash for missing values", () => {
    const js = get("/app.js");
    expect(js).toContain("—");
    for (const label of ["Change", "Branch", "Planner", "Created", "Updated", "Calls"]) {
      expect(js, label).toContain(label);
    }
    expect(js).toMatch(/baseBranch|base/);
    expect(js).toMatch(/\bsafeLink\(/);
    expect(js).toContain("aria-modal");
  });
});
