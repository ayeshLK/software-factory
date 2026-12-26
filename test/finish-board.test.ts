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

import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { boardLogic } from "../src/control-plane/board.js";
import { dashboardPage, dashboardScript } from "../src/control-plane/page.js";

/* eslint-disable @typescript-eslint/no-explicit-any */
const L: any = runInNewContext(`${boardLogic}\n;({ groupRuns, cardActions, finishWarning })`, {});

const run = (o: Record<string, unknown> = {}) => ({
  id: "r1",
  state: "done",
  driving: false,
  updatedAt: "2026-01-01T10:00:00.000Z",
  ...o,
});
const finishedAt = "2026-01-02T00:00:00.000Z";

describe("finish on the board", () => {
  // scenario: finish-button/button-on-ended-runs, finish-button/no-finish-button
  it("offers finish only on ended runs that are neither finished nor driven", () => {
    for (const state of ["done", "failed"]) expect(L.cardActions(run({ state })).finish).toBe(true);
    for (const other of [{ finishedAt }, { driving: true }, { state: "awaiting_human" }]) {
      expect(L.cardActions(run(other)).finish).toBe(false);
    }
  });

  // scenario: card-ordering-within-a-column/finished-runs-last, finished-cards/finished-card-stays-in-its-column
  it("keeps finished runs in their column, after all others", () => {
    const groups = L.groupRuns([run({ id: "old" }), run({ id: "new", updatedAt: finishedAt, finishedAt })]);
    expect(Array.from(groups.done, (r: any) => r.id)).toEqual(["old", "new"]);
  });

  // scenario: finish-button/unarchived-plan-in-the-dialog
  it("warns about an unarchived plan only", () => {
    const done = run({ pullRequestUrl: "https://example.com/pr/1", plannerKind: "openspec" });
    expect(L.finishWarning(done, [])).toContain("software-factory archive-plan r1");
    expect(L.finishWarning(done, [{ type: "archive.pr" }])).toBe("");
  });

  // scenario: finished-cards/grey-and-labelled, requests-that-read-change-nothing/only-decision-posts-from-the-dashboard
  it("marks, labels and greys finished cards", () => {
    expect(dashboardScript).toContain("dataset.finished");
    expect(dashboardScript).toContain('"Finished"');
    expect(dashboardPage).toMatch(/\.card\[data-finished\] \{[^}]*var\(--muted\)[^}]*var\(--surface\)[^}]*dashed/);
  });
});

/** The dialog's functions from the served script, run against stand-ins for the page and the server. */
function dialog(api: (path: string, options?: { method: string }) => Promise<unknown>) {
  const start = dashboardScript.indexOf("async function openDecision");
  const end = dashboardScript.indexOf("function card(run)");
  const node = () => ({ textContent: "", value: "", hidden: false, disabled: false });
  const context: any = {
    api,
    decisionDialog: { open: false, showModal() { this.open = true; }, close() { this.open = false; } },
    refresh: async () => {},
    loadDetails: async () => {},
  };
  for (const name of ["Title", "Explanation", "Warning", "Name", "Reason", "Error", "Confirm", "Cancel"]) {
    context[`decision${name}`] = node();
  }
  context.reasonField = node();
  runInNewContext(
    `${boardLogic}\nlet activeDecision, refreshing;\n${dashboardScript.slice(start, end)}
     globalThis.open = openDecision; globalThis.confirm = confirmDecision;`,
    context,
  );
  return context;
}

const settle = () => new Promise((resolve) => setImmediate(resolve));
const unarchived = { id: "r1", state: "done", pullRequestUrl: "https://example.com/pr/1", plannerKind: "openspec" };

describe("finish dialog", () => {
  // scenario: finish-button/unarchived-plan-in-the-dialog
  it("cannot be confirmed until the warning is shown", async () => {
    let answer = (_events: unknown[]) => {};
    const events = new Promise((resolve) => (answer = resolve));
    const page = dialog(async (path) => {
      if (path.endsWith("/events")) return events;
      return path === "/api/whoami" ? { name: "Ada" } : unarchived;
    });
    void page.open("r1", "finish", "Finish");
    await settle();
    expect(page.decisionConfirm.disabled).toBe(true);
    expect(page.decisionCancel.disabled).toBe(false);
    answer([]);
    await settle();
    expect(page.decisionWarning.textContent).toContain("software-factory archive-plan r1");
    expect(page.decisionConfirm.disabled).toBe(false);
  });

  // scenario: finish-button/unarchived-plan-in-the-dialog
  it("shows a failed lookup and stays unconfirmable", async () => {
    const page = dialog(async (path) => {
      if (path === "/api/whoami") return { name: "Ada" };
      throw new Error("Server gone.");
    });
    void page.open("r1", "finish", "Finish");
    await settle();
    expect(page.decisionError.textContent).toContain("Server gone.");
    expect(page.decisionConfirm.disabled).toBe(true);
    expect(page.decisionCancel.disabled).toBe(false);
  });

  // scenario: requests-that-read-change-nothing/only-decision-posts-from-the-dashboard
  it("posts only to the approve, reject and finish paths", async () => {
    expect(dashboardScript.match(/method\s*:\s*["'`]POST["'`]/g)).toHaveLength(1);
    const posted: string[] = [];
    const page = dialog(async (path, options) => {
      if (options?.method === "POST") posted.push(path);
      return path.endsWith("/events") ? [] : { ...unarchived, name: "Ada" };
    });
    for (const action of ["approve", "reject", "finish"]) {
      void page.open("r/1", action, action);
      await settle();
      await page.confirm();
    }
    expect(posted).toEqual(["approve", "reject", "finish"].map((action) => `/api/runs/r%2F1/${action}`));
  });
});

describe("finishing in docs/control-plane.md", () => {
  const doc = readFileSync("docs/control-plane.md", "utf8");
  const section = doc.slice(doc.indexOf("## Finish a run"));

  // scenario: finish-button/button-on-ended-runs
  it("describes finishing from the dashboard and the terminal", () => {
    expect(doc).toContain("## Finish a run");
    expect(section).toContain("**Finish** button");
    expect(section).toContain("software-factory finish <run>");
  });

  // scenario: finishing-removes-worktrees-and-local-branches/everything-else-is-kept
  it("says what is removed and what is kept", () => {
    expect(section).toMatch(/removes the run's worktree and local branch/);
    expect(section).toMatch(/keeps remote branches, git stashes.*history/);
  });

  // scenario: commits-stay-reachable/ref-keeps-unmerged-work
  it("says how to restore a branch from its saved ref", () => {
    expect(section).toContain("git branch <name> <ref>");
    expect(section).toContain("refs/factory/finished/");
  });
});
