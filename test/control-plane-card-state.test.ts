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

// A card's state: the one text label and the coloured edge. The script runs in node:vm against the DOM stand-ins.
// There is no browser, so the served styles are read and cascaded here, for each theme and for hover and focus.

/* eslint-disable @typescript-eslint/no-explicit-any */

import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { boardLogic } from "../src/control-plane/board.js";
import { dashboardPage } from "../src/control-plane/page.js";
import { all, serve, settle, texts } from "./support/dashboard.js";

const LABELS = ["Finished", "Running…", "Waiting", "Failed"];

const listed = (o: Record<string, unknown>): any => ({
  state: "building", request: "", tasksDone: 0, tasksTotal: 1, calls: 1, updatedAt: "2026-01-01T00:00:00Z",
  driving: false, ...o,
});

const finished = { finishedAt: "2026-01-02T00:00:00.000Z" };

/** `cardState` as the board logic defines it. */
const cardState = (run: any): { key: string; label: string } | null =>
  runInNewContext(`${boardLogic}\n;cardState(run)`, { run }) as { key: string; label: string } | null;

const classes = (n: any): string[] => String(n.className).split(/\s+/).filter(Boolean);
const stateLabels = (card: any): string[] => all(card).filter((n) => classes(n).includes("card-state")).map((n) => n.textContent);
const mark = (card: any): string | undefined => card.dataset.cardState ?? card.attributes["data-card-state"];
const count = (card: any, text: string): number => texts(card).join("\n").split(text).length - 1;

/** Serves a board with these runs, and returns each run's card. */
async function board(runs: any[], details?: Record<string, any>) {
  const s = await serve({ runs, details });
  const cards = runs.map((run) => {
    const card = s.column(run.state).querySelector(".cards").children.find((c: any) => texts(c).includes(run.id));
    expect(card, `a card for ${run.id}`).toBeDefined();
    return card;
  });
  return { s, cards };
}

/** The card shows the label once, in its `.card-state` element, and is marked with the matching key. */
function expectState(card: any, run: any, label: string) {
  const state = cardState(run);
  expect(state?.label, run.id).toBe(label);
  expect(stateLabels(card), run.id).toEqual([label]);
  expect(mark(card), run.id).toBe(state!.key);
  for (const other of LABELS) expect(count(card, other), `${run.id}: ${other}`).toBe(other === label ? 1 : 0);
}

