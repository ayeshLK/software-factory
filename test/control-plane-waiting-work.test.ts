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

// The header's counts of waiting and failed work, the shortcuts that lead from them to their columns, and the
// message in a column whose runs the filter hides. The real script runs in node:vm against the DOM stand-ins, and
// the served markup is read as text.

/* eslint-disable @typescript-eslint/no-explicit-any */

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { handle } from "../src/control-plane/server.js";
import { RunStore } from "../src/run/store.js";
import { all, serve, settle } from "./support/dashboard.js";

const STATES = ["planning", "awaiting_plan_approval", "building", "awaiting_human", "shipping", "done", "failed"];
const SHORTCUTS = [
  ["awaiting_plan_approval", "Plan approval"],
  ["awaiting_human", "Needs you"],
  ["failed", "Failed"],
] as const;

const listed = (o: Record<string, unknown>): any => ({ state: "building", request: "", tasksDone: 0, tasksTotal: 1, calls: 1, updatedAt: "2026-01-01T00:00:00Z", ...o });

function getPage(): string {
  const store = new RunStore(join(mkdtempSync(join(tmpdir(), "sf-cp-waiting-")), "runs"), () => new Date(Date.UTC(2026, 0, 1)));
  const port = 43216;
  const r = handle({ method: "GET", path: "/", headers: { host: `127.0.0.1:${port}` } } as never, { store, token: "a".repeat(64), port } as never) as unknown as {
    body: unknown;
  };
  return String(r.body);
}

type Served = Awaited<ReturnType<typeof serve>>;

/** Types into the keyword filter, without waiting for a refresh. */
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

const counts = (s: Served): string[] => SHORTCUTS.map(([state]) => s.find(`#shortcut-count-${state}`).textContent);

const list = (s: Served, state: string): any => s.column(state).querySelector(".cards");
const cardIds = (s: Served, state: string): string[] => list(s, state).children.map((c: any) => c.dataset.runId).filter(Boolean);
const columnCount = (s: Served, state: string): string => s.column(state).querySelector(".count").textContent;

/** The messages about hidden runs in a column. */
const notices = (s: Served, state: string): any[] => all(s.column(state)).filter((n: any) => n.className === "filter-notice");
const noticeStates = (s: Served): string[] => STATES.filter((state) => notices(s, state).length > 0);

const heading = (s: Served, state: string): any => s.find(`#heading-${state}`);
const focused = (s: Served): any => s.context.document.activeElement;

/** The Clear filter button of the one message in a column, after checking the message's shape and text. */
function noticeButton(s: Served, state: string, hidden: number): any {
  const items = list(s, state).children;
  expect(items, `the message is all that the ${state} list holds`).toHaveLength(1);
  expect(items[0].tag).toBe("li");
  expect(items[0].className).toBe("filter-notice");
  const inside = all(items[0]);
  expect(inside.filter((n: any) => n.tag === "p").map((n: any) => n.textContent)).toEqual([`Runs hidden by the filter: ${hidden}.`]);
  const buttons = inside.filter((n: any) => n.tag === "button");
  expect(buttons.map((b: any) => b.textContent)).toEqual(["Clear filter"]);
  return buttons[0];
}

const twoWaiting = () => [
  listed({ id: "h-1", state: "awaiting_human", request: "Alpha", driving: false }),
  listed({ id: "h-2", state: "awaiting_human", request: "Beta", driving: false }),
];

