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

// The run cards, the keyword filter and the detail panel heading, as the dashboard script draws them. The script
// runs in node:vm against small stand-ins for the DOM (no mocks), as the other panel tests do.

/* eslint-disable @typescript-eslint/no-explicit-any */

import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { boardLogic } from "../src/control-plane/board.js";
import { dashboardScript } from "../src/control-plane/page.js";

const L: any = runInNewContext(`${boardLogic}\n;({ progress, relativeTime, runTitle, matchesFilter })`, {});

const LONG_REQUEST = ("Add a slugify helper for the page links, ".repeat(20)).slice(0, 500);
const TITLE = "Add a slugify helper";
const MARKUP = "Add <img src=x onerror=alert(1)> support";

/** Just enough of a DOM element for the script to build, read back and operate the board. */
function node(tag = "div"): any {
  const attributes: Record<string, string> = {};
  const classes = new Set<string>();
  const listeners: Record<string, (event: any) => void> = {};
  let text = "";
  return {
    tag, children: [] as any[], dataset: {} as Record<string, string>, attributes, className: "", value: "", hidden: false,
    /** As in a browser, assigning textContent stores a string, so a number becomes its digits and null becomes "". */
    get textContent(): string { return text; },
    set textContent(value: unknown) { text = value === null ? "" : String(value); },
    scrollTop: 0, scrollHeight: 0, clientHeight: 0, isConnected: true,
    classList: {
      toggle: (name: string, on: boolean) => (on ? classes.add(name) : classes.delete(name)),
      contains: (name: string) => classes.has(name),
    },
    append(...items: any[]) { this.children.push(...items); },
    replaceChildren(...items: any[]) { this.children = items; },
    setAttribute(name: string, value: string) { attributes[name] = value; },
    getAttribute: (name: string) => attributes[name] ?? null,
    addEventListener(type: string, listener: (event: any) => void) { listeners[type] = listener; },
    /** Runs the listener the script registered for an event type, as a user's input would. */
    fire(type: string) { listeners[type]?.({ type, target: this }); },
    click() { listeners.click?.({ target: { closest: () => null } }); },
    /** Finds a descendant by class or tag, which is all the script asks of a built node. */
    querySelector(selector: string) {
      return all(this).slice(1).find((n) => (selector.startsWith(".") ? n.className === selector.slice(1) : n.tag === selector)) ?? null;
    },
    querySelectorAll: () => [],
    contains: () => false,
    focus() {},
  };
}

const all = (root: any): any[] => [root, ...root.children.flatMap((child: any) => (typeof child === "object" && child ? all(child) : []))];
const texts = (root: any): string[] => all(root).map((n) => n.textContent).filter(Boolean);
const settle = () => new Promise((resolve) => setImmediate(resolve));

/** A document whose elements are made on first use and kept, so a test can read every one the script filled. */
function page() {
  const elements = new Map<string, any>();
  const find = (selector: string) => {
    if (!elements.has(selector)) elements.set(selector, node());
    return elements.get(selector);
  };
  const context: any = {
    document: { querySelector: find, createElement: node, createElementNS: (_: string, tag: string) => node(tag), addEventListener() {}, activeElement: null },
    location: { hash: "", pathname: "/", search: "" },
    history: { replaceState() {} },
    window: { addEventListener() {} },
    setInterval() {},
  };
  return { find, elements, context };
}

/** The whole script on a board that the fake API serves, with columns and cards built as the script builds them. */
async function serve(server: { runs: any[]; details?: Record<string, any> }) {
  const { find, elements, context } = page();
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
  let tick = () => {};
  context.setInterval = (callback: () => void) => { tick = callback; };
  context.location.hash = "#token=t";
  context.window.fetch = async (path: string) => {
    const [, , , id, events] = path.split("/");
    const body = path === "/api/runs" ? server.runs
      : path === "/api/report" ? {}
      : events ? []
      : server.details?.[id!];
    return { ok: body !== undefined, status: body === undefined ? 404 : 200, json: async () => body };
  };
  runInNewContext(dashboardScript, context);
  await settle();
  return {
    find,
    elements,
    column: (state: string): any => columns.get(`[data-state="${state}"]`),
    /** The cards in the building column, in the order the script shows them. */
    cards: (): any[] => columns.get('[data-state="building"]')?.querySelector(".cards").children ?? [],
    refresh: async () => { tick(); await settle(); },
  };
}

/** Types into the keyword filter, then lets the periodic refresh run, as a person would see it. */
async function typeFilter(s: Awaited<ReturnType<typeof serve>>, text: string) {
  const input = s.find("#filter");
  input.value = text;
  input.fire("input");
  await settle();
  await s.refresh();
}

