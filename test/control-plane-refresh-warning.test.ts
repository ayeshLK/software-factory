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

// The warning that a refresh of the run list failed, and what the status line says before any list has loaded. The
// real script runs in node:vm with a clock the test sets and requests the test makes fail, hold back and recover.

/* eslint-disable @typescript-eslint/no-explicit-any */

import { describe, expect, it } from "vitest";
import { all, node, page, runDashboard, settle, texts } from "./support/dashboard.js";

const FIRST = Date.UTC(2026, 0, 2, 10, 0, 0);
const MINUTE = 60_000;

const stale = (at: number, message: string) =>
  `The last refresh failed, so these runs may be out of date. Last successful refresh: ${new Date(at).toLocaleString()}. Error: ${message}`;
const neverLoaded = (message: string) => `The runs could not be loaded. No refresh has succeeded yet. Error: ${message}`;

const waitingRun = { id: "r1", state: "awaiting_human", request: "Add login page", tasksDone: 0, tasksTotal: 1, calls: 1, updatedAt: "2026-01-01T00:00:00Z" };

/** What the fake API does: a message makes that request fail with it. */
interface Api {
  runs: any[];
  listError?: string | undefined;
  reportError?: string | undefined;
  /** While set, requests for the run list wait for it. */
  hold?: Promise<void> | undefined;
  /** While set, requests for the report wait for it. */
  holdReport?: Promise<void> | undefined;
}

/** The whole dashboard script, started against the fake API as the served page starts it. */
async function dashboard(api: Api) {
  const { find, context } = page();
  const clock = { now: FIRST };
  context.Date = class extends Date {
    constructor(...args: any[]) {
      if (args.length) super(...(args as [number]));
      else super(clock.now);
    }
    static override now() { return clock.now; }
  };

  const columns = new Map<string, any>();
  find("#board").querySelector = (selector: string) => {
    if (!columns.has(selector)) {
      const column = node("section");
      const list = node("ul");
      list.className = "cards";
      const count = node("span");
      count.className = "count";
      column.append(list, count);
      columns.set(selector, column);
    }
    return columns.get(selector);
  };

  // As served: the status line says the runs are loading, and the panel is closed.
  find("#status").textContent = "Loading runs…";
  find('#details[aria-modal="true"]').hidden = true;

  // Every write to the warning, because a screen reader announces each one.
  const warning = find("#refresh-warning");
  const writes: string[] = [];
  let text = "";
  Object.defineProperty(warning, "textContent", {
    get: () => text,
    set: (value: unknown) => { text = String(value ?? ""); writes.push(text); },
  });

  let tick = () => {};
  let hashchange = () => {};
  context.setInterval = (callback: () => void) => { tick = callback; };
  context.window.addEventListener = (type: string, listener: () => void) => { if (type === "hashchange") hashchange = listener; };
  context.document.querySelectorAll = () => [];
  context.navigator = { clipboard: { writeText: async () => {} } };
  context.location.hash = "#token=t";
  context.window.fetch = async (path: string) => {
    const failed = (error: string) => ({ ok: false, status: 500, json: async () => ({ error }) });
    const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
    if (path === "/api/runs") {
      await api.hold;
      return api.listError ? failed(api.listError) : ok(api.runs);
    }
    if (path === "/api/report") {
      await api.holdReport;
      return api.reportError ? failed(api.reportError) : ok({});
    }
    return ok([]);
  };
  runDashboard(context);
  await settle();

  const cards = (): any[] => [...columns.values()].flatMap((column) => column.querySelector(".cards").children);
  return {
    clock,
    writes,
    warning: (): string => warning.textContent,
    status: (): string => find("#status").textContent,
    cards,
    async refresh() {
      tick();
      await settle();
      await settle();
    },
    async type(value: string) {
      const input = find("#filter");
      input.value = value;
      input.fire("input");
      await settle();
    },
    async copy() {
      const button = cards().flatMap((card) => all(card)).find((n: any) => n.tag === "button" && n.textContent === "Copy");
      expect(button, "a card has a Copy button").toBeDefined();
      button.click();
      await settle();
    },
    async changeToken(token: string) {
      context.location.hash = `#token=${token}`;
      hashchange();
      await settle();
    },
  };
}

