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

// The board's layout: which columns are marked as empty, and what the served markup and styles say about column
// widths, the header row and the board's height. There is no browser, so the styles are read and cascaded here.

/* eslint-disable @typescript-eslint/no-explicit-any */

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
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

describe("narrow empty columns", () => {
  // scenario: narrow-empty-columns/empty-columns-marked
  it("marks the six columns without cards, and unmarks the one with a card", async () => {
    const s = await serve({ runs: [listed({ id: "run-1", request: "Add login page" })] });
    // As served, every column starts marked; the render has to take the mark off the column with a card.
    s.column("building").dataset.empty = "true";
    await s.refresh();
    for (const state of STATES.filter((x) => x !== "building")) {
      expect(s.column(state).dataset.empty, state).toBe("true");
    }
    expect(s.column("building").dataset).not.toHaveProperty("empty");
  });

  // scenario: narrow-empty-columns/empty-mark-follows-the-filter
  it("marks a column the filter empties, and unmarks it when the filter is cleared", async () => {
    const s = await serve({ runs: [listed({ id: "run-1", request: "Add login page" })] });
    await typeFilter(s, "no such run");
    expect(s.cards()).toHaveLength(0);
    for (const state of STATES) expect(s.column(state).dataset.empty, state).toBe("true");
    await typeFilter(s, "");
    expect(s.cards()).toHaveLength(1);
    expect(s.column("building").dataset).not.toHaveProperty("empty");
    expect(s.column("done").dataset.empty).toBe("true");
  });

  // scenario: narrow-empty-columns/column-widths
  it("serves every column marked, narrow when empty and at least 18rem otherwise, with whole headings", () => {
    const page = getPage();
    const els = parse(page);
    const css = rules(page);
    const columns = columnsOf(els);
    expect(columns.map((c) => c.attrs["data-state"])).toEqual(STATES);
    for (const column of columns) expect(column.attrs["data-empty"], column.attrs["data-state"]).toBe("true");

    const board = style(css, els.find((el) => el.attrs.id === "board")!);
    expect(board.display).toBe("flex");
    expect(board["flex-direction"] ?? "row").toBe("row");

    for (const column of columns) {
      const state = column.attrs["data-state"];
      const empty = style(css, column);
      expect(rem(empty["max-width"]), `max-width of empty ${state}`).toBeLessThanOrEqual(7);
      expect(rem(empty["min-width"]), `min-width of empty ${state}`).toBeLessThanOrEqual(7);
      expect(empty["flex-grow"] ?? "0", `flex-grow of empty ${state}`).toBe("0");

      const attrs = { ...column.attrs };
      delete attrs["data-empty"];
      const filled = style(css, { ...column, attrs });
      expect(rem(filled["min-width"]), `min-width of ${state} with cards`).toBeGreaterThanOrEqual(18);
      if (filled["max-width"] && filled["max-width"] !== "none") expect(rem(filled["max-width"])).toBeGreaterThanOrEqual(18);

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
      // Words in a heading may break, so that none sticks out of a 7rem column.
      for (const el of heading.filter((e) => e.children.length === 0)) {
        let breaks = false;
        for (let a: El | null = el; a && !breaks; a = a.parent) {
          const s = style(css, a);
          breaks = s["overflow-wrap"] === "anywhere" || s["word-break"] === "break-word" || s["word-break"] === "break-all";
        }
        expect(breaks, `${el.tag}.${el.attrs.class ?? ""} in ${state} may wrap`).toBe(true);
      }
    }
  });
});

describe("page layout", () => {
  // scenario: page-layout/header-row
  it("holds the title, the four figures and the filter in a header laid out as a wrapping row", async () => {
    const page = getPage();
    const els = parse(page);
    const header = els.find((el) => el.tag === "header");
    expect(header).toBeDefined();
    const inHeader = [header!, ...under(header!)];
    expect(inHeader.some((el) => el.tag === "h1")).toBe(true);
    expect(inHeader.some((el) => el.tag === "input" && el.attrs.id === "filter")).toBe(true);

    // The figures are whatever the script fills with the run count (5), the waiting count (2) and the two
    // figures the report has no data for (n/a). Each of those elements has to be in the header.
    const runs = [1, 2, 3, 4, 5].map((n) => listed({ id: `run-${n}`, state: n <= 2 ? "awaiting_human" : "building", waiting: n <= 2 }));
    const s = await serve({ runs });
    const filled = [...s.elements].filter(([selector]) => !/^#(detail|decision|board)/.test(selector));
    const shown = filled.flatMap(([, n]) => all(n)).map((n: any) => n.textContent as string);
    expect(shown.filter((t) => /\bn\/a\b/.test(t)).length).toBeGreaterThanOrEqual(2);
    const holders = filled.filter(([, n]) => all(n).some((c: any) => /^(5|2)$|\bn\/a\b/.test(c.textContent))).map(([selector]) => selector);
    expect(holders.length).toBeGreaterThan(0);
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
