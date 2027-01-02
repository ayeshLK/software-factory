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

// Where the focus goes when a refresh takes a Clear filter button away, when the message about hidden runs may
// show, and that the panel's plan guidance follows the run list without waiting for the report.

import { describe, expect, it } from "vitest";
import { all, serve, settle, texts } from "./support/dashboard.js";

/* eslint-disable @typescript-eslint/no-explicit-any */

const STOPPED = "Answer the plan approval in a terminal.";
const DRIVEN = "Answer the plan approval in the terminal that runs it.";

type Served = Awaited<ReturnType<typeof serve>>;

const listed = (id: string, o: Record<string, unknown> = {}): any => ({
  id, state: "awaiting_human", driving: false, request: "Alpha", updatedAt: "2026-01-01T00:00:00Z",
  tasksDone: 0, tasksTotal: 1, calls: 1, ...o,
});

const hiddenRuns = () => [listed("h-1"), listed("h-2", { request: "Beta" })];
/** A run that the filter text `zzz` matches. */
const matching = (o: Record<string, unknown> = {}) => listed("h-3", { request: "zzz", ...o });

async function type(s: Served, text: string) {
  const input = s.find("#filter");
  input.value = text;
  input.fire("input");
  await settle();
}

async function activate(s: Served, state: string) {
  s.find(`#shortcut-${state}`).fire("click");
  await settle();
}

const list = (s: Served): any => s.column("awaiting_human").querySelector(".cards");
const notices = (s: Served): any[] => all(s.column("awaiting_human")).filter((n: any) => n.className === "filter-notice");
const noticeTexts = (s: Served): string[] => notices(s).flatMap((n: any) => texts(n)).filter((t) => t.startsWith("Runs hidden"));
const heading = (s: Served): any => s.find("#heading-awaiting_human");
const focused = (s: Served): any => s.context.document.activeElement;

/** A board whose two runs that need a person are hidden, after the Needs you shortcut. */
async function hiddenBoard() {
  const server = { runs: hiddenRuns() };
  const s = await serve(server);
  await type(s, "zzz");
  await activate(s, "awaiting_human");
  expect(noticeTexts(s)).toEqual(["Runs hidden by the filter: 2."]);
  return { server, s };
}

/**
 * The column's Clear filter button, focused, with the stand-ins made to answer as a browser does: ancestors contain
 * it, and removing it from the list, or inserting it again, takes its focus away.
 */
function focusNoticeButton(s: Served): any {
  const column = s.column("awaiting_human");
  const cards = list(s);
  const item = cards.children[0];
  const button = all(item).find((n: any) => n.tag === "button");
  for (const element of [s.find("#board"), column, cards, item, button]) {
    element.contains = (other: unknown) => other === button || all(element).includes(other);
  }
  button.closest = (selector: string) =>
    selector === "button" ? button
      : selector === "li" || selector === ".filter-notice" ? item
      : selector === ".cards" || selector === "ul" ? cards
      : selector === "section" || selector.startsWith("[data-state") ? column
      : null;
  for (const method of ["append", "replaceChildren"]) {
    const original = cards[method].bind(cards);
    cards[method] = (...items: any[]) => {
      const moved = method === "append" ? items : cards.children;
      if (moved.some((child: any) => all(child).includes(focused(s)))) s.context.document.activeElement = null;
      original(...items);
    };
  }
  button.focus();
  return button;
}

describe("focus when a refresh takes the column's Clear filter button away", () => {
  it.each([
    ["brings a run that the filter matches", [...hiddenRuns(), matching()]],
    ["leaves the column without runs", [listed("b-1", { state: "building" })]],
  ])("moves to the column's heading when the refresh %s, and stays on the button before that", async (_, next) => {
    const { server, s } = await hiddenBoard();
    const button = focusNoticeButton(s);
    await s.refresh();
    expect(focused(s)).toBe(button);

    server.runs = next;
    await s.refresh();
    expect(notices(s)).toEqual([]);
    expect(focused(s)).toBe(heading(s));
  });

  it("does not take the focus from another control when the message goes away", async () => {
    const { server, s } = await hiddenBoard();
    const button = focusNoticeButton(s);
    server.runs = [...hiddenRuns(), matching()];
    await s.refresh();
    expect(focused(s), "the removed button had the focus").toBe(heading(s));
    expect(focused(s)).not.toBe(button);

    // The focus is somewhere else when the next message goes away.
    server.runs = hiddenRuns();
    await s.refresh();
    await activate(s, "awaiting_human");
    s.find("#filter").focus();
    server.runs = [...hiddenRuns(), matching()];
    await s.refresh();
    expect(notices(s)).toEqual([]);
    expect(focused(s)).toBe(s.find("#filter"));
  });
});

