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

// Acceptance tests for what the run detail panel says about a waiting run: how a plan approval is answered, that ship
// approval is decided in the terminal, and that a run without tasks has none yet.

import { describe, expect, it } from "vitest";
import { all, page, runDashboard, serve, settle, texts } from "./support/dashboard.js";

/* eslint-disable @typescript-eslint/no-explicit-any */

const STOPPED = "Answer the plan approval in a terminal.";
const DRIVEN = "Answer the plan approval in the terminal that runs it.";
const SHIP = "Ship approval is decided with these terminal commands.";
const NO_TASKS = "No tasks yet";

/** A run as `/api/runs` lists it. */
const listed = (id: string, o: Record<string, unknown> = {}): any => ({
  id, state: "awaiting_plan_approval", driving: false, request: "Add slugify", updatedAt: "2026-01-01T00:00:00Z",
  tasksDone: 0, tasksTotal: 0, calls: 1, ...o,
});

/** A run as `/api/runs/<run>` serves it, which says nothing about driving. */
const detail = (id: string, o: Record<string, unknown> = {}): any => ({
  id, state: "awaiting_plan_approval", request: "Add slugify", idea: "Add slugify", tasks: [], ...o,
});

const task = (id: string, status: string, attempts = 1): any => ({ id, dependsOn: [], status, attempts });

/** A served board with one run, its panel opened by the address. */
async function opened(id: string, list: Record<string, unknown> = {}, run: Record<string, unknown> = {}) {
  const server = { runs: [listed(id, list)] as any, details: { [id]: detail(id, run) } as Record<string, any> };
  const board = await serve(server, `#token=t&run=${id}`);
  await settle();
  return { server, ...board };
}

const main = (board: { find: (selector: string) => any }): any => board.find("#detail-main");
const panelText = (board: { find: (selector: string) => any }): string => texts(main(board)).join("\n");
const headingOf = (section: any): string | undefined => section.children.find((n: any) => n.tag === "h3")?.textContent;
const section = (root: any, heading: string): any => root.children.find((n: any) => headingOf(n) === heading);
const commandsShown = (root: any): string[] => all(root).filter((n) => n.tag === "code").map((n) => n.textContent);
const buttonLabels = (root: any): string[] => all(root).filter((n) => n.tag === "button").map((n) => n.textContent);

/** The texts between the panel's identity line and its Request section. */
function beforeRequest(root: any): string[] {
  expect(root.children[0]?.className, "the identity line comes first").toBe("detail-identity");
  const request = root.children.findIndex((n: any) => headingOf(n) === "Request");
  expect(request, "the Request section").toBeGreaterThan(0);
  return root.children.slice(1, request).flatMap((child: any) => texts(child));
}

function expectStoppedPlan(root: any, id: string): void {
  const above = beforeRequest(root);
  expect(above[0]).toBe(STOPPED);
  expect(above).toContain(`software-factory resume ${id}`);
  expect(commandsShown(root)).toEqual([`software-factory resume ${id}`]);
  expect(texts(root)).not.toContain(DRIVEN);
  expect(buttonLabels(root)).not.toContain("Approve");
}

function expectDrivenPlan(root: any): void {
  expect(beforeRequest(root)[0]).toBe(DRIVEN);
  expect(texts(root)).not.toContain(STOPPED);
  expect(texts(root).join("\n")).not.toContain("software-factory resume");
  expect(buttonLabels(root)).not.toContain("Approve");
}

function expectNoPlanGuidance(root: any): void {
  const text = texts(root).join("\n");
  expect(text).not.toContain("software-factory resume");
  expect(text).not.toMatch(/plan approval/i);
}

