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

// What a run card leads with, how much of its title and reason it shows, and how its commands are laid out. The script runs in
// node:vm against the DOM stand-ins. There is no browser, so the served styles are read and cascaded here.

/* eslint-disable @typescript-eslint/no-explicit-any */

import { describe, expect, it } from "vitest";
import { dashboardPage } from "../src/control-plane/page.js";
import { all, serve, settle, texts } from "./support/dashboard.js";

const TITLE = "Add a slugify helper";

/** A run as the list API serves it; every run is building unless it says otherwise. */
const listed = (o: Record<string, unknown>): any => ({ state: "building", request: "", tasksDone: 0, tasksTotal: 1, calls: 1, updatedAt: "2026-01-01T00:00:00Z", ...o });

/** Serves a board with one run, and returns its card. */
async function cardFor(run: any, details?: Record<string, any>) {
  const s = await serve({ runs: [run], details });
  const card = s.column(run.state).querySelector(".cards").children[0];
  expect(card, `a card for ${run.id}`).toBeDefined();
  return { s, card };
}

const classes = (n: any): string[] => String(n.className).split(/\s+/).filter(Boolean);
const withClass = (root: any, name: string): any[] => all(root).filter((n) => classes(n).includes(name));

/** The title's text sits in one span, which is all the title button holds. */
function expectTitleText(card: any, text: any) {
  expect(text.tag).toBe("span");
  expect(classes(text)).toContain("card-title-text");
  const button = card.querySelector(".card-title");
  expect(button.tag).toBe("button");
  expect(button.textContent).toBe("");
  expect(button.children).toEqual([text]);
}

/** The title is the first text on the card, and the run id, in the muted style, is the next. */
function expectLead(card: any, title: string, id: string) {
  expect(texts(card).slice(0, 2)).toEqual([title, id]);
  const [first, second] = all(card).filter((n) => n.textContent);
  expectTitleText(card, first);
  expect(second.className).toBe("muted");
}

// ---- the served styles ----

interface Rule { selector: string; declarations: [string, string][]; conditional: boolean }

function rules(): Rule[] {
  const css = [...dashboardPage.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join("\n").replace(/\/\*[\s\S]*?\*\//g, "");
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
      const declarations = body.split(";").flatMap((d): [string, string][] => {
        const colon = d.indexOf(":");
        return colon < 0 ? [] : [[d.slice(0, colon).trim().toLowerCase(), d.slice(colon + 1).replace(/!important/, "").trim()]];
      });
      for (const selector of prelude.split(",")) out.push({ selector: selector.trim().replace(/\s+/g, " "), declarations, conditional });
    }
  };
  read(css, false);
  return out;
}

/** An element as the selectors see it. */
interface El { tag: string; id?: string; classes: string[]; data: Record<string, string> }

const elOf = (n: any): El => ({
  tag: n.tag,
  classes: classes(n),
  data: Object.fromEntries(Object.entries(n.dataset).map(([k, v]) => [`data-${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`, String(v)])),
});

/** A card node and what it sits in on the page, then the nodes from the card down to `target`. */
function chainTo(card: any, target: any): El[] {
  const path = (n: any): any[] | null => {
    if (n === target) return [n];
    for (const child of n.children) {
      const below = typeof child === "object" && child ? path(child) : null;
      if (below) return [n, ...below];
    }
    return null;
  };
  const outer = (tag: string, names: string[] = [], id?: string): El => ({ tag, id, classes: names, data: {} });
  return [outer("html"), outer("body"), outer("div", [], "dashboard"), outer("div", ["board"], "board"), outer("section", ["column"]), outer("ul", ["cards"]), ...path(card)!.map(elOf)];
}