describe("focus when a refresh hides the header's Clear filter button", () => {
  it.each([
    ["brings a run that the filter matches", [...hiddenRuns(), matching()]],
    ["brings an empty run list", []],
  ])("moves to the filter input when the refresh %s, and stays on the button before that", async (_, next) => {
    const server = { runs: hiddenRuns() };
    const s = await serve(server);
    await type(s, "zzz");
    const button = s.find("#clear-filter");
    button.contains = (other: unknown) => other === button;
    expect(button.hidden).toBe(false);
    button.focus();
    await s.refresh();
    expect(focused(s)).toBe(button);

    server.runs = next;
    await s.refresh();
    expect(button.hidden).toBe(true);
    expect(focused(s)).toBe(s.find("#filter"));
  });
});

describe("the message about hidden runs needs a shortcut each time", () => {
  it("does not appear later when the chosen column showed a run at activation", async () => {
    const server = { runs: [...hiddenRuns(), matching()] };
    const s = await serve(server);
    await type(s, "zzz");
    await activate(s, "awaiting_human");
    expect(notices(s)).toEqual([]);

    server.runs = hiddenRuns();
    await s.refresh();
    expect(notices(s)).toEqual([]);
    expect(list(s).children).toEqual([]);
  });

  it("does not appear later when the chosen column had no runs at activation", async () => {
    const server = { runs: [listed("b-1", { state: "building" })] };
    const s = await serve(server);
    await type(s, "zzz");
    await activate(s, "awaiting_human");
    expect(notices(s)).toEqual([]);

    server.runs = hiddenRuns();
    await s.refresh();
    expect(notices(s)).toEqual([]);
    expect(list(s).children).toEqual([]);
  });

  it.each([
    ["the column showed a run", [...hiddenRuns(), matching()]],
    ["the column had no runs", []],
  ])("stays while every run is hidden, and does not return after %s", async (_, between) => {
    const { server, s } = await hiddenBoard();
    server.runs = [...hiddenRuns(), listed("h-4")];
    await s.refresh();
    await s.refresh();
    expect(noticeTexts(s)).toEqual(["Runs hidden by the filter: 3."]);

    server.runs = between;
    await s.refresh();
    expect(notices(s)).toEqual([]);
    server.runs = hiddenRuns();
    await s.refresh();
    expect(notices(s)).toEqual([]);
    expect(list(s).children).toEqual([]);

    await activate(s, "awaiting_human");
    expect(noticeTexts(s)).toEqual(["Runs hidden by the filter: 2."]);
  });
});