describe("waiting work counts", () => {
  // scenario: waiting-work-counts/one-stopped-plan
  it("counts a stopped plan under Plan approval, and shows 0 for the other two", async () => {
    const s = await serve({ runs: [listed({ id: "p-1", state: "awaiting_plan_approval", driving: false })] });
    expect(counts(s)).toEqual(["1", "0", "0"]);
  });

  // scenario: waiting-work-counts/what-each-count-includes
  it("counts driven, undriven, ship approval and finished runs", async () => {
    const s = await serve({
      runs: [
        listed({ id: "p-1", state: "awaiting_plan_approval", driving: true }),
        listed({ id: "p-2", state: "awaiting_plan_approval", driving: false }),
        listed({ id: "h-1", state: "awaiting_human", resumeTo: "shipping", driving: false }),
        listed({ id: "h-2", state: "awaiting_human", resumeTo: "building", driving: true }),
        listed({ id: "h-3", state: "awaiting_human", resumeTo: "building", driving: false }),
        listed({ id: "f-1", state: "failed", finishedAt: "2026-01-02T00:00:00Z" }),
        listed({ id: "f-2", state: "failed" }),
        listed({ id: "b-1", state: "building" }),
      ],
    });
    expect(counts(s)).toEqual(["2", "3", "2"]);
  });

  // scenario: waiting-work-counts/counts-ignore-the-filter
  it("keeps the header's counts while the filter empties the columns", async () => {
    const s = await serve({ runs: SHORTCUTS.map(([state], i) => listed({ id: `r-${i}`, state })) });
    await type(s, "zzz");
    for (const refreshed of [false, true]) {
      if (refreshed) await s.refresh();
      for (const [state] of SHORTCUTS) expect(columnCount(s, state), state).toBe("0");
      expect(counts(s)).toEqual(["1", "1", "1"]);
    }
  });

  // scenario: waiting-work-counts/counts-before-and-without-the-report
  it("shows n/a until the run list loads, and then the counts without waiting for the report", async () => {
    const page = getPage();
    let answer: (runs: any[]) => void = () => {};
    const runs = new Promise<any[]>((resolve) => { answer = resolve; });
    const s = await serve({ runs: runs as unknown as any[], report: new Promise(() => {}) });
    // An element the script has not written still holds what the page was served with.
    const shown = SHORTCUTS.map(([state]) => {
      const served = new RegExp(`id="shortcut-count-${state}"[^>]*>([^<]*)<`).exec(page);
      expect(served, `the page serves the count of ${state}`).not.toBeNull();
      return s.find(`#shortcut-count-${state}`).textContent || served![1]!.trim();
    });
    expect(shown).toEqual(["n/a", "n/a", "n/a"]);

    answer([listed({ id: "h-1", state: "awaiting_human" })]);
    await settle();
    await settle();
    expect(counts(s)).toEqual(["0", "1", "0"]);
  });

  // scenario: waiting-work-counts/counts-after-a-token-change
  it("goes back to n/a when the token changes, until a list loads with the new token", async () => {
    const server = { runs: [listed({ id: "h-1", state: "awaiting_human" })] as any };
    const s = await serve(server);
    expect(counts(s)[1]).toBe("1");

    server.runs = new Promise(() => {});
    await s.navigate("#token=u");
    expect(counts(s)).toEqual(["n/a", "n/a", "n/a"]);
    await s.refresh();
    expect(counts(s)).toEqual(["n/a", "n/a", "n/a"]);
  });
});