describe("card state", () => {
  // scenario: card-state/state-of-a-card
  it("labels waiting, failed and driven cards, and marks each for its edge", async () => {
    const runs = [
      listed({ id: "run-human", state: "awaiting_human" }),
      listed({ id: "run-plan", state: "awaiting_plan_approval" }),
      listed({ id: "run-failed", state: "failed" }),
      listed({ id: "run-driven", state: "building", driving: true }),
    ];
    const { cards } = await board(runs);
    ["Waiting", "Waiting", "Failed", "Running…"].forEach((label, i) => expectState(cards[i], runs[i], label));
    const [human, plan, failed, driven] = cards.map(mark);
    expect(plan).toBe(human);
    expect(new Set([human, failed, driven]).size).toBe(3);
  });

  // scenario: card-state/priority-of-states
  it("puts finished before running, and running before waiting and failed", async () => {
    const runs = [
      listed({ id: "run-driven-human", state: "awaiting_human", driving: true }),
      listed({ id: "run-driven-failed", state: "failed", driving: true }),
      listed({ id: "run-finished-failed", state: "failed", ...finished }),
    ];
    const { cards } = await board(runs);
    ["Running…", "Running…", "Finished"].forEach((label, i) => expectState(cards[i], runs[i], label));
    expect(mark(cards[0])).toBe(mark(cards[1]));
    expect(mark(cards[2])).not.toBe(mark(cards[0]));
    expect(cardState(listed({ id: "both", state: "failed", driving: true, ...finished }))?.label).toBe("Finished");
  });

  // scenario: card-state/no-state-to-show
  it("gives no label and no edge to runs with nothing to say", async () => {
    const runs = ["planning", "building", "shipping", "done"].map((state) => listed({ id: `run-${state}`, state }));
    const { cards } = await board(runs);
    runs.forEach((run, i) => {
      expect(cardState(run), run.id).toBeNull();
      expect(stateLabels(cards[i]), run.id).toEqual([]);
      expect(mark(cards[i]), run.id).toBeUndefined();
      for (const label of LABELS) expect(count(cards[i], label), `${run.id}: ${label}`).toBe(0);
    });
  });

  /** Opens the run's panel from its card, and returns every node the panel filled. */
  async function openPanel(s: Awaited<ReturnType<typeof serve>>, card: any): Promise<any[]> {
    card.querySelector(".card-title").click();
    await settle();
    const panel = [...s.elements].filter(([key]) => key.startsWith("#detail")).flatMap(([, n]) => all(n));
    // The panel is filled, so that a missing chip means something.
    expect(panel.map((n) => n.textContent)).toContain("Add slugify");
    return panel;
  }

  const runningIn = (nodes: any[]): any[] => nodes.filter((n) => String(n.textContent).includes("Running…"));

  // scenario: card-state/state-label-shown-once
  it("shows Running… and Finished once on their cards", async () => {
    const runs = [
      listed({ id: "run-driven", state: "building", driving: true }),
      listed({ id: "run-finished", state: "done", ...finished }),
    ];
    const { cards } = await board(runs);
    expectState(cards[0], runs[0], "Running…");
    expectState(cards[1], runs[1], "Finished");
  });

  // scenario: card-state/state-label-shown-once
  it("shows Running… once on a driven waiting card, and keeps the chip in the panel's Decision commands", async () => {
    const run = listed({ id: "run-driven-human", state: "awaiting_human", resumeTo: "building", waiting: true, driving: true });
    const { s, cards } = await board([run], { [run.id]: { ...run, idea: "Add slugify", tasks: [] } });
    expectState(cards[0], run, "Running…");

    const panel = await openPanel(s, cards[0]);
    const section = panel.find((n) => n.tag === "section" && n.children.some((c: any) => c.textContent === "Decision commands"));
    expect(section, "the Decision commands section").toBeDefined();
    const chips = all(section).filter((n) => classes(n).includes("chip") && n.textContent === "Running…");
    expect(chips).toHaveLength(1);
    expect(runningIn(panel)).toEqual(chips);
  });

  // scenario: card-state/state-label-shown-once
  it("adds no Running… chip to the panel of a driven building run", async () => {
    const run = listed({ id: "run-driven", state: "building", driving: true });
    const { s, cards } = await board([run], { [run.id]: { ...run, idea: "Add slugify", tasks: [] } });
    expectState(cards[0], run, "Running…");

    expect(runningIn(await openPanel(s, cards[0]))).toEqual([]);
  });
});

// ---- the served styles ----

/** `media` is the theme a rule's media query asks for, "other" for any other query, and null outside one. */
interface Rule { selector: string; declarations: [string, string, boolean][]; media: "dark" | "light" | "other" | null }

function rules(): Rule[] {
  const css = [...dashboardPage.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join("\n").replace(/\/\*[\s\S]*?\*\//g, "");
  const out: Rule[] = [];
  const read = (text: string, media: Rule["media"]) => {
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
        const theme = /prefers-color-scheme\s*:\s*(dark|light)/.exec(prelude)?.[1] as "dark" | "light" | undefined;
        if (/^@(media|supports|container)/.test(prelude)) read(body, theme ?? "other");
        continue;
      }
      const declarations = body.split(";").flatMap((d): [string, string, boolean][] => {
        const colon = d.indexOf(":");
        if (colon < 0) return [];
        const value = d.slice(colon + 1).trim();
        return [[d.slice(0, colon).trim(), value.replace(/\s*!important/, ""), value.includes("!important")]];
      });
      for (const selector of prelude.split(",")) out.push({ selector: selector.trim().replace(/\s+/g, " "), declarations, media });
    }
  };
  read(css, null);
  return out;
}

interface El { tag: string; classes: string[]; data: Record<string, string>; pseudo: string[] }

const el = (tag: string, names: string[] = [], data: Record<string, string> = {}, pseudo: string[] = []): El =>
  ({ tag, classes: names, data, pseudo });

