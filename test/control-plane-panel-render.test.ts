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
import { describe, expect, it } from "vitest";
import { dashboardPage, dashboardScript } from "../src/control-plane/page.js";
import { all, page, runDashboard, serve, settle, texts } from "./support/dashboard.js";

/* eslint-disable @typescript-eslint/no-explicit-any */

function render(run: any, trace: any[] = []) {
  const { find, context } = page();
  runDashboard(Object.assign(context, { RUN: run, TRACE: trace }), "fillDetails(RUN, TRACE);");
  return find("#detail-main");
}

const listed = (id: string): any => ({ id, state: "building", request: id, updatedAt: "2026-01-01T00:00:00Z", tasksDone: 0, tasksTotal: 1, calls: 1 });

const run = (o: Record<string, unknown> = {}): any => ({ id: "run-1", state: "building", idea: "Add slugify", tasks: [], ...o });
const task = (id: string, status: string, description?: string): any => ({ id, dependsOn: [], status, attempts: 2, description });
const headings = (main: any): string[] => all(main).filter((n) => n.tag === "h3").map((n) => n.textContent);

describe("rendered run detail panel", () => {
  // scenario: run-detail-panel/panel-content, work-item-rows/item-with-a-description
  it("shows item rows, the current item's events with the failed gate marked, and the total cost", () => {
    const { find, context } = page();
    const trace = [
      { seq: 1, type: "attempt", taskId: "1.1", costUsd: 0.1, ts: "2026-01-01T00:00:00Z" },
      { seq: 2, type: "gate", gate: "verification", ok: false, taskId: "1.2", costUsd: 0.2, ts: "2026-01-01T00:00:01Z" },
    ];
    const tasks = [task("1.1", "done", "Implement slugify"), task("1.2", "in_progress")];
    runDashboard(Object.assign(context, { RUN: run({ tasks }), TRACE: trace }), "fillDetails(RUN, TRACE);");
    const main = find("#detail-main");

    const rows = all(main).filter((n) => n.dataset.status);
    expect(rows.map((n) => n.dataset.status)).toEqual(["done", "in_progress"]);
    expect(texts(rows[0])).toEqual(expect.arrayContaining(["1.1", "Implement slugify", "Done", "2 attempts"]));
    expect(texts(rows[1])).toEqual(expect.arrayContaining(["1.2", "In progress", "2 attempts"]));

    expect(headings(main)).toContain("Events · 1.2");
    expect(texts(main)).not.toContain("attempt · 1.1");
    const event = all(main).find((n) => n.tag === "li" && texts(n).includes("gate · 1.2 · verification"));
    expect(all(event).find((n) => n.tag === "span" && n.className === "failed")?.textContent).toBe(" · failed");
    expect(all(event).find((n) => n.tag === "svg")?.getAttribute("class")).toBe("failed");
    expect(dashboardPage).toMatch(/\.failed[^{}]*\{[^}]*color: var\(--failure\)/);

    const cost = find("#detail-metadata").children.find((pair: any) => pair.children[0].textContent === "Reported cost");
    expect(cost.children[1].children).toEqual(["$0.3000"]);
  });

  // scenario: run-detail-panel/run-disappears
  it("says a run could not be loaded after a 404, and keeps the board working", async () => {
    const server = { runs: [listed("run-1")], details: { "run-1": run() } as Record<string, any> };
    const { find, column, refresh } = await serve(server, "#token=t&run=run-1");
    expect(find("#detail-content").hidden).toBe(false);

    delete server.details["run-1"];
    server.runs = [listed("run-2")];
    server.details["run-2"] = run({ id: "run-2", idea: "Another run" });
    await refresh();
    expect(find("#detail-status").textContent).toBe("This run could not be loaded.");
    expect(find("#detail-content").hidden).toBe(true);
    const cards = column("building").querySelector(".cards").children;
    expect(cards.map((card: any) => card.dataset.runId)).toEqual(["run-2"]);

    find("#detail-close").click();
    expect(find('#details[aria-modal="true"]').hidden).toBe(true);
    cards[0].querySelector(".card-title").click();
    await settle();
    expect(find("#detail-content").hidden).toBe(false);
    expect(find("#detail-title").textContent).toBe("Another run");
  });

  // scenario: work-item-rows/long-description
  it("keeps a description expanded across a refresh until it is collapsed", async () => {
    const server = { runs: [listed("run-1")], details: { "run-1": run({ tasks: [task("1.1", "pending", "A long description")] }) } };
    const { find, refresh } = await serve(server, "#token=t&run=run-1");
    const parts = () => {
      const nodes = all(find("#detail-main"));
      return {
        toggle: nodes.find((n) => n.tag === "button" && n.getAttribute("aria-expanded") !== null),
        description: nodes.find((n) => n.className === "item-description"),
      };
    };
    const expectExpanded = (expanded: boolean) => {
      const { toggle, description } = parts();
      expect(toggle.hidden).toBe(false);
      expect(toggle.getAttribute("aria-expanded")).toBe(String(expanded));
      expect(description.classList.contains("expanded")).toBe(expanded);
    };

    expectExpanded(false);
    parts().toggle.click();
    expectExpanded(true);
    const before = parts().description;
    await refresh();
    expect(parts().description).not.toBe(before);
    expectExpanded(true);
    parts().toggle.click();
    expectExpanded(false);
    await refresh();
    expectExpanded(false);
  });

  // scenario: work-item-rows/item-without-a-description
  it("shows no description or toggle for an item without one", () => {
    const main = render(run({ tasks: [task("1.1", "pending")] }));
    expect(all(main).filter((n) => n.className === "item-description" || n.tag === "button")).toEqual([]);
    expect(texts(main).join(" ")).not.toContain("undefined");
  });

  // scenario: run-detail-panel/no-reason
  it("has a Reason section only when there is a reason", () => {
    expect(headings(render(run()))).not.toContain("Reason");
    expect(headings(render(run({ reason: "stuck" })))).toContain("Reason");
  });

  // scenario: events-when-no-work-item-is-current/done-run
  it("has no Events section for a done run", () => {
    const main = render(run({ state: "done" }), [{ seq: 1, type: "run.done", ts: "2026-01-01T00:00:00Z" }]);
    expect(headings(main)).not.toContain("Events");
    expect(texts(main)).not.toContain("run.done");
  });

  // scenario: work-item-rows/long-description
  it("clamps a description to two lines behind an aria-expanded button", () => {
    expect(dashboardPage).toMatch(/\.item-description \{[^}]*-webkit-line-clamp: 2/);
    expect(dashboardScript).toContain('setAttribute("aria-expanded"');
  });

  // scenario: work-item-status/distinct-colours
  it("colours in-progress and needs-you items differently in both themes", () => {
    const progress = [...dashboardPage.matchAll(/--progress: (#\w+)/g)].map((m) => m[1]);
    const attention = [...dashboardPage.matchAll(/--attention: (#\w+)/g)].map((m) => m[1]);
    expect(progress).toHaveLength(2);
    expect(progress[0]).not.toBe(attention[0]);
    expect(progress[1]).not.toBe(attention[1]);
    expect(dashboardPage).toContain('[data-status="in_progress"] { color: var(--progress); }');
    expect(dashboardPage).toContain('[data-status="needs_you"] { color: var(--attention); background: var(--warning-bg); }');
  });

  // scenario: run-detail-panel/panel-content
  it("is documented, with the report command for the full timeline", () => {
    const doc = readFileSync("docs/control-plane.md", "utf8");
    expect(doc).toContain("software-factory report <run>");
    expect(doc).toContain("current work item");
  });
});
