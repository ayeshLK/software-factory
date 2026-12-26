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

// Board logic for finishing runs: the Finish action on cards, the dialog's unarchived-plan warning,
// finished cards staying in their column, and the card order (finished runs last, newest first).

import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { boardLogic } from "../src/control-plane/board.js";

/* eslint-disable @typescript-eslint/no-explicit-any */
// Each name is read when a test uses it, so a name the board logic does not have fails only that test.
const L: any = new Proxy({}, { get: (_target, name) => runInNewContext(`${boardLogic}\n;${String(name)}`, {}) });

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

/** Every name the actions turn on, whether they come as a list or as an object of flags. */
const flags = (v: any): string[] => {
  if (typeof v === "string") return [v.toLowerCase()];
  if (Array.isArray(v)) return v.flatMap(flags);
  if (v && typeof v === "object") {
    return Object.entries(v).flatMap(([k, x]) => (x === true ? [k.toLowerCase()] : flags(x)));
  }
  return [];
};

/** Every string inside a value, so that a warning given as text or as an object of text is read the same way. */
const strings = (v: any): string[] =>
  typeof v === "string" ? [v] : v && typeof v === "object" ? Object.values(v).flatMap(strings) : [];

const OPENSPEC_PR_RUN = run({
  id: "run-1",
  state: "done",
  planner: "openspec",
  pullRequestUrl: "https://example.test/pr/1",
});

describe("finish button on ended runs", () => {
  // scenario: finish-button/button-on-ended-runs
  it("offers finish on a done and a failed run that are neither finished nor driven", () => {
    for (const state of ["done", "failed"]) {
      const card = run({ id: `${state}-run`, state, driving: false, waiting: false });
      expect(flags(L.cardActions(card)), state).toContain("finish");
    }
  });

  // scenario: finish-button/no-finish-button
  it("offers no finish on a finished run, a driven done run or an awaiting_human run", () => {
    // Control: an unfinished, undriven done run does get the action, so the negatives below are not vacuous.
    expect(flags(L.cardActions(run({ id: "open", state: "done", driving: false })))).toContain("finish");

    const finished = run({ id: "finished", state: "done", finishedAt: "2026-01-02T00:00:00.000Z", driving: false });
    const driven = run({ id: "driven", state: "done", driving: true });
    const waiting = run({ id: "waiting", state: "awaiting_human", resumeTo: "building", reason: "needs a decision", waiting: true, driving: false });
    for (const card of [finished, driven, waiting]) {
      expect(flags(L.cardActions(card)), card.id).not.toContain("finish");
    }
  });

  // scenario: finish-button/unarchived-plan-in-the-dialog
  it("warns with the archive-plan command when the OpenSpec plan of a done run is not archived", () => {
    const warning = strings(L.finishWarning(OPENSPEC_PR_RUN, [])).join(" ");
    expect(warning).toContain("software-factory archive-plan run-1");
  });

  // scenario: finish-button/unarchived-plan-in-the-dialog
  it("has no warning for the same run once its archive pull request is recorded", () => {
    const events = [{ type: "archive.pr", data: { url: "https://example.test/pr/2", change: "add-slugify" } }];
    expect(strings(L.finishWarning(OPENSPEC_PR_RUN, events)).join("")).toBe("");
  });
});

describe("finished cards", () => {
  // scenario: finished-cards/finished-card-stays-in-its-column
  it("keeps a finished done run in the Done column, counted with the unfinished one", () => {
    const g = L.groupRuns([
      run({ id: "finished", state: "done", finishedAt: "2026-01-02T00:00:00.000Z", updatedAt: "2026-01-01T11:00:00.000Z" }),
      run({ id: "open", state: "done", updatedAt: "2026-01-01T10:00:00.000Z" }),
    ]);
    const done = idsIn(g, "done");
    expect(done).toHaveLength(2);
    expect(done).toEqual(expect.arrayContaining(["finished", "open"]));
    for (const key of STATES.filter((k) => k !== "done")) expect(idsIn(g, key), key).toHaveLength(0);
  });
});

describe("card ordering within a column", () => {
  // scenario: card-ordering-within-a-column/newest-first
  it("puts the run updated at 11:00 before the one updated at 10:00 in the Building column", () => {
    const g = L.groupRuns([
      run({ id: "earlier", state: "building", updatedAt: "2026-01-01T10:00:00.000Z" }),
      run({ id: "later", state: "building", updatedAt: "2026-01-01T11:00:00.000Z" }),
    ]);
    expect(idsIn(g, "building")).toEqual(["later", "earlier"]);
  });

  // scenario: card-ordering-within-a-column/finished-runs-last
  it("puts the unfinished done run before a finished done run updated later", () => {
    const g = L.groupRuns([
      run({ id: "finished", state: "done", finishedAt: "2026-01-02T00:00:00.000Z", updatedAt: "2026-01-01T11:00:00.000Z" }),
      run({ id: "open", state: "done", updatedAt: "2026-01-01T10:00:00.000Z" }),
    ]);
    expect(idsIn(g, "done")).toEqual(["open", "finished"]);
  });
});