const SIMPLE = /\*|::?[\w-]+(?:\([^)]*\))?|\[[^\]]*\]|[#.]?[\w-]+/g;

function matchesCompound(el: El, compound: string): boolean {
  return (compound.match(SIMPLE) ?? []).every((part) => {
    if (part === "*") return true;
    if (part.startsWith(":")) return part === ":root" && el.tag === "html";
    if (part.startsWith("#")) return el.id === part.slice(1);
    if (part.startsWith(".")) return el.classes.includes(part.slice(1));
    if (part.startsWith("[")) {
      const [, name, value] = /^\[\s*([\w-]+)\s*(?:=\s*["']?([^"'\]]*)["']?)?\s*\]$/.exec(part) ?? [];
      return name !== undefined && name in el.data && (value === undefined || el.data[name] === value);
    }
    return el.tag === part.toLowerCase();
  });
}

/** Whether a selector applies to the last element of a chain; `>` is read as a descendant. */
function matches(chain: El[], selector: string): boolean {
  if (/[+~](?![^[]*\])/.test(selector)) return false;
  const compounds = selector.replace(/\s*>\s*/g, " ").split(/\s+/);
  let at = chain.length - 1;
  if (!matchesCompound(chain[at]!, compounds.pop()!)) return false;
  for (const compound of compounds.reverse()) {
    do at--;
    while (at >= 0 && !matchesCompound(chain[at]!, compound));
    if (at < 0) return false;
  }
  return true;
}

const specificity = (selector: string): number =>
  (selector.match(SIMPLE) ?? []).reduce((sum, p) => sum + (p === "*" ? 0 : p.startsWith("#") ? 10000 : /^[.[:]/.test(p) ? 100 : 1), 0);

/** The declarations that win for the last element of a chain, outside any media query. */
function style(css: Rule[], chain: El[]): Record<string, string> {
  const winning = css.filter((r) => !r.conditional && matches(chain, r.selector)).sort((a, b) => specificity(a.selector) - specificity(b.selector));
  return Object.fromEntries(winning.flatMap((r) => r.declarations));
}

/** The text size in px of the last element of a chain, taking 16px as the root size. */
function fontSize(css: Rule[], chain: El[]): number {
  let size = 16;
  let root = 16;
  for (let i = 0; i < chain.length; i++) {
    const s = style(css, chain.slice(0, i + 1));
    const shorthand = /(?:^|\s)([\d.]+(?:px|rem|em|%))(?=\s*\/|\s|$)/.exec(s.font ?? "")?.[1];
    const value = s["font-size"] ?? shorthand;
    const [, n, unit] = /^([\d.]+)(px|rem|em|%)$/.exec(value ?? "") ?? [];
    if (n !== undefined) size = Number(n) * (unit === "px" ? 1 : unit === "rem" ? root : unit === "em" ? size : size / 100);
    else if (value === "smaller") size /= 1.2;
    else if (value === "small") size = 13;
    else if (value === "x-small") size = 10;
    if (i === 0) root = size;
  }
  return size;
}

/** An inherited property's value for the last element of a chain. */
function inherited(css: Rule[], chain: El[], property: string): string | undefined {
  for (let i = chain.length; i > 0; i--) {
    const value = style(css, chain.slice(0, i))[property];
    if (value !== undefined && value !== "inherit") return value;
  }
  return undefined;
}

/** Whether a declaration can clip, truncate or hide text. */
const hides = (property: string, value: string): boolean =>
  (property === "display" && value === "none") ||
  (property === "visibility" && value !== "visible") ||
  (/^overflow(-[xy])?$/.test(property) && /hidden|clip/.test(value)) ||
  (property === "text-overflow" && value !== "clip") ||
  (/line-clamp$/.test(property) && value !== "none") ||
  (/^(height|max-height)$/.test(property) && !/^(auto|none)$/.test(value)) ||
  (/^(opacity|font-size|width)$/.test(property) && /^0(px|rem|em|%)?$/.test(value));

/** The card's title text is limited to three lines, and no rule at any window width lifts or changes that limit. */
function expectThreeLineTitle(css: Rule[], card: any): El[] {
  const text = card.querySelector(".card-title-text");
  expect(text, "a .card-title-text on the card").not.toBeNull();
  expectTitleText(card, text);
  const chain = chainTo(card, text);
  const limit: Record<string, string> = { "-webkit-line-clamp": "3", display: "-webkit-box", "-webkit-box-orient": "vertical", overflow: "hidden" };
  expect(style(css, chain)).toMatchObject(limit);
  // Rules inside media queries count here: the limit holds at every width.
  for (const rule of css.filter((r) => matches(chain, r.selector))) {
    for (const [property, value] of rule.declarations) {
      if (property in limit) expect(value, `${rule.selector} { ${property} }`).toBe(limit[property]);
    }
  }
  return chain;
}

/** The nodes of the detail panel, below its heading, that hold exactly this text. */
const inPanelBody = (s: Awaited<ReturnType<typeof serve>>, text: string): any[] =>
  [...s.elements].filter(([key]) => key.startsWith("#detail") && key !== "#detail-title").flatMap(([, n]) => all(n)).filter((n: any) => n.textContent === text);

/** No rule for these panel elements, by their classes or as plain tags, may cut their text. */
function expectUncut(css: Rule[], nodes: any[]) {
  expect(nodes.length).toBeGreaterThan(0);
  for (const n of nodes) {
    const names = classes(n);
    expect(names).not.toContain("card-reason");
    expect(names).not.toContain("card-title-text");
    const applying = css.filter((r) => {
      const last = r.selector.split(/[\s>]+/).pop()!;
      return !r.selector.includes(".card") && (last === n.tag || names.some((name) => last === `.${name}`));
    });
    for (const [property, value] of applying.flatMap((r) => r.declarations)) {
      expect(hides(property, value), `${property}: ${value}`).toBe(false);
    }
  }
}

/** The detail panel's Request section holds the whole request below its heading, and no rule at any width cuts it. */
function expectWholeRequestSection(s: Awaited<ReturnType<typeof serve>>, css: Rule[], request: string) {
  const sections = all(s.find("#detail-main")).filter((n) => n.tag === "section" && n.children[0]?.textContent === "Request");
  expect(sections, "one Request section").toHaveLength(1);
  const [section] = sections;
  expect(texts(section)).toEqual(["Request", request]);
  const body = all(section).filter((n) => n.textContent === request);
  expect(body).toHaveLength(1);
  expectUncut(css, [section, ...body]);

  const el = (tag: string, id?: string): El => ({ tag, id, classes: [], data: {} });
  const outer = [el("html"), el("body"), el("div", "detail-main"), elOf(section)];
  for (const chain of [outer, [...outer, elOf(body[0])]]) {
    for (const rule of css.filter((r) => matches(chain, r.selector))) {
      for (const [property, value] of rule.declarations) {
        expect(hides(property, value), `${rule.selector} { ${property}: ${value} }`).toBe(false);
      }
    }
  }
}

describe("run cards lead with their title", () => {
  // scenario: run-cards/title-before-run-id
  it("shows the title first and the run id next, in smaller, muted text", async () => {
    const { card } = await cardFor(listed({ id: "run-1", title: TITLE, request: "Add login page" }));
    expectLead(card, TITLE, "run-1");
    expect(texts(card).filter((t) => t === "run-1")).toHaveLength(1);

    const css = rules();
    const [title, id] = all(card).filter((n) => n.textContent);
    expect(fontSize(css, chainTo(card, id))).toBeLessThan(fontSize(css, chainTo(card, title)));
    expect(inherited(css, chainTo(card, id), "color")).toBe("var(--muted)");
  });

  // scenario: run-cards/progress-text
  it("shows the progress of a run with 3 of 6 tasks done, under its title and run id", async () => {
    const { card } = await cardFor(listed({ id: "run-1", title: TITLE, tasksDone: 3, tasksTotal: 6 }));
    expectLead(card, TITLE, "run-1");
    expect(texts(card)).toContain("3 / 6 · 50%");
  });

  // scenario: run-cards/no-tasks-yet
  it("reports zero tasks without dividing by zero, under the title and run id", async () => {
    const { card } = await cardFor(listed({ id: "run-1", title: TITLE, tasksDone: 0, tasksTotal: 0 }));
    expectLead(card, TITLE, "run-1");
    expect(texts(card).some((t) => /^0 \/ 0\b/.test(t))).toBe(true);
    expect(texts(card).join(" ")).not.toMatch(/NaN|Infinity/);
  });

  // scenario: run-cards/approved-title-on-the-card
  it("leads with the approved title and does not show the request", async () => {
    const request = "Add a slugify helper for the page links, with tests for punctuation and case";
    const { card } = await cardFor(listed({ id: "run-1", title: TITLE, request }));
    expectLead(card, TITLE, "run-1");
    expect(texts(card).join(" ")).not.toContain(request);
  });

  // scenario: run-cards/card-without-an-approved-title
  it("leads with the request when there is no approved title", async () => {
    const { card } = await cardFor(listed({ id: "run-1", request: "Add login page" }));
    expectLead(card, "Add login page", "run-1");
  });

  // scenario: run-cards/title-fallback
  it("leads with the run id as the title when there is no title and no request", async () => {
    const { card } = await cardFor(listed({ id: "run-9", request: "" }));
    expectLead(card, "run-9", "run-9");
  });

  // scenario: run-cards/markup-in-a-card-title
  it("leads with a title holding markup as typed text, with no image made from it", async () => {
    const title = "Add <img src=x onerror=alert(1)> support";
    const { card } = await cardFor(listed({ id: "run-1", title, request: "Add login" }));
    expectLead(card, title, "run-1");
    expect(all(card).some((n) => n.tag === "img")).toBe(false);
  });

  // scenario: run-cards/unsafe-pull-request-url
  it("gives no pull request link to a javascript: URL", async () => {
    const { card } = await cardFor(listed({ id: "run-1", title: TITLE, pullRequestUrl: "javascript:alert(1)" }));
    expectLead(card, TITLE, "run-1");
    expect(all(card).some((n) => n.tag === "a")).toBe(false);
    expect(all(card).flatMap((n) => [n.href, ...Object.values(n.attributes)]).some((v) => /javascript:/i.test(String(v)))).toBe(false);
  });

  // scenario: run-cards/relative-time
  it("says a run updated 5 minutes ago was updated 5 min ago", async () => {
    const updatedAt = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    const { card } = await cardFor(listed({ id: "run-1", title: TITLE, updatedAt }));
    expectLead(card, TITLE, "run-1");
    expect(texts(card)).toContain("5 min ago");
  });

  // scenario: run-cards/long-reason
  it("cuts a long reason to three lines on the card, and shows it whole in the detail panel", async () => {
    const reason = "The retries are used up. ".repeat(40);
    expect(reason).toHaveLength(1000);
    const { s, card } = await cardFor(
      listed({ id: "run-1", title: TITLE, state: "failed", reason }),
      { "run-1": { id: "run-1", state: "failed", title: TITLE, idea: "Add slugify", tasks: [], reason } },
    );
    expectLead(card, TITLE, "run-1");

    const onCard = withClass(card, "card-reason");
    expect(onCard).toHaveLength(1);
    expect(onCard[0].textContent).toBe(reason);
    const css = rules();
    const clamped = style(css, chainTo(card, onCard[0]));
    expect(clamped["-webkit-line-clamp"]).toBe("3");
    expect(clamped.display).toBe("-webkit-box");
    expect(clamped["-webkit-box-orient"]).toBe("vertical");
    expect(clamped.overflow).toBe("hidden");

    card.querySelector(".card-title").click();
    await settle();
    expectUncut(css, inPanelBody(s, reason));
  });

  // scenario: run-cards/long-request-as-the-title
  it("cuts a long request title to three lines, still filters on its end, and shows it whole in the panel", async () => {
    const request = `${"Add a slugify helper for the page links. ".repeat(100).slice(0, 2994)}needle`;
    expect(request).toHaveLength(3000);
    const runs = [listed({ id: "run-1", request }), listed({ id: "run-2", request: "Fix CI" })];
    const s = await serve({ runs, details: { "run-1": { id: "run-1", state: "building", idea: request, tasks: [] } } });
    const css = rules();
    const cardOfRun = () => s.cards().find((c: any) => c.dataset.runId === "run-1");
    expectLead(cardOfRun(), request, "run-1");
    expectThreeLineTitle(css, cardOfRun());

    const input = s.find("#filter");
    input.value = "needle";
    input.fire("input");
    await settle();
    await s.refresh();
    expect(s.cards().map((c: any) => c.dataset.runId)).toEqual(["run-1"]);
    expectThreeLineTitle(css, cardOfRun());

    cardOfRun().querySelector(".card-title").click();
    await settle();
    expectUncut(css, inPanelBody(s, request));
    expectWholeRequestSection(s, css, request);
  });

  // scenario: run-cards/unbroken-title
  it("lets a title without spaces break anywhere, within its three lines", async () => {
    const request = "abcdefghij".repeat(50);
    expect(request).toHaveLength(500);
    const { card } = await cardFor(listed({ id: "run-1", request }));
    expectLead(card, request, "run-1");

    const css = rules();
    const chain = expectThreeLineTitle(css, card);
    // `overflow-wrap: break-word` would not do: it leaves the longest word to set the narrowest width of the card.
    expect(
      inherited(css, chain, "overflow-wrap") === "anywhere" || ["break-all", "break-word"].includes(inherited(css, chain, "word-break") ?? ""),
      "the title may break anywhere",
    ).toBe(true);
    for (const rule of css.filter((r) => matches(chain, r.selector))) {
      for (const [property, value] of rule.declarations) {
        if (property === "white-space") expect(value, `${rule.selector} { ${property} }`).not.toMatch(/nowrap|^pre$/);
      }
    }
  });
});

describe("compact commands on cards", () => {
  const id = "a".repeat(60);
  const waiting = () => listed({ id, title: TITLE, state: "awaiting_human", reason: "needs a decision" });
  const commands = [`software-factory approve ${id}`, `software-factory reject ${id}`];

  // scenario: compact-commands-on-cards/whole-commands-on-the-card
  it("shows both commands with the whole run id, each with a button that copies the whole command", async () => {
    const { s, card } = await cardFor(waiting());
    expectLead(card, TITLE, id);

    const copied: string[] = [];
    Object.assign(s.context, { navigator: { clipboard: { writeText: async (text: string) => { copied.push(text); } } }, setTimeout: () => 0 });

    const rows = withClass(card, "command");
    expect(rows).toHaveLength(2);
    for (const [i, row] of rows.entries()) {
      expect(all(row).filter((n) => n.tag === "code").map((n) => n.textContent)).toEqual([commands[i]]);
      const buttons = all(row).filter((n) => n.tag === "button");
      expect(buttons).toHaveLength(1);
      buttons[0].fire("click");
      await settle();
      expect(copied.at(-1)).toBe(commands[i]);
    }
    expect(copied).toEqual(commands);
  });

  // scenario: compact-commands-on-cards/compact-command-styles
  it("styles commands on cards smaller than the card's text, wrapping, with nothing cut or hidden", async () => {
    const { card } = await cardFor(waiting());
    const css = rules();
    for (const selector of [".card .commands", ".card .command", ".card code"]) {
      expect(css.some((r) => r.selector === selector && !r.conditional), `a rule for ${selector}`).toBe(true);
    }

    const cardSize = fontSize(css, chainTo(card, card));
    const codes = all(card).filter((n) => n.tag === "code");
    expect(codes).toHaveLength(2);
    for (const code of codes) {
      const chain = chainTo(card, code);
      expect(fontSize(css, chain)).toBeLessThan(cardSize);
      expect(inherited(css, chain, "white-space") ?? "normal").not.toMatch(/nowrap|^pre$/);
      // The run id has no space to break at, so a break has to be allowed inside it.
      expect(
        ["anywhere", "break-word"].includes(inherited(css, chain, "overflow-wrap") ?? "") ||
          ["break-all", "break-word"].includes(inherited(css, chain, "word-break") ?? ""),
        "a long command may wrap",
      ).toBe(true);
    }

    const parts = withClass(card, "commands").flatMap((block) => all(block));
    expect(parts.length).toBeGreaterThan(0);
    for (const part of parts) {
      const chain = chainTo(card, part);
      // Rules inside media queries count here too: nothing may hide part of a command at any width.
      for (const rule of css.filter((r) => matches(chain, r.selector))) {
        for (const [property, value] of rule.declarations) {
          expect(hides(property, value), `${rule.selector} { ${property}: ${value} }`).toBe(false);
        }
      }
    }
  });
});