const idsShown = (s: Awaited<ReturnType<typeof serve>>): string[] => s.cards().map((c: any) => c.dataset.runId);
const cardOf = (s: Awaited<ReturnType<typeof serve>>, id: string): any => s.cards().find((c: any) => c.dataset.runId === id)!;
const titleOf = (card: any): string => card.querySelector(".card-title").textContent;

/** A run as the list API serves it; every run here is building. */
const listed = (o: Record<string, unknown>): any => ({ state: "building", request: "", tasksDone: 0, tasksTotal: 1, calls: 1, updatedAt: "2026-01-01T00:00:00Z", ...o });

/** A run as the detail API serves it. */
const detail = (o: Record<string, unknown>): any => ({ id: "run-1", state: "building", tasks: [], ...o });

/** Opens a run's detail panel by clicking its card title, as a person does. */
async function openDetail(s: Awaited<ReturnType<typeof serve>>, id: string) {
  cardOf(s, id).querySelector(".card-title").click();
  await settle();
}

/** The text of every node the detail panel filled. */
const detailTexts = (s: Awaited<ReturnType<typeof serve>>): string[] =>
  [...s.elements].filter(([key]) => key.startsWith("#detail")).flatMap(([, n]) => all(n)).map((n: any) => n.textContent).filter(Boolean);
const detailNodes = (s: Awaited<ReturnType<typeof serve>>): any[] =>
  [...s.elements].filter(([key]) => key.startsWith("#detail")).flatMap(([, n]) => all(n));

describe("run cards", () => {
  // scenario: run-cards/progress-text
  it("shows the progress text of a run with 3 of 6 tasks done, as a percentage", async () => {
    expect(L.progress(3, 6).text).toBe("3 / 6 · 50%");
    const s = await serve({ runs: [listed({ id: "run-1", request: "Add login page", tasksDone: 3, tasksTotal: 6 })] });
    expect(texts(cardOf(s, "run-1"))).toContain("3 / 6 · 50%");
  });

  // scenario: run-cards/no-tasks-yet
  it("reports zero tasks on a run with none yet, without dividing by zero", async () => {
    const s = await serve({ runs: [listed({ id: "run-1", request: "Add login page", tasksDone: 0, tasksTotal: 0 })] });
    const shown = texts(cardOf(s, "run-1"));
    expect(shown.some((t) => /^0 \/ 0\b/.test(t))).toBe(true);
    expect(shown.join(" ")).not.toMatch(/NaN|Infinity/);
  });

  // scenario: run-cards/approved-title-on-the-card
  it("shows the approved title on the card, and not the request", async () => {
    const s = await serve({ runs: [listed({ id: "run-1", title: TITLE, request: LONG_REQUEST })] });
    const card = cardOf(s, "run-1");
    expect(titleOf(card)).toBe(TITLE);
    expect(texts(card)).not.toContain(LONG_REQUEST);
    expect(texts(card).join(" ")).not.toContain(LONG_REQUEST.slice(0, 40));
  });

  // scenario: run-cards/card-without-an-approved-title
  it("falls back to the request as the card title when the run has no approved title", async () => {
    const s = await serve({ runs: [listed({ id: "run-1", request: "Add login page" })] });
    expect(titleOf(cardOf(s, "run-1"))).toBe("Add login page");
    // The same board, with a titled run beside it, so this test is not met by the old card alone.
    const both = await serve({ runs: [listed({ id: "run-2", request: "Add login page" }), listed({ id: "run-3", title: TITLE, request: LONG_REQUEST })] });
    expect(titleOf(cardOf(both, "run-2"))).toBe("Add login page");
    expect(titleOf(cardOf(both, "run-3"))).toBe(TITLE);
  });

  // scenario: run-cards/title-fallback
  it("falls back to the run id when the request is empty and there is no title", async () => {
    expect(L.runTitle({ id: "run-9", request: "" })).toBe("run-9");
    const s = await serve({ runs: [listed({ id: "run-9", request: "" })] });
    expect(titleOf(cardOf(s, "run-9"))).toBe("run-9");
    // Beside a titled run, so the fallback is not met by the old card alone.
    const both = await serve({ runs: [listed({ id: "run-9", request: "" }), listed({ id: "run-10", title: TITLE, request: LONG_REQUEST })] });
    expect(titleOf(cardOf(both, "run-9"))).toBe("run-9");
    expect(titleOf(cardOf(both, "run-10"))).toBe(TITLE);
  });

  // scenario: run-cards/markup-in-a-card-title
  it("shows markup in a card title as typed text, with no image made from it", async () => {
    const s = await serve({ runs: [listed({ id: "run-1", title: MARKUP, request: "Add login" })] });
    const card = cardOf(s, "run-1");
    expect(titleOf(card)).toBe(MARKUP);
    expect(all(card).some((n) => n.tag === "img")).toBe(false);
  });

  // scenario: run-cards/unsafe-pull-request-url
  it("gives a card no pull request link when the URL is not http or https", async () => {
    const s = await serve({ runs: [listed({ id: "run-1", request: "Add login page", pullRequestUrl: "javascript:alert(1)" })] });
    const card = cardOf(s, "run-1");
    expect(all(card).some((n) => n.tag === "a")).toBe(false);
    expect(all(card).some((n) => Object.values(n.attributes as Record<string, string>).some((v) => /javascript:/i.test(v)))).toBe(false);
    expect(all(card).some((n) => typeof n.href === "string" && /javascript:/i.test(n.href))).toBe(false);
  });

  // scenario: run-cards/relative-time
  it("says how long ago a run was updated, as minutes", async () => {
    expect(L.relativeTime("2026-01-01T11:55:00.000Z", new Date("2026-01-01T12:00:00.000Z"))).toBe("5 min ago");
    const updatedAt = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    const s = await serve({ runs: [listed({ id: "run-1", request: "Add login page", updatedAt })] });
    expect(texts(cardOf(s, "run-1"))).toContain("5 min ago");
  });
});