const SIMPLE = /\*|::?[\w-]+(?:\([^()]*(?:\([^()]*\))?[^()]*\))?|\[[^\]]*\]|[#.]?[\w-]+/g;

function matchesCompound(e: El, compound: string): boolean {
  return (compound.match(SIMPLE) ?? []).every((part) => {
    if (part === "*") return true;
    if (part.startsWith("::")) return false;
    if (part.startsWith(":")) {
      const [, name, argument] = /^:([\w-]+)(?:\((.*)\))?$/.exec(part)!;
      if (name === "root") return e.tag === "html";
      const any = () => argument!.split(",").some((a) => matchesCompound(e, a.trim()));
      if (name === "not") return !any();
      if (name === "is" || name === "where") return any();
      return e.pseudo.includes(name!);
    }
    if (part.startsWith("#")) return false;
    if (part.startsWith(".")) return e.classes.includes(part.slice(1));
    if (part.startsWith("[")) {
      const [, name, value] = /^\[\s*([\w-]+)\s*(?:=\s*["']?([^"'\]]*)["']?)?\s*\]$/.exec(part) ?? [];
      return name !== undefined && name in e.data && (value === undefined || e.data[name] === value);
    }
    return e.tag === part.toLowerCase();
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
  (selector.replace(/:where\([^)]*\)/g, "").replace(/:(?:not|is)\(([^)]*)\)/g, " $1").match(SIMPLE) ?? [])
    .reduce((sum, p) => sum + (p === "*" ? 0 : p.startsWith("#") ? 10000 : /^([.[]|:(?!:))/.test(p) ? 100 : 1), 0);

type Theme = "dark" | "light";
const THEMES: Theme[] = ["dark", "light"];

/** Splits a value at spaces that are not inside parentheses. */
const words = (value: string): string[] => value.match(/(?:[^\s()]+(?:\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))?)+/g) ?? [];

const SIDES = ["top", "right", "bottom", "left"] as const;
const LINE_STYLE = /^(none|hidden|solid|dashed|dotted|double|groove|ridge|inset|outset)$/;
const LENGTH = /^(0|[\d.]+(px|rem|em)|thin|medium|thick)$/;

/**
 * The colour and width of each edge of the last element of a chain: its four borders, and an inset box shadow as a
 * fifth edge named "shadow".
 */
function edges(css: Rule[], theme: Theme, chain: El[]): Record<string, { color?: string; width?: string }> {
  const applying = css
    .filter((r) => (r.media === null || r.media === theme) && matches(chain, r.selector))
    .sort((a, b) => specificity(a.selector) - specificity(b.selector))
    .flatMap((r) => r.declarations);
  const out: Record<string, { color?: string; width?: string }> = Object.fromEntries([...SIDES, "shadow"].map((s) => [s, {}]));
  const logical: Record<string, string> = { "inline-start": "left", "inline-end": "right", "block-start": "top", "block-end": "bottom" };
  for (const [name, value] of [...applying.filter((d) => !d[2]), ...applying.filter((d) => d[2])]) {
    const property = name.replace(/(inline|block)-(start|end)/, (side) => logical[side]!);
    const parts = words(value);
    if (property === "box-shadow") {
      const inset = parts.includes("inset");
      out.shadow = inset ? { color: parts.find((p) => p !== "inset" && !LENGTH.test(p.replace(/^-/, ""))), width: "1px" } : {};
      continue;
    }
    const m = /^border(?:-(top|right|bottom|left))?(?:-(color|width))?$/.exec(property);
    if (!m) continue;
    const [, side, longhand] = m;
    for (const [i, s] of SIDES.entries()) {
      if (side && side !== s) continue;
      if (longhand) {
        // One to four values, in the order top, right, bottom, left.
        const at = side ? 0 : parts.length === 1 ? 0 : i < parts.length ? i : i - 2;
        out[s]![longhand as "color" | "width"] = parts[at];
      } else {
        const color = parts.find((p) => !LINE_STYLE.test(p) && !LENGTH.test(p) && !p.startsWith("calc("));
        const none = parts.includes("none") || value === "0";
        out[s] = { color: color ?? "currentcolor", width: none ? "0" : (parts.find((p) => LENGTH.test(p)) ?? "medium") };
      }
    }
  }
  return out;
}

/** The custom properties a theme sees on the root, with the names declared outside and inside theme queries. */
function variables(css: Rule[], theme: Theme): Map<string, string> {
  const root = [el("html")];
  const out = new Map<string, string>();
  for (const media of [null, theme]) {
    for (const rule of css.filter((r) => r.media === media && matches(root, r.selector))) {
      for (const [property, value] of rule.declarations) if (property.startsWith("--")) out.set(property, value);
    }
  }
  return out;
}

function resolve(value: string, vars: Map<string, string>, theme: Theme, depth = 0): string {
  const substituted = value.replace(/var\(\s*(--[\w-]+)\s*(?:,[^()]*)?\)/g, (_, name: string) => vars.get(name) ?? `undefined ${name}`);
  if (substituted !== value && depth < 5) return resolve(substituted, vars, theme, depth + 1);
  const both = /^light-dark\(\s*(.+?)\s*,\s*(.+?)\s*\)$/.exec(substituted);
  return (both ? both[theme === "light" ? 1 : 2]! : substituted).toLowerCase();
}

/**
 * Whether a colour is given for both themes: by `light-dark()`, or by a variable that a theme query overrides, directly
 * or through the variable it refers to.
 */
function themed(css: Rule[], value: string, depth = 0): boolean {
  if (value.startsWith("light-dark(")) return true;
  const name = /^var\(\s*(--[\w-]+)/.exec(value)?.[1];
  if (!name || depth > 5) return false;
  const declared = css
    .filter((r) => r.media !== "other" && matches([el("html")], r.selector))
    .flatMap((r) => r.declarations.filter(([p]) => p === name).map(([, v]) => ({ media: r.media, value: v })));
  return new Set(declared.map((d) => d.media)).size >= 2 || declared.some((d) => themed(css, d.value, depth + 1));
}

describe("card state edge", () => {
  // scenario: card-state-edge/edge-colours
  it("colours running, waiting and failed edges differently in both themes, greys finished, and keeps them", async () => {
    const runs = [
      listed({ id: "run-running", state: "building", driving: true }),
      listed({ id: "run-waiting", state: "awaiting_human" }),
      listed({ id: "run-failed", state: "failed" }),
      listed({ id: "run-finished", state: "done", ...finished }),
      listed({ id: "run-plain", state: "building" }),
    ];
    const { cards } = await board(runs);
    const css = rules();

    const chain = (i: number, pseudo: string[] = []): El[] => {
      const card = cards[i];
      const data = Object.fromEntries(
        Object.entries({ ...card.dataset }).map(([k, v]) => [`data-${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`, String(v)]),
      );
      for (const [k, v] of Object.entries(card.attributes)) if (k.startsWith("data-")) data[k] = String(v);
      return [
        el("html"), el("body"), el("div", ["board"]), el("section", ["column"], { "data-state": runs[i].state }, pseudo.includes("hover") ? ["hover"] : []),
        el("ul", ["cards"]), el(card.tag, classes(card), data, pseudo),
      ];
    };

    // The edge is the side that sets a waiting card apart from a card with no state.
    const waitingEdges = edges(css, "dark", chain(1));
    const plainEdges = edges(css, "dark", chain(4));
    const side = ["left", "top", "shadow", "right", "bottom"].find((s) => waitingEdges[s]!.color !== plainEdges[s]!.color);
    expect(side, "a waiting card has an edge that a card with no state does not").toBeDefined();

    const interactions: [string, string[]][] = [
      ["at rest", []],
      ["hovered", ["hover"]],
      ["holding focus", ["focus-within"]],
      ["focused from the keyboard", ["focus", "focus-visible", "focus-within"]],
    ];
    for (const theme of THEMES) {
      const vars = variables(css, theme);
      const rest = [0, 1, 2, 3].map((i) => {
        const edge = edges(css, theme, chain(i))[side!]!;
        expect(edge.color, `${runs[i].id} has an edge colour in the ${theme} theme`).toBeDefined();
        expect(edge.width ?? "0", `${runs[i].id} has a visible edge`).not.toMatch(/^0(px|rem|em)?$/);
        return edge.color!;
      });
      const resolved = rest.map((c) => resolve(c, vars, theme));
      for (const colour of resolved) expect(colour).not.toMatch(/undefined|currentcolor|transparent/);
      expect(new Set(resolved.slice(0, 3)).size, `three different colours in the ${theme} theme`).toBe(3);
      for (const colour of rest.slice(0, 3)) expect(themed(css, colour), `${colour} is defined for both themes`).toBe(true);
      expect(resolved[3], `finished is grey in the ${theme} theme`).toBe(resolve("var(--muted)", vars, theme));

      for (const [how, pseudo] of interactions) {
        for (const i of [0, 1, 2, 3]) {
          const colour = edges(css, theme, chain(i, pseudo))[side!]!.color;
          expect(resolve(colour ?? "", vars, theme), `${runs[i].id} ${how}, ${theme} theme`).toBe(resolved[i]);
        }
      }
    }
  });
});
