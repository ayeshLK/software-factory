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

import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { boardLogic } from "../src/control-plane/board.js";

/* eslint-disable @typescript-eslint/no-explicit-any */
const L: any = runInNewContext(
  `${boardLogic}\n;({ COLUMNS, columnFor, groupRuns, matchesFilter, progress, relativeTime, runTitle, decisionCommands, safeLink, summary, parseFragment, buildFragment, reportedCost })`,
  {},
);

const STATES = ["planning", "awaiting_plan_approval", "building", "awaiting_human", "shipping", "done", "failed"];

const run = (o: Record<string, unknown>): any => ({
  id: "r",
  state: "building",
  request: "",
  reason: "",
  tasksDone: 0,
  tasksTotal: 0,
  calls: 0,
  createdAt: "2026-01-01T09:00:00.000Z",
  updatedAt: "2026-01-01T10:00:00.000Z",
  ...o,
});

/** Run ids in a column, whatever shape the grouping uses (object, Map or list of columns). */
const idsIn = (grouped: any, key: string): string[] => {
  let col: any;
  if (grouped instanceof Map) col = grouped.get(key);
  else if (Array.isArray(grouped)) col = grouped.find((c: any) => c.key === key);
  else col = grouped[key];
  const list: any[] = Array.isArray(col) ? col : (col?.runs ?? col?.items ?? []);
  return list.map((r: any) => r.id);
};

const strings = (v: any): string[] =>
  typeof v === "string" ? [v] : v && typeof v === "object" ? Object.values(v).flatMap(strings) : [];

describe("board columns", () => {
  // scenario: board-columns-by-run-state/columns-in-lifecycle-order
  it("defines seven columns in lifecycle order", () => {
    const cols: any[] = Array.from(L.COLUMNS);
    expect(cols.map((c) => c.key)).toEqual(STATES);
    expect(cols.map((c) => c.name)).toEqual(["Planning", "Plan approval", "Building", "Needs you", "Shipping", "Done", "Failed"]);
    for (const s of STATES) expect(L.columnFor(s)).toBeTruthy();
  });

  // scenario: board-columns-by-run-state/runs-placed-by-state
  it("places each run only in the column for its state", () => {
    const runs = [
      run({ id: "a", state: "planning" }),
      run({ id: "b", state: "building" }),
      run({ id: "c", state: "awaiting_human" }),
      run({ id: "d", state: "done" }),
    ];
    const g = L.groupRuns(runs);
    expect(idsIn(g, "planning")).toEqual(["a"]);
    expect(idsIn(g, "building")).toEqual(["b"]);
    expect(idsIn(g, "awaiting_human")).toEqual(["c"]);
    expect(idsIn(g, "done")).toEqual(["d"]);
    for (const k of ["awaiting_plan_approval", "shipping", "failed"]) expect(idsIn(g, k)).toHaveLength(0);
  });

  // scenario: board-columns-by-run-state/unknown-state
  it("drops runs with an unknown state and groups the rest", () => {
    const g = L.groupRuns([run({ id: "a", state: "building" }), run({ id: "x", state: "mystery" })]);
    expect(idsIn(g, "building")).toEqual(["a"]);
    const all = STATES.flatMap((k) => idsIn(g, k));
    expect(all).toEqual(["a"]);
  });
});

describe("card ordering", () => {
  // scenario: card-ordering-within-a-column/newest-first
  it("orders newest update first, ties by id", () => {
    const g = L.groupRuns([
      run({ id: "old", updatedAt: "2026-01-01T10:00:00.000Z" }),
      run({ id: "new", updatedAt: "2026-01-01T11:00:00.000Z" }),
      run({ id: "tie-b", updatedAt: "2026-01-01T09:00:00.000Z" }),
      run({ id: "tie-a", updatedAt: "2026-01-01T09:00:00.000Z" }),
    ]);
    expect(idsIn(g, "building")).toEqual(["new", "old", "tie-a", "tie-b"]);
  });
});