describe("plan approval in the detail panel", () => {
  // scenario: plan-approval-in-the-detail-panel/panel-of-a-stopped-plan
  it("shows the note and the resume command, with its copy button, when the panel is opened from the card", async () => {
    const board = await serve({ runs: [listed("run-2")], details: { "run-2": detail("run-2") } });
    const copied: string[] = [];
    Object.assign(board.context, {
      navigator: { clipboard: { writeText: async (text: string) => { copied.push(text); } } },
      setTimeout: () => 0,
    });
    board.column("awaiting_plan_approval").querySelector(".cards").children[0].querySelector(".card-title").click();
    await settle();

    expectStoppedPlan(main(board), "run-2");
    const command = all(main(board)).find((n) => n.children.some((c: any) => c.tag === "code"));
    const copy = command.children.find((n: any) => n.tag === "button");
    expect(copy?.textContent).toBe("Copy");
    copy.fire("click");
    await settle();
    expect(copied).toEqual(["software-factory resume run-2"]);
  });

  // scenario: plan-approval-in-the-detail-panel/panel-of-a-stopped-plan
  it("shows the same when the page is loaded with the run in the address", async () => {
    const board = await opened("run-2");
    expectStoppedPlan(main(board), "run-2");
  });

  // scenario: plan-approval-in-the-detail-panel/panel-of-a-driven-plan
  it("says the terminal that runs a driven plan answers it, and shows no command", async () => {
    const board = await opened("run-2", { driving: true });
    expectDrivenPlan(main(board));
  });

  // scenario: plan-approval-in-the-detail-panel/plan-becomes-driven-while-the-panel-is-open
  it("follows the driving status on each refresh", async () => {
    const board = await opened("run-2");
    expectStoppedPlan(main(board), "run-2");

    board.server.runs = [listed("run-2", { driving: true })];
    await board.refresh();
    expectDrivenPlan(main(board));

    board.server.runs = [listed("run-2")];
    await board.refresh();
    expectStoppedPlan(main(board), "run-2");
  });

  // scenario: plan-approval-in-the-detail-panel/driving-status-not-known
  it("says nothing about where to answer until the run list has loaded", async () => {
    let load: (runs: unknown[]) => void = () => {};
    const pending = new Promise<unknown[]>((resolve) => { load = resolve; });
    const server = { runs: pending as any, details: { "run-2": detail("run-2") } };
    const board = await serve(server, "#token=t&run=run-2");
    await settle();

    expect(section(main(board), "Request"), "the run's detail has loaded").toBeDefined();
    expect(panelText(board)).not.toContain(STOPPED);
    expect(panelText(board)).not.toContain(DRIVEN);
    expect(panelText(board)).not.toContain("software-factory resume");

    server.runs = [listed("run-2")];
    load(server.runs);
    await settle();
    await board.refresh();
    expectStoppedPlan(main(board), "run-2");
  });

  // scenario: plan-approval-in-the-detail-panel/no-plan-guidance-in-other-states
  it("shows no plan guidance for a building run, before or after it waits for a plan approval", async () => {
    const board = await opened("run-2", { state: "building" }, { state: "building" });
    expect(section(main(board), "Request")).toBeDefined();
    expectNoPlanGuidance(main(board));

    board.server.runs = [listed("run-2")];
    board.server.details["run-2"] = detail("run-2");
    await board.refresh();
    expectStoppedPlan(main(board), "run-2");

    board.server.runs = [listed("run-2", { state: "building" })];
    board.server.details["run-2"] = detail("run-2", { state: "building" });
    await board.refresh();
    expectNoPlanGuidance(main(board));
  });
});

describe("ship approval in the detail panel", () => {
  const waiting = (resumeTo: string, driving = false): [Record<string, unknown>, Record<string, unknown>] => [
    { state: "awaiting_human", resumeTo, driving, waiting: true },
    { state: "awaiting_human", resumeTo },
  ];

  function expectShipNote(root: any): void {
    const decisions = section(root, "Decision commands");
    expect(decisions, "the Decision commands section").toBeDefined();
    const order = texts(decisions);
    expect(order).toContain(SHIP);
    expect(order.indexOf(SHIP)).toBeLessThan(order.indexOf("software-factory approve run-1"));
    expect(commandsShown(decisions)).toEqual(["software-factory approve run-1", "software-factory reject run-1"]);
    expect(buttonLabels(root)).not.toContain("Approve");
    expect(buttonLabels(root)).not.toContain("Reject");
  }

  // scenario: ship-approval-in-the-detail-panel/ship-approval-explained
  it.each([true, false])("says ship approval is decided with the terminal commands (driven: %s)", async (driving) => {
    const board = await opened("run-1", ...waiting("shipping", driving));
    expectShipNote(main(board));
  });

  // scenario: ship-approval-in-the-detail-panel/other-decisions
  it("does not mention ship approval for another decision, even after showing it", async () => {
    const board = await opened("run-1", ...waiting("building"));
    const expectOtherDecision = () => {
      expect(commandsShown(section(main(board), "Decision commands"))).toEqual([
        "software-factory approve run-1",
        "software-factory reject run-1",
      ]);
      expect(panelText(board)).not.toMatch(/ship approval/i);
    };
    const become = async (resumeTo: string) => {
      const [list, run] = waiting(resumeTo);
      board.server.runs = [listed("run-1", list)];
      board.server.details["run-1"] = detail("run-1", run);
      await board.refresh();
    };

    expectOtherDecision();
    await become("shipping");
    expectShipNote(main(board));
    await become("building");
    expectOtherDecision();
  });
});