describe("refresh warning", () => {
  // scenario: refresh-warning/failed-refresh
  it("shows the error and the time of the last successful refresh, and keeps the cards", async () => {
    const api: Api = { runs: [waitingRun] };
    const d = await dashboard(api);
    d.clock.now = FIRST + MINUTE;
    await d.refresh();
    expect(d.warning()).toBe("");

    d.clock.now = FIRST + 5 * MINUTE;
    api.listError = "Server gone.";
    await d.refresh();
    expect(d.warning()).toBe(stale(FIRST + MINUTE, "Server gone."));
    expect(d.cards()).toHaveLength(1);
  });

  // scenario: refresh-warning/failed-refresh
  it("shows the time the run list arrived, not the later time the report completed", async () => {
    const api: Api = { runs: [waitingRun] };
    const d = await dashboard(api);

    let answerList = () => {};
    let answerReport = () => {};
    api.hold = new Promise<void>((resolve) => { answerList = resolve; });
    api.holdReport = new Promise<void>((resolve) => { answerReport = resolve; });
    d.clock.now = FIRST + MINUTE;
    await d.refresh();
    d.clock.now = FIRST + 2 * MINUTE;
    answerList();
    await settle();
    await settle();
    d.clock.now = FIRST + 4 * MINUTE;
    answerReport();
    await settle();
    await settle();

    api.hold = undefined;
    api.holdReport = undefined;
    api.listError = "Server gone.";
    d.clock.now = FIRST + 5 * MINUTE;
    await d.refresh();
    expect(d.warning()).toBe(stale(FIRST + 2 * MINUTE, "Server gone."));
  });

  // scenario: refresh-warning/filtering-and-copying-keep-the-warning
  it("leaves the warning alone while the status line reports filtering and copying", async () => {
    const api: Api = { runs: [waitingRun] };
    const d = await dashboard(api);
    api.listError = "Server gone.";
    await d.refresh();
    const shown = stale(FIRST, "Server gone.");
    expect(d.warning()).toBe(shown);
    const written = d.writes.length;

    await d.type("login");
    expect(d.status()).toBe("Showing 1 of 1 runs.");
    expect(d.warning()).toBe(shown);

    await d.copy();
    expect(d.status()).toBe("Command copied.");
    expect(d.warning()).toBe(shown);
    expect(d.writes).toHaveLength(written);
  });

  // scenario: refresh-warning/repeated-failure
  it("does not write the warning again when the next refresh fails the same way", async () => {
    const api: Api = { runs: [waitingRun] };
    const d = await dashboard(api);
    api.listError = "Server gone.";
    d.clock.now = FIRST + MINUTE;
    await d.refresh();
    const shown = stale(FIRST, "Server gone.");
    expect(d.warning()).toBe(shown);
    const written = d.writes.length;

    d.clock.now = FIRST + 2 * MINUTE;
    await d.refresh();
    expect(d.warning()).toBe(shown);
    expect(d.writes).toHaveLength(written);
  });

  // scenario: refresh-warning/successful-refresh-clears-the-warning
  it("empties the warning after a success, and shows that success's time at the next failure", async () => {
    const api: Api = { runs: [waitingRun] };
    const d = await dashboard(api);
    api.listError = "Server gone.";
    await d.refresh();
    expect(d.warning()).toBe(stale(FIRST, "Server gone."));

    api.listError = undefined;
    d.clock.now = FIRST + 3 * MINUTE;
    await d.refresh();
    expect(d.warning()).toBe("");

    api.listError = "Server gone.";
    d.clock.now = FIRST + 4 * MINUTE;
    await d.refresh();
    expect(d.warning()).toBe(stale(FIRST + 3 * MINUTE, "Server gone."));
  });

  // scenario: refresh-warning/successful-refresh-clears-the-warning
  it("empties the warning and shows the new runs while the report is still pending", async () => {
    const api: Api = { runs: [waitingRun] };
    const d = await dashboard(api);
    api.listError = "Server gone.";
    await d.refresh();
    expect(d.warning()).toBe(stale(FIRST, "Server gone."));

    let answerReport = () => {};
    api.holdReport = new Promise<void>((resolve) => { answerReport = resolve; });
    api.listError = undefined;
    api.runs = [{ ...waitingRun, id: "r2", request: "Add signup page" }];
    d.clock.now = FIRST + 3 * MINUTE;
    await d.refresh();
    // The report has not answered yet.
    expect(d.warning()).toBe("");
    const shown = d.cards().flatMap((card) => texts(card));
    expect(shown).toContain("Add signup page");
    expect(shown).not.toContain("Add login page");

    d.clock.now = FIRST + 4 * MINUTE;
    answerReport();
    await settle();
    await settle();
    api.holdReport = undefined;
    api.listError = "Server gone.";
    d.clock.now = FIRST + 5 * MINUTE;
    await d.refresh();
    expect(d.warning()).toBe(stale(FIRST + 3 * MINUTE, "Server gone."));
  });

  // scenario: refresh-warning/report-failure-alone
  it("shows no warning when only the report fails, and counts that refresh as successful", async () => {
    const api: Api = { runs: [waitingRun] };
    const d = await dashboard(api);
    api.reportError = "No report.";
    d.clock.now = FIRST + MINUTE;
    await d.refresh();
    expect(d.warning()).toBe("");
    expect(d.writes.filter(Boolean)).toEqual([]);
    expect(d.cards()).toHaveLength(1);

    api.listError = "Server gone.";
    d.clock.now = FIRST + 2 * MINUTE;
    await d.refresh();
    expect(d.warning()).toBe(stale(FIRST + MINUTE, "Server gone."));
  });

  // scenario: refresh-warning/token-change-clears-the-warning
  it("clears the warning and the last refresh time when the token changes", async () => {
    const api: Api = { runs: [waitingRun] };
    const d = await dashboard(api);
    api.listError = "Server gone.";
    await d.refresh();
    expect(d.warning()).toBe(stale(FIRST, "Server gone."));

    let answer = () => {};
    api.hold = new Promise<void>((resolve) => { answer = resolve; });
    await d.changeToken("u");
    expect(d.warning()).toBe("");
    expect(d.status()).toBe("Loading runs…");

    answer();
    await settle();
    await settle();
    expect(d.warning()).toBe(neverLoaded("Server gone."));
    expect(d.status()).toBe("");
  });
});

describe("runs not loaded yet", () => {
  // scenario: runs-not-loaded-yet/first-refresh-fails
  it("warns that no refresh has succeeded, and says neither that runs are loading nor that there are none", async () => {
    const d = await dashboard({ runs: [], listError: "Server gone." });
    expect(d.warning()).toBe(neverLoaded("Server gone."));
    expect(d.status()).toBe("");

    await d.type("login");
    expect(d.status()).toBe("");
    expect(d.warning()).toBe(neverLoaded("Server gone."));
  });

  // scenario: runs-not-loaded-yet/no-runs
  it("says there are no runs after an empty list, with no warning, and treats that list as loaded", async () => {
    const api: Api = { runs: [] };
    const d = await dashboard(api);
    expect(d.status()).toBe("No runs yet.");
    expect(d.warning()).toBe("");

    api.listError = "Server gone.";
    d.clock.now = FIRST + MINUTE;
    await d.refresh();
    expect(d.warning()).toBe(stale(FIRST, "Server gone."));
  });
});