describe("waiting work shortcuts", () => {
  /** Records how the heading is focused, which the stand-in's own focus() does not keep. */
  function watchFocus(s: Served, state: string): unknown[] {
    const calls: unknown[] = [];
    const element = heading(s, state);
    const focus = element.focus;
    element.focus = (options?: unknown) => { calls.push(options); focus(); };
    return calls;
  }

  // scenario: waiting-work-shortcuts/shortcut-leads-to-its-column
  it("scrolls to the column of the shortcut's name and focuses its heading, each in turn", async () => {
    const s = await serve({ runs: SHORTCUTS.map(([state], i) => listed({ id: `r-${i}`, state })) });
    const done: string[] = [];
    for (const [state] of SHORTCUTS) {
      const focusCalls = watchFocus(s, state);
      await activate(s, state);
      done.push(state);
      expect(s.column(state).scrolls, state).toEqual([{ block: "start", inline: "start" }]);
      expect(focused(s), state).toBe(heading(s, state));
      expect(focusCalls, state).toEqual([{ preventScroll: true }]);
      for (const other of STATES.filter((x) => !done.includes(x))) expect(s.column(other).scrolls, other).toEqual([]);
      expect(s.find("#filter").value).toBe("");
      expect(noticeStates(s)).toEqual([]);
    }
  });

  // scenario: waiting-work-shortcuts/shortcut-with-a-count-of-0
  it("leads to an empty column too, which says nothing about the filter", async () => {
    const s = await serve({ runs: [listed({ id: "b-1", request: "Alpha" })] });
    for (const text of ["", "zzz"]) {
      await type(s, text);
      await activate(s, "failed");
      expect(s.find("#shortcut-count-failed").textContent).toBe("0");
      expect(s.column("failed").scrolls.length).toBeGreaterThan(0);
      expect(focused(s)).toBe(heading(s, "failed"));
      expect(list(s, "failed").children).toEqual([]);
      expect(s.find("#filter").value).toBe(text);
    }
  });

  // scenario: waiting-work-shortcuts/shortcuts-work-from-the-keyboard
  it("serves each shortcut as a button, in order, and headings that only a script can focus", () => {
    const page = getPage();
    const header = /<header[\s>][\s\S]*?<\/header>/.exec(page)?.[0] ?? "";
    const buttons = [...header.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)].filter(([, attrs]) => /\bid="shortcut-/.test(attrs!));
    expect(buttons.map(([, attrs]) => /\bid="([^"]*)"/.exec(attrs!)![1])).toEqual(SHORTCUTS.map(([state]) => `shortcut-${state}`));
    for (const [i, [, attrs, inside]] of buttons.entries()) {
      const [state, name] = SHORTCUTS[i]!;
      expect(attrs, state).toMatch(/\btype="button"/);
      expect(attrs, state).not.toMatch(/\btabindex=|\sdisabled\b|\shidden\b/);
      expect(inside, state).toContain(name);
      expect(inside, state).toMatch(new RegExp(`id="shortcut-count-${state}"`));
    }
    for (const state of STATES) {
      const tag = new RegExp(`<[a-z][a-z0-9]*\\b[^>]*\\bid="heading-${state}"[^>]*>`).exec(page)?.[0];
      expect(tag, `heading of ${state}`).toMatch(/\btabindex="-1"/);
    }
    // A mouse or touch user also sees where the shortcut led, so the outline is not for :focus-visible alone.
    const css = [...page.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join("\n").replace(/\/\*[\s\S]*?\*\//g, "");
    const outlined = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter(([, , body]) => /(^|;)\s*outline(-style|-width|-color)?\s*:\s*(?!none\b|0\b)/.test(body!))
      .flatMap(([, selectors]) => selectors!.split(",").map((x) => x.trim()));
    for (const state of STATES) {
      const [, tag, attrs] = new RegExp(`<([a-z][a-z0-9]*)\\b([^>]*\\bid="heading-${state}"[^>]*)>`).exec(page)!;
      const classes = (/\bclass="([^"]*)"/.exec(attrs!)?.[1] ?? "").split(/\s+/);
      // The last compound of a selector is the part that names the element itself.
      const names = (selector: string) => {
        const last = selector.split(/[\s>+~]+/).pop()!;
        if (!/:focus(?![-\w])/.test(last)) return false;
        const parts = last.replace(/:focus(?![-\w])/, "").match(/\*|\[[^\]]*\]|[#.]?[\w-]+/g) ?? [];
        return parts.every((part) =>
          part === "*" || part === tag || part === `#heading-${state}` || (part.startsWith(".") && classes.includes(part.slice(1))) ||
          /^\[(tabindex|id\^=)/.test(part));
      };
      expect(outlined.some(names), `a focused heading of ${state} is outlined`).toBe(true);
    }
  });
});

describe("chosen column hidden by the filter", () => {
  /** A board with two runs that need a person, both hidden, after the Needs you shortcut. */
  async function hiddenBoard(extra: any[] = []) {
    const server = { runs: [...twoWaiting(), ...extra] };
    const s = await serve(server);
    await type(s, "zzz");
    await activate(s, "awaiting_human");
    return { server, s };
  }

  // scenario: chosen-column-hidden-by-the-filter/hidden-column-says-so
  it("says in that column alone how many runs the filter hides, and keeps the filter", async () => {
    const { s } = await hiddenBoard([listed({ id: "f-1", state: "failed", request: "Gamma" }), listed({ id: "b-1", request: "Delta" })]);
    noticeButton(s, "awaiting_human", 2);
    expect(noticeStates(s)).toEqual(["awaiting_human"]);
    expect(focused(s)).toBe(heading(s, "awaiting_human"));
    expect(s.find("#filter").value).toBe("zzz");
    expect(columnCount(s, "awaiting_human")).toBe("0");
  });

  // scenario: chosen-column-hidden-by-the-filter/clearing-from-the-column
  it("empties the filter from the column's button, shows the runs and focuses the heading", async () => {
    const { s } = await hiddenBoard();
    const button = noticeButton(s, "awaiting_human", 2);
    // A person who activates the button has the focus on it, not on the heading any more.
    button.focus();
    expect(focused(s)).toBe(button);
    button.fire("click");
    await settle();
    expect(s.find("#filter").value).toBe("");
    expect(cardIds(s, "awaiting_human")).toEqual(["h-1", "h-2"]);
    expect(noticeStates(s)).toEqual([]);
    expect(focused(s)).toBe(heading(s, "awaiting_human"));
    await s.refresh();
    expect(cardIds(s, "awaiting_human")).toEqual(["h-1", "h-2"]);
    expect(noticeStates(s)).toEqual([]);
  });

  // scenario: chosen-column-hidden-by-the-filter/message-kept-across-a-refresh
  it("keeps the message and the focus on its button across a refresh", async () => {
    const { s } = await hiddenBoard();
    const button = noticeButton(s, "awaiting_human", 2);
    const cards = list(s, "awaiting_human");
    const item = cards.children[0];
    button.focus();
    // As in a browser, removing the focused element, or moving it by inserting it again, takes its focus away.
    for (const method of ["append", "replaceChildren"]) {
      const original = cards[method].bind(cards);
      cards[method] = (...items: any[]) => {
        const moved = method === "append" ? items : cards.children;
        if (moved.some((child: any) => all(child).includes(focused(s)))) s.context.document.activeElement = null;
        original(...items);
      };
    }
    await s.refresh();
    await s.refresh();
    expect(cards.children).toHaveLength(1);
    expect(cards.children[0]).toBe(item);
    expect(noticeButton(s, "awaiting_human", 2)).toBe(button);
    expect(focused(s)).toBe(button);
    expect(s.find("#filter").value).toBe("zzz");
  });

  // scenario: chosen-column-hidden-by-the-filter/message-goes-away
  it("drops the message when the filter text changes, even to one that hides the same runs", async () => {
    const { s } = await hiddenBoard();
    noticeButton(s, "awaiting_human", 2);
    await type(s, "yyy");
    expect(noticeStates(s)).toEqual([]);
    await s.refresh();
    expect(noticeStates(s)).toEqual([]);
    // Nor does the first text bring it back: a shortcut has to be activated again.
    await type(s, "zzz");
    expect(noticeStates(s)).toEqual([]);
  });

  // scenario: chosen-column-hidden-by-the-filter/message-goes-away
  it("drops the message when another shortcut is activated", async () => {
    const { s } = await hiddenBoard([listed({ id: "f-1", state: "failed", request: "Gamma" })]);
    noticeButton(s, "awaiting_human", 2);
    await activate(s, "failed");
    expect(noticeStates(s)).toEqual(["failed"]);
    expect(list(s, "awaiting_human").children).toEqual([]);
    noticeButton(s, "failed", 1);
    await s.refresh();
    expect(noticeStates(s)).toEqual(["failed"]);
  });

  // scenario: chosen-column-hidden-by-the-filter/message-goes-away
  it("drops the message when a refresh brings a run in that column which the filter matches", async () => {
    const { server, s } = await hiddenBoard();
    noticeButton(s, "awaiting_human", 2);
    server.runs = [...twoWaiting(), listed({ id: "h-3", state: "awaiting_human", request: "zzz", driving: false })];
    await s.refresh();
    expect(noticeStates(s)).toEqual([]);
    expect(cardIds(s, "awaiting_human")).toEqual(["h-3"]);
    expect(list(s, "awaiting_human").children).toHaveLength(1);
  });

  // scenario: chosen-column-hidden-by-the-filter/chosen-column-still-shows-a-run
  it("shows no message when the filter leaves a run in the chosen column", async () => {
    const s = await serve({ runs: twoWaiting() });
    await type(s, "alpha");
    await activate(s, "awaiting_human");
    expect(focused(s)).toBe(heading(s, "awaiting_human"));
    expect(cardIds(s, "awaiting_human")).toEqual(["h-1"]);
    expect(list(s, "awaiting_human").children).toHaveLength(1);
    expect(noticeStates(s)).toEqual([]);
    expect(s.find("#filter").value).toBe("alpha");
  });
});

interface Markup { tag: string; attrs: Record<string, string>; parent: Markup | null; content: (Markup | string)[] }

/** The elements of the served markup, each with its attributes and what it holds, text included. */
function markup(page: string): Markup[] {
  let html = page;
  // Repeated until nothing changes, so that one removal cannot leave another comment, style or script behind.
  for (let before = ""; before !== html;) {
    before = html;
    html = html.replace(/<!--[\s\S]*?-->/g, "").replace(/<(style|script)\b[^>]*>[\s\S]*?<\/\1>/g, "");
  }
  const root: Markup = { tag: "#root", attrs: {}, parent: null, content: [] };
  const found: Markup[] = [];
  let current = root;
  for (const [, closing, name, rest, text] of html.matchAll(/<(\/?)([a-zA-Z][\w-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>|([^<]+)/g)) {
    if (text !== undefined) {
      current.content.push(text);
      continue;
    }
    const tag = name!.toLowerCase();
    if (closing) {
      let open: Markup | null = current;
      while (open && open.tag !== tag) open = open.parent;
      if (open?.parent) current = open.parent;
      continue;
    }
    const attrs: Record<string, string> = {};
    for (const [, key, a, b] of rest!.matchAll(/([\w:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/g)) attrs[key!] = a ?? b ?? "";
    const el: Markup = { tag, attrs, parent: current, content: [] };
    current.content.push(el);
    found.push(el);
    if (!/^(meta|link|input|br|hr|img)$/.test(tag) && !rest!.trimEnd().endsWith("/")) current = el;
  }
  return found;
}

const ancestors = (el: Markup): Markup[] => (el.parent ? [el.parent, ...ancestors(el.parent)] : []);
/** The text an element shows, without the page's title. */
const textOf = (el: Markup): string => (el.tag === "h1" ? "" : el.content.map((c) => (typeof c === "string" ? c : textOf(c))).join(" "));

describe("summary strip without a waiting figure", () => {
  // scenario: summary-strip/no-single-waiting-figure
  it("serves the three labels and no figure for runs that wait for a person", () => {
    const page = getPage();
    for (const label of ["Runs", "First-pass rate", "Total reported cost"]) expect(page).toContain(label);
    expect(page).not.toContain("Waiting for a person");
  });

  // scenario: summary-strip/no-single-waiting-figure
  it("labels Runs, First-pass rate and Total reported cost within the strip itself", async () => {
    const els = markup(getPage());
    // The strip's figures are what the script fills with the run count (5) and, as the report has no data, n/a.
    const s = await serve({ runs: [1, 2, 3, 4, 5].map((n) => listed({ id: `run-${n}` })) });
    const figures = [...s.elements]
      .filter(([selector]) => !/^#(detail|decision|board|shortcut|heading)/.test(selector))
      .filter(([, n]) => all(n).some((c: any) => /^5$|\bn\/a\b/.test(c.textContent)))
      .map(([selector]) => selector);
    expect(figures).toHaveLength(3);
    const served = figures.map((selector) => {
      const el = els.find((e) => selector === `#${e.attrs.id}` || (e.attrs.class ?? "").split(/\s+/).includes(selector.slice(1)));
      expect(el, `the page serves ${selector}`).toBeDefined();
      return el!;
    });
    // The strip is the closest element that holds all three figures.
    const strip = ancestors(served[0]!).find((a) => served.every((el) => ancestors(el).includes(a)))!;
    const text = textOf(strip).replace(/\s+/g, " ");
    for (const label of [/\bRuns\b/, /\bFirst-pass rate\b/, /\bTotal reported cost\b/]) expect(text).toMatch(label);
    expect(text).not.toContain("Waiting for a person");
  });
});