describe("plan guidance in the panel while the report is unanswered", () => {
  const detail = { id: "run-2", state: "awaiting_plan_approval", request: "Add slugify", idea: "Add slugify", tasks: [] };
  const plan = (driving = false) => listed("run-2", { state: "awaiting_plan_approval", driving });
  const unanswered = () => new Promise<never>(() => {});
  const panel = (s: Served): string => texts(s.find("#detail-main")).join("\n");

  function expectStopped(s: Served) {
    expect(panel(s)).toContain(STOPPED);
    expect(panel(s)).toContain("software-factory resume run-2");
    expect(panel(s)).not.toContain(DRIVEN);
  }

  function expectDriven(s: Served) {
    expect(panel(s)).toContain(DRIVEN);
    expect(panel(s)).not.toContain(STOPPED);
    expect(panel(s)).not.toContain("software-factory resume");
  }

  it.each([false, true])("shows it as soon as the run list loads (driven: %s)", async (driving) => {
    let load: (runs: any[]) => void = () => {};
    const runs = new Promise<any[]>((resolve) => { load = resolve; });
    const s = await serve({ runs: runs as unknown as any[], details: { "run-2": detail }, report: unanswered() }, "#token=t&run=run-2");
    await settle();
    expect(panel(s), "the run's detail has loaded").toContain("Add slugify");
    expect(panel(s)).not.toMatch(/answer the plan approval|software-factory resume/i);

    load([plan(driving)]);
    await settle();
    await settle();
    if (driving) expectDriven(s);
    else expectStopped(s);
  });

  it.each([false, true])("follows a change of the driving status (driven at first: %s)", async (driving) => {
    const server: { runs: any[]; details: Record<string, any>; report?: unknown } = { runs: [plan(driving)], details: { "run-2": detail } };
    const s = await serve(server, "#token=t&run=run-2");
    await settle();
    if (driving) expectDriven(s);
    else expectStopped(s);

    server.report = unanswered();
    server.runs = [plan(!driving)];
    await s.refresh();
    await settle();
    if (driving) expectStopped(s);
    else expectDriven(s);
  });
});

describe("plan guidance in the panel when the run's detail cannot be loaded", () => {
  const detail = { id: "run-2", state: "awaiting_plan_approval", request: "Add slugify", idea: "Add slugify", tasks: [] };
  const plan = (driving: boolean) => listed("run-2", { state: "awaiting_plan_approval", driving });
  const unanswered = () => new Promise<never>(() => {});

  /** What a person can read in the panel: nothing of its content while that is hidden. */
  const shown = (s: Served): string => (s.find("#detail-content").hidden ? "" : texts(s.find("#detail-main")).join("\n"));

  type Failure = () => Promise<unknown>;
  const failures: Record<string, Failure> = {
    "is never answered": unanswered,
    "is rejected": () => Promise.reject(new Error("connection lost")),
    "answers 500": async () => ({ ok: false, status: 500, json: async () => ({}) }),
    "answers 404": async () => ({ ok: false, status: 404, json: async () => ({}) }),
  };
  const cases = Object.keys(failures).flatMap((failure) => [false, true].map((pending) => [failure, pending] as const));

  /** An open panel, and then a refresh whose run list changes the driving status and whose detail request fails. */
  async function changed(driving: boolean, failure: string, reportPending: boolean) {
    const server: { runs: any[]; details: Record<string, any>; report?: unknown } = { runs: [plan(driving)], details: { "run-2": detail } };
    const s = await serve(server, "#token=t&run=run-2");
    await settle();
    expect(shown(s)).toContain(driving ? DRIVEN : STOPPED);

    const window = s.context.window;
    const answer = window.fetch;
    let failed = 0;
    window.fetch = (path: string) => {
      if (path !== "/api/runs/run-2") return answer(path);
      failed += 1;
      return failures[failure]!();
    };
    if (reportPending) server.report = unanswered();
    server.runs = [plan(!driving)];
    await s.refresh();
    await settle();
    expect(failed, "the refresh asked for the run's detail").toBeGreaterThan(0);
    return s;
  }

  it.each(cases)("removes the stale resume command when the detail request %s (report pending: %s)", async (failure, reportPending) => {
    const s = await changed(false, failure, reportPending);
    expect(shown(s)).not.toContain(STOPPED);
    expect(shown(s)).not.toContain("software-factory resume");
  });

  it.each([false, true])("shows the guidance for a driven plan without waiting for the detail (report pending: %s)", async (reportPending) => {
    const s = await changed(false, "is never answered", reportPending);
    expect(shown(s)).toContain(DRIVEN);
    expect(shown(s)).not.toContain("software-factory resume");
  });

  it.each([false, true])("shows the resume command of a stopped plan without waiting for the detail (report pending: %s)", async (reportPending) => {
    const s = await changed(true, "is never answered", reportPending);
    expect(shown(s)).toContain(STOPPED);
    expect(shown(s)).toContain("software-factory resume run-2");
    expect(shown(s)).not.toContain(DRIVEN);
  });
});
