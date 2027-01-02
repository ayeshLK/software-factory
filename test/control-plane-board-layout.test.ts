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

// The board's layout: that no column is marked for having no cards, and what the served markup and styles say
// about column widths, the header row and the board's height. There is no browser, so the styles are read and cascaded here.

/* eslint-disable @typescript-eslint/no-explicit-any */

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { dashboardScript } from "../src/control-plane/page.js";
import { handle } from "../src/control-plane/server.js";
import { RunStore } from "../src/run/store.js";
import { all, serve, settle } from "./support/dashboard.js";

const TOKEN = "a".repeat(64);
const PORT = 43214;
const STATES = ["planning", "awaiting_plan_approval", "building", "awaiting_human", "shipping", "done", "failed"];

const listed = (o: Record<string, unknown>): any => ({ state: "building", request: "", tasksDone: 0, tasksTotal: 1, calls: 1, updatedAt: "2026-01-01T00:00:00Z", ...o });

function getPage(): string {
  const store = new RunStore(join(mkdtempSync(join(tmpdir(), "sf-cp-layout-")), "runs"), () => new Date(Date.UTC(2026, 0, 1)));
  const r = handle({ method: "GET", path: "/", headers: { host: `127.0.0.1:${PORT}` } } as never, { store, token: TOKEN, port: PORT } as never) as unknown as {
    status: number; body: unknown;
  };
  expect(r.status).toBe(200);
  return String(r.body);
}

// ---- the served markup ----

interface El { tag: string; attrs: Record<string, string>; parent: El | null; children: El[] }

const VOID = new Set(["meta", "link", "input", "br", "hr", "img"]);