describe("run cards", () => {
  // scenario: run-cards/progress-text
  it("reports progress as done / total · percent", () => {
    const p = L.progress(3, 6);
    expect(p.text).toBe("3 / 6 · 50%");
    expect(p.ratio).toBeCloseTo(0.5);
  });

  // scenario: run-cards/no-tasks-yet
  it("is safe with zero tasks", () => {
    const p = L.progress(0, 0);
    expect(p.text).not.toMatch(/NaN|Infinity/);
    expect(p.text).toContain("0");
    expect(p.ratio).toBe(0);
  });

  // scenario: run-cards/title-fallback
  it("falls back to the run id when the request is empty", () => {
    expect(L.runTitle(run({ id: "run-9", request: "" }))).toBe("run-9");
    expect(L.runTitle(run({ id: "run-9", request: "Add login" }))).toBe("Add login");
  });

  // scenario: run-cards/unsafe-pull-request-url
  it("only links http and https pull requests", () => {
    expect(L.safeLink("javascript:alert(1)")).toBeFalsy();
    expect(L.safeLink("data:text/html,x")).toBeFalsy();
    expect(L.safeLink("https://example.com/pr/1")).toBeTruthy();
    expect(L.safeLink("http://example.com/pr/1")).toBeTruthy();
  });

  // scenario: run-cards/relative-time
  it("formats relative time", () => {
    const now = new Date("2026-01-01T12:00:00.000Z");
    expect(L.relativeTime("2026-01-01T11:55:00.000Z", now)).toBe("5 min ago");
  });
});

describe("decisions", () => {
  // scenario: decisions-highlighted/commands-for-a-waiting-run
  it("builds approve and reject commands", () => {
    const all = strings(L.decisionCommands("run-1"));
    expect(all).toContain("software-factory approve run-1");
    expect(all).toContain("software-factory reject run-1");
  });

  // scenario: decisions-highlighted/shell-quoting
  it("quotes ids that are not plain words", () => {
    const all = strings(L.decisionCommands("a b'c"));
    expect(all.some((s) => s.startsWith("software-factory approve") && s.includes("-- 'a b'\\''c'"))).toBe(true);
    expect(all.some((s) => s.startsWith("software-factory reject") && s.includes("-- 'a b'\\''c'"))).toBe(true);
  });
});

describe("keyword filter", () => {
  // scenario: keyword-filter/filter-matches-request-text
  it("matches request text ignoring case and keeps counts consistent", () => {
    const a = run({ id: "r1", request: "Add login page" });
    const b = run({ id: "r2", request: "Fix CI" });
    expect(L.matchesFilter(a, "login")).toBe(true);
    expect(L.matchesFilter(a, "LOGIN")).toBe(true);
    expect(L.matchesFilter(b, "login")).toBe(false);
    const shown = [a, b].filter((r) => L.matchesFilter(r, "login"));
    expect(idsIn(L.groupRuns(shown), "building")).toEqual(["r1"]);
  });

  it("matches id, state and reason", () => {
    const r = run({ id: "abc-1", state: "awaiting_human", reason: "Needs Review" });
    expect(L.matchesFilter(r, "abc")).toBe(true);
    expect(L.matchesFilter(r, "awaiting")).toBe(true);
    expect(L.matchesFilter(r, "needs review")).toBe(true);
    expect(L.matchesFilter(r, "zzz")).toBe(false);
  });

  // scenario: keyword-filter/empty-filter
  it("shows every run when the filter is blank", () => {
    const r = run({ id: "r1", request: "x" });
    expect(L.matchesFilter(r, "")).toBe(true);
    expect(L.matchesFilter(r, "   ")).toBe(true);
  });
});

describe("summary strip", () => {
  // scenario: summary-strip/no-finished-work
  it("shows n/a for the first-pass rate when every role has zero units", () => {
    const report = {
      firstPass: { coder: { units: 0, firstPass: 0 }, reviewer: { units: 0, firstPass: 0 } },
      cost: { total: 0 },
    };
    const s = L.summary([run({ id: "a" })], report);
    expect(s.firstPassRate).toBe("n/a");
    // The strip has no single figure for runs that wait for a person.
    expect(s).not.toHaveProperty("waiting");
    expect(JSON.stringify(s)).not.toContain("0%");
  });
});

describe("fragment and cost", () => {
  // scenario: detail-panel-navigation/fragment-round-trip
  it("parses token and run and rebuilds without the run", () => {
    const f = L.parseFragment("#token=abc&run=run-1");
    expect(f.token).toBe("abc");
    expect(f.run).toBe("run-1");
    expect(L.buildFragment({ token: f.token, run: null })).toBe("token=abc");
    expect(L.buildFragment({ token: "abc", run: "run-1" })).toMatch(/^token=abc&run=run-1$/);
  });

  // scenario: run-detail-panel/panel-content
  it("sums the events' costUsd as the reported cost", () => {
    const events = [{ costUsd: 0.25 }, { type: "gate", ok: false }, { costUsd: 0.5 }];
    expect(L.reportedCost(events)).toBeCloseTo(0.75);
  });
});