describe("run detail panel of a run without tasks", () => {
  function render(run: any, trace: any[] = []) {
    const { find, context } = page();
    runDashboard(Object.assign(context, { RUN: run, TRACE: trace }), "fillDetails(RUN, TRACE);");
    return { find, main: find("#detail-main") };
  }

  function expectNoTasks(root: any): void {
    const tasks = section(root, "Tasks");
    expect(tasks, "the Tasks section").toBeDefined();
    expect(texts(tasks)).toContain(NO_TASKS);
    expect(all(tasks).filter((n) => n.tag === "progress")).toEqual([]);
    expect(texts(tasks).join("\n")).not.toContain("0 / 0");
  }

  // scenario: run-detail-panel/panel-of-a-run-with-no-tasks
  it("says there are no tasks yet instead of empty progress, and shows progress once there are tasks", () => {
    expectNoTasks(render(detail("run-1", { state: "planning" })).main);

    const two = render(detail("run-1", { state: "building", tasks: [task("1.1", "pending", 0), task("1.2", "pending", 0)] })).main;
    const tasks = section(two, "Tasks");
    expect(texts(tasks)).toContain("0 / 2 · 0%");
    expect(texts(tasks)).not.toContain(NO_TASKS);
    expect(all(tasks).filter((n) => n.tag === "progress")).toHaveLength(1);
  });

  // scenario: run-detail-panel/panel-content
  it("shows the tasks, the current task's events and the cost, or that there are no tasks yet", () => {
    expectNoTasks(render(detail("run-1", { state: "building" })).main);

    const trace = [
      { seq: 1, type: "attempt", taskId: "1.1", costUsd: 0.1, ts: "2026-01-01T00:00:00Z" },
      { seq: 2, type: "gate", gate: "verification", ok: false, taskId: "1.2", costUsd: 0.2, ts: "2026-01-01T00:00:01Z" },
    ];
    const run = detail("run-1", { state: "building", tasks: [task("1.1", "done", 1), task("1.2", "in_progress", 2)] });
    const { find, main: root } = render(run, trace);

    const rows = all(root).filter((n) => n.dataset.status);
    expect(rows.map((n) => n.dataset.status)).toEqual(["done", "in_progress"]);
    expect(texts(rows[0])).toEqual(expect.arrayContaining(["1.1", "Done", "1 attempt"]));
    expect(texts(rows[1])).toEqual(expect.arrayContaining(["1.2", "In progress", "2 attempts"]));
    expect(texts(root)).not.toContain(NO_TASKS);
    expect(texts(root)).not.toContain("attempt · 1.1");
    const event = all(root).find((n) => n.tag === "li" && texts(n).includes("gate · 1.2 · verification"));
    expect(all(event).find((n) => n.className === "failed")?.textContent).toBe(" · failed");
    const cost = find("#detail-metadata").children.find((pair: any) => pair.children[0].textContent === "Reported cost");
    expect(cost.children[1].children).toEqual(["$0.3000"]);
  });

  // scenario: run-detail-panel/no-reason
  it("has no Reason section for a run without a reason, which also has no tasks yet", () => {
    const root = render(detail("run-1")).main;
    expect(section(root, "Request")).toBeDefined();
    expect(section(root, "Reason")).toBeUndefined();
    expectNoTasks(root);
  });

  // scenario: run-detail-panel/run-disappears
  it("says a run without tasks could not be loaded once it is gone, and keeps the board working", async () => {
    const board = await opened("run-1", { state: "building" }, { state: "building" });
    expectNoTasks(main(board));

    delete board.server.details["run-1"];
    board.server.runs = [listed("run-2", { state: "building" })];
    await board.refresh();
    expect(board.find("#detail-status").textContent).toBe("This run could not be loaded.");
    expect(board.find("#detail-content").hidden).toBe(true);
    const cards = board.column("building").querySelector(".cards").children;
    expect(cards.map((card: any) => card.dataset.runId)).toEqual(["run-2"]);
  });
});