describe("keyword filter", () => {
  // scenario: keyword-filter/filter-matches-request-text
  it("shows only the run whose request contains the text, ignoring case, and the column count follows", async () => {
    const s = await serve({ runs: [listed({ id: "r-login", request: "Add login page" }), listed({ id: "r-ci", request: "Fix CI" })] });
    await typeFilter(s, "login");
    expect(idsShown(s)).toEqual(["r-login"]);
    expect(s.column("building").querySelector(".count").textContent).toMatch(/^1\b/);
    await typeFilter(s, "LOGIN");
    expect(idsShown(s)).toEqual(["r-login"]);
  });

  // scenario: keyword-filter/filter-matches-the-title
  it("matches the approved title, and the request, both shown", async () => {
    const s = await serve({ runs: [listed({ id: "r-slug", title: TITLE, request: "See notes/21.md" }), listed({ id: "r-ci", request: "Fix CI" })] });
    await typeFilter(s, "SLUGIFY");
    expect(idsShown(s)).toEqual(["r-slug"]);
    await typeFilter(s, "notes/21");
    expect(idsShown(s)).toEqual(["r-slug"]);
  });

  // scenario: keyword-filter/empty-filter
  it("shows every run when the filter is empty or only spaces", async () => {
    const s = await serve({ runs: [listed({ id: "r-a", request: "Add login page" }), listed({ id: "r-b", request: "Fix CI" })] });
    await typeFilter(s, "login");
    expect(idsShown(s)).toEqual(["r-a"]);
    await typeFilter(s, "");
    expect(idsShown(s)).toEqual(["r-a", "r-b"]);
    await typeFilter(s, "   ");
    expect(idsShown(s)).toEqual(["r-a", "r-b"]);
  });
});

describe("approved title in the detail panel", () => {
  // scenario: approved-title-in-the-detail-panel/heading-with-a-title
  it("uses the approved title as the heading and shows the whole request", async () => {
    const s = await serve({
      runs: [listed({ id: "run-1", title: TITLE, request: LONG_REQUEST })],
      details: { "run-1": detail({ title: TITLE, idea: LONG_REQUEST }) },
    });
    await openDetail(s, "run-1");
    expect(s.find("#detail-title").textContent).toBe(TITLE);
    expect(detailTexts(s)).toContain(LONG_REQUEST);
  });

  // scenario: approved-title-in-the-detail-panel/heading-without-a-title
  it("uses the request as the heading and in the Request section when there is no title", async () => {
    const s = await serve({
      runs: [listed({ id: "run-1", request: "Add login page" })],
      details: { "run-1": detail({ idea: "Add login page" }) },
    });
    await openDetail(s, "run-1");
    expect(s.find("#detail-title").textContent).toBe("Add login page");
    expect(detailTexts(s).filter((t) => t === "Add login page").length).toBeGreaterThanOrEqual(2);
  });

  // scenario: approved-title-in-the-detail-panel/markup-in-the-heading
  it("shows markup in the heading as typed text, with no image made from it", async () => {
    const s = await serve({
      runs: [listed({ id: "run-1", title: MARKUP, request: "Add login" })],
      details: { "run-1": detail({ title: MARKUP, idea: "Add login" }) },
    });
    await openDetail(s, "run-1");
    expect(s.find("#detail-title").textContent).toBe(MARKUP);
    expect(detailNodes(s).some((n) => n.tag === "img")).toBe(false);
  });
});