function parse(html: string): El[] {
  const root: El = { tag: "#root", attrs: {}, parent: null, children: [] };
  const found: El[] = [];
  let current = root;
  // Repeated until nothing changes, so that removing one comment cannot leave another behind.
  let uncommented = html;
  for (let before = ""; before !== uncommented;) {
    before = uncommented;
    uncommented = uncommented.replace(/<!--[\s\S]*?-->/g, "");
  }
  const markup = uncommented.replace(/(<style[^>]*>)[\s\S]*?<\/style>/g, "$1</style>");
  for (const [, closing, name, rest] of markup.matchAll(/<(\/?)([a-zA-Z][\w-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g)) {
    const tag = name!.toLowerCase();
    if (closing) {
      let open: El | null = current;
      while (open && open.tag !== tag) open = open.parent;
      if (open?.parent) current = open.parent;
      continue;
    }
    const attrs: Record<string, string> = {};
    for (const [, key, a, b, c] of rest!.matchAll(/([\w:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'/>]+)))?/g)) attrs[key!] = a ?? b ?? c ?? "";
    const el: El = { tag, attrs, parent: current, children: [] };
    current.children.push(el);
    found.push(el);
    if (!VOID.has(tag) && !rest!.trimEnd().endsWith("/")) current = el;
  }
  return found;
}

const hasClass = (el: El, name: string) => (el.attrs.class ?? "").split(/\s+/).includes(name);
const under = (el: El): El[] => el.children.flatMap((child) => [child, ...under(child)]);
const columnsOf = (els: El[]) => els.filter((el) => hasClass(el, "column"));

// ---- the served styles ----

interface Rule { selector: string; declarations: [string, string][]; conditional: boolean }

/** Splits the shorthands the checks ask about into their longhands. */
function expand(property: string, value: string): [string, string][] {
  const parts = value.split(/\s+/);
  if (property === "overflow") return [["overflow-x", parts[0]!], ["overflow-y", parts[1] ?? parts[0]!]];
  if (property === "flex-flow") {
    return parts.map((p): [string, string] => [/wrap/.test(p) ? "flex-wrap" : "flex-direction", p]);
  }
  if (property !== "flex") return [[property, value]];
  const [grow, shrink, basis] =
    value === "none" ? ["0", "0", "auto"]
    : value === "auto" ? ["1", "1", "auto"]
    : parts.length === 3 ? parts
    : parts.length === 2 ? (/^[\d.]+$/.test(parts[1]!) ? [parts[0], parts[1], "0"] : [parts[0], "1", parts[1]])
    : /^[\d.]+$/.test(value) ? [value, "1", "0"] : ["1", "1", value];
  return [["flex-grow", grow!], ["flex-shrink", shrink!], ["flex-basis", basis!]];
}

function rules(page: string): Rule[] {
  const css = [...page.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join("\n").replace(/\/\*[\s\S]*?\*\//g, "");
  const out: Rule[] = [];
  const read = (text: string, conditional: boolean) => {
    let depth = 0;
    let start = 0;
    let open = 0;
    for (let i = 0; i < text.length; i++) {
      if (text[i] === "{" && depth++ === 0) open = i;
      if (text[i] !== "}" || --depth !== 0) continue;
      const prelude = text.slice(start, open).trim();
      const body = text.slice(open + 1, i);
      start = i + 1;
      if (prelude.startsWith("@")) {
        if (/^@(media|supports|container)/.test(prelude)) read(body, true);
        continue;
      }
      const declarations = body.split(";").flatMap((d) => {
        const colon = d.indexOf(":");
        if (colon < 0) return [];
        return expand(d.slice(0, colon).trim().toLowerCase(), d.slice(colon + 1).replace(/!important/, "").trim());
      });
      for (const selector of prelude.split(",")) out.push({ selector: selector.trim(), declarations, conditional });
    }
  };
  read(css, false);
  return out;
}

const SIMPLE = /\*|::?[\w-]+(?:\([^)]*\))?|\[[^\]]*\]|[#.]?[\w-]+/g;

function matchesCompound(el: El, compound: string): boolean {
  return (compound.match(SIMPLE) ?? []).every((part) => {
    if (part === "*") return true;
    if (part.startsWith(":")) return part === ":root" && el.tag === "html";
    if (part.startsWith("#")) return el.attrs.id === part.slice(1);
    if (part.startsWith(".")) return hasClass(el, part.slice(1));
    if (part.startsWith("[")) {
      const [, name, value] = /^\[\s*([\w-]+)\s*(?:=\s*["']?([^"'\]]*)["']?)?\s*\]$/.exec(part) ?? [];
      return name !== undefined && name in el.attrs && (value === undefined || el.attrs[name] === value);
    }
    return el.tag === part.toLowerCase();
  });
}

/** Whether a selector applies to an element; `>` is read as a descendant, and sibling selectors never apply. */
function matches(el: El, selector: string): boolean {
  if (/[+~](?![^[]*\])/.test(selector)) return false;
  const compounds = selector.replace(/\s*>\s*/g, " ").split(/\s+/);
  if (!matchesCompound(el, compounds.pop()!)) return false;
  let ancestor = el.parent;
  for (const compound of compounds.reverse()) {
    while (ancestor && !matchesCompound(ancestor, compound)) ancestor = ancestor.parent;
    if (!ancestor) return false;
    ancestor = ancestor.parent;
  }
  return true;
}

const specificity = (selector: string): number =>
  (selector.match(SIMPLE) ?? []).reduce((sum, p) => sum + (p === "*" ? 0 : p.startsWith("#") ? 10000 : /^[.[:]/.test(p) ? 100 : 1), 0);

/** The declarations that win for an element outside any media query. */
function style(all: Rule[], el: El): Record<string, string> {
  const winning = all.filter((r) => !r.conditional && matches(el, r.selector)).sort((a, b) => specificity(a.selector) - specificity(b.selector));
  return Object.fromEntries(winning.flatMap((r) => r.declarations));
}

/** A length in rem, taking 16px to the rem; NaN for anything else. */
const rem = (value: string | undefined): number => {
  const [, n, unit] = /^([\d.]+)(rem|px)?$/.exec(value ?? "") ?? [];
  if (n === undefined || (!unit && Number(n) !== 0)) return NaN;
  return unit === "px" ? Number(n) / 16 : Number(n);
};

/** The refresh warning of the served page, which must sit between the header and the board, apart from the status line. */
function refreshWarning(els: El[]): El {
  const warning = els.find((el) => el.attrs.id === "refresh-warning");
  expect(warning, "the page has #refresh-warning").toBeDefined();
  const siblings = warning!.parent!.children;
  const at = (found: (el: El) => boolean) => siblings.findIndex(found);
  const status = at((el) => el.attrs.id === "status");
  expect(status, "the status line follows the header").toBeGreaterThan(at((el) => el.tag === "header"));
  expect(siblings.indexOf(warning!), "the warning is directly after the status line").toBe(status + 1);
  expect(at((el) => el.attrs.id === "board"), "the board follows the warning").toBeGreaterThan(status + 1);
  expect(warning!.attrs.role).toBe("alert");
  return warning!;
}

// ---- the tests ----

/** Types into the keyword filter, then lets the periodic refresh run. */
async function typeFilter(s: Awaited<ReturnType<typeof serve>>, text: string) {
  const input = s.find("#filter");
  input.value = text;
  input.fire("input");
  await settle();
  await s.refresh();
}

/** The properties that can change how wide a column is. */
const SIZING = /^(width|min-width|max-width|inline-size|min-inline-size|max-inline-size|flex-grow|flex-shrink|flex-basis|grid-column.*|grid-area|zoom|margin.*|padding.*|border(-(left|right|inline|inline-start|inline-end))?(-width)?|box-sizing)$/;

/** What a column's marks and classes are, so that two renders can be compared. */
const marksOf = (column: any) => ({
  dataset: { ...column.dataset },
  attributes: { ...column.attributes },
  className: column.className as string,
});

describe("equal column widths", () => {
  // scenario: equal-column-widths/one-width-for-every-column
  it("gives all seven columns the same width rules, 15rem at least, in a board that scrolls sideways", () => {
    const page = getPage();
    const els = parse(page);
    const css = rules(page);
    const columns = columnsOf(els);
    expect(columns.map((c) => c.attrs["data-state"])).toEqual(STATES);
    expect(page).not.toContain("data-empty");

    const boardEl = els.find((el) => el.attrs.id === "board")!;
    const board = style(css, boardEl);
    expect(board["overflow-x"]).toMatch(/^(auto|scroll)$/);
    for (const column of columns) expect(column.parent).toBe(boardEl);

    // Every rule that sizes a column, inside media queries too, has to apply to all seven alike.
    const sizing = (column: El) =>
      css.filter((r) => matches(column, r.selector)).flatMap((r) =>
        r.declarations.filter(([property]) => SIZING.test(property)).map(([property, value]) => ({ property, value, conditional: r.conditional })));
    for (const column of columns) {
      const state = column.attrs["data-state"];
      expect(sizing(column), `sizing rules of ${state}`).toEqual(sizing(columns[0]!));
      expect(column.attrs.style, `inline style of ${state}`).toBeUndefined();
      for (const { property, value } of sizing(column)) {
        if (/^max-(width|inline-size)$/.test(property)) expect(value, `${property} of ${state}`).toBe("none");
        if (/^min-(width|inline-size)$/.test(property)) expect(rem(value), `${property} of ${state}`).toBeGreaterThanOrEqual(15);
      }
    }

    const own = style(css, columns[0]!);
    if (board.display === "grid") {
      const track = board["grid-auto-columns"] ?? board["grid-template-columns"] ?? "";
      expect(track).toMatch(/^(repeat\(\s*7\s*,\s*)?minmax\(\s*(15rem|240px)\s*,\s*1fr\s*\)\s*\)?$/);
      // Columns go side by side, not one under another.
      if (!board["grid-template-columns"]) expect(board["grid-auto-flow"]).toMatch(/^column/);
    } else {
      expect(board.display).toBe("flex");
      expect(board["flex-direction"] ?? "row").toBe("row");
      expect(board["flex-wrap"] ?? "nowrap").toBe("nowrap");
      expect(rem(own["min-width"]), "min-width").toBe(15);
      expect(Number(own["flex-grow"]), "flex-grow").toBeGreaterThan(0);
      // The share of the width must not start from what a column holds: an `auto` basis needs a set width.
      const basis = own["flex-basis"] ?? "auto";
      const start = basis === "auto" ? own.width ?? "" : basis;
      expect(start, "the width a column starts from").toMatch(/^(0|[\d.]+(rem|px|%))$/);
    }

    for (const column of columns) {
      const state = column.attrs["data-state"];
      // The heading is everything in the column but its list of cards.
      const heading = under(column).filter((el) => {
        for (let a: El | null = el; a && a !== column; a = a.parent) if (hasClass(a, "cards")) return false;
        return true;
      });
      expect(heading.some((el) => hasClass(el, "count")), `count of ${state}`).toBe(true);
      for (const el of [column, ...heading]) {
        // Rules inside media queries count here too: nothing may hide part of a heading at any width.
        for (const rule of css.filter((r) => matches(el, r.selector))) {
          for (const [property, value] of rule.declarations) {
            const hides =
              (property === "display" && value === "none") ||
              (property === "visibility" && value !== "visible") ||
              (/^overflow-[xy]$/.test(property) && /hidden|clip/.test(value)) ||
              (property === "text-overflow" && value === "ellipsis") ||
              (property === "white-space" && /nowrap|^pre$/.test(value)) ||
              (/line-clamp$/.test(property) && value !== "none") ||
              (/^(opacity|font-size|width|height|max-height)$/.test(property) && /^0(px|rem|em|%)?$/.test(value));
            expect(hides, `${rule.selector} { ${property}: ${value} }`).toBe(false);
          }
        }
      }
    }
  });

  // scenario: equal-column-widths/width-does-not-follow-the-cards
  it("never marks a column for having no cards, while the counts follow the filter", async () => {
    const s = await serve({ runs: [listed({ id: "run-1", request: "Add login page" })] });
    const check = (building: number) => {
      for (const state of STATES) {
        const column = s.column(state);
        expect(marksOf(column), state).toEqual({ dataset: {}, attributes: {}, className: "" });
        expect(column.classList.contains("empty"), state).toBe(false);
        expect(column.querySelector(".count").textContent, `count of ${state}`)
          .toMatch(new RegExp(`^${state === "building" ? building : 0}\\b`));
      }
    };
    check(1);
    await typeFilter(s, "no such run");
    expect(s.cards()).toHaveLength(0);
    check(0);
    await typeFilter(s, "");
    expect(s.cards()).toHaveLength(1);
    check(1);

    // Nor do the styles pick out a column without cards by what it holds.
    const sized = rules(getPage()).filter((r) =>
      /\.column\b|data-state/.test(r.selector) && /:empty|:has\(|data-empty/.test(r.selector) && r.declarations.some(([p]) => SIZING.test(p)));
    expect(sized.map((r) => r.selector)).toEqual([]);
    expect(dashboardScript).not.toMatch(/dataset\.empty|data-empty/);
  });
});

describe("page layout", () => {
  // scenario: page-layout/header-row
  it("holds the title, the three figures, the three shortcuts and the filter in a header laid out as a wrapping row", async () => {
    const page = getPage();
    const els = parse(page);
    const header = els.find((el) => el.tag === "header");
    expect(header).toBeDefined();
    const inHeader = [header!, ...under(header!)];
    expect(inHeader.some((el) => el.tag === "h1")).toBe(true);
    expect(inHeader.some((el) => el.tag === "input" && el.attrs.id === "filter")).toBe(true);
    for (const state of ["awaiting_plan_approval", "awaiting_human", "failed"]) {
      expect(inHeader.some((el) => el.tag === "button" && el.attrs.id === `shortcut-${state}`), `shortcut of ${state}`).toBe(true);
    }

    // The figures are whatever the script fills with the run count (5) and the two figures the report has no data
    // for (n/a). Each of those elements has to be in the header. The shortcuts' counts are not among the figures.
    const runs = [1, 2, 3, 4, 5].map((n) => listed({ id: `run-${n}` }));
    const s = await serve({ runs });
    const filled = [...s.elements].filter(([selector]) => !/^#(detail|decision|board|shortcut|heading)/.test(selector));
    const holders = filled.filter(([, n]) => all(n).some((c: any) => /^5$|\bn\/a\b/.test(c.textContent))).map(([selector]) => selector);
    expect(holders).toHaveLength(3);
    for (const selector of holders) {
      expect(inHeader.some((el) => matches(el, selector)), `${selector} is in the header`).toBe(true);
    }

    const laidOut = style(rules(page), header!);
    expect(laidOut.display).toBe("flex");
    expect(laidOut["flex-direction"] ?? "row").toBe("row");
    expect(laidOut["flex-wrap"]).toBe("wrap");
    // The warning comes below the header's row and is no part of it.
    expect(inHeader).not.toContain(refreshWarning(els));
  });

  // scenario: page-layout/board-height
  it("makes the page as tall as the window and gives the board the height that is left, with its own scrolling", () => {
    const page = getPage();
    const els = parse(page);
    const css = rules(page);
    const board = els.find((el) => el.attrs.id === "board")!;
    // The height that is left is what the header with its shortcuts does not take.
    expect(els.some((el) => el.attrs.id === "shortcut-failed"), "the header has its shortcuts").toBe(true);

    // Walk up from the board to the element that is as tall as the window; every step takes the remaining height.
    let child = board;
    let full = false;
    while (!full && child.parent && child.parent.tag !== "#root") {
      const parent = child.parent;
      const outer = style(css, parent);
      expect(outer.display, `display of <${parent.tag}>`).toBe("flex");
      expect(outer["flex-direction"], `direction of <${parent.tag}>`).toBe("column");
      expect(Number(style(css, child)["flex-grow"]), `flex-grow of <${child.tag}>`).toBeGreaterThanOrEqual(1);
      full = /^100[dsl]?vh$/.test(outer.height ?? "");
      child = parent;
    }
    expect(full, "a container of the board is as tall as the window").toBe(true);

    const own = style(css, board);
    expect(own["overflow-x"]).toMatch(/^(auto|scroll)$/);
    expect(own["overflow-y"]).toMatch(/^(auto|scroll)$/);
    expect(page).not.toContain("65vh");
    // The warning takes only its own height, so the board gets what the header, status line and warning leave.
    expect(style(css, refreshWarning(els))["flex-grow"] ?? "0").toBe("0");
  });
});
