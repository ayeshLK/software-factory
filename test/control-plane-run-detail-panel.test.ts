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

// Acceptance tests for the run detail panel: the served page and script, the pure logic
// the panel renders from, and the colour rules of the work item statuses.

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { beforeEach, describe, expect, it } from "vitest";
import { boardLogic } from "../src/control-plane/board.js";
import { handle } from "../src/control-plane/server.js";
import { RunStore } from "../src/run/store.js";

/* eslint-disable @typescript-eslint/no-explicit-any */

const TOKEN = "a".repeat(64);
const PORT = 43230;

let store: RunStore;

beforeEach(() => {
  const root = mkdtempSync(join(tmpdir(), "sf-cp-panel-"));
  store = new RunStore(join(root, "runs"), () => new Date(Date.UTC(2026, 0, 1, 0, 0, 0)));
});

/** The body served for a GET request, as text. */
const get = (path: string): string => {
  const r = handle({ method: "GET", path, headers: { host: `127.0.0.1:${PORT}` } } as never, { store, token: TOKEN, port: PORT } as never) as unknown as {
    body: unknown;
  };
  return typeof r.body === "string" ? r.body : Buffer.isBuffer(r.body) ? r.body.toString("utf8") : "";
};

// The pure functions the panel renders from. They are added to boardLogic by task 1.2, so until
// then they are undefined and each test fails on the call rather than on loading.
const L: any = runInNewContext(
  `${boardLogic}\n;({
    currentItem: typeof currentItem === "function" ? currentItem : undefined,
    itemStatus: typeof itemStatus === "function" ? itemStatus : undefined,
    visibleEvents: typeof visibleEvents === "function" ? visibleEvents : undefined,
    reportedCost: typeof reportedCost === "function" ? reportedCost : undefined,
  })`,
  {},
);

/** A task record as stored in run state. */
const task = (id: string, status: string, attempts = 1, description?: string): any => ({
  id,
  dependsOn: [],
  status,
  attempts,
  ...(description === undefined ? {} : { description }),
});

/** A run as served by GET /api/runs/<run>. */
const run = (state: string, tasks: any[], reason = ""): any => ({
  id: "run-1",
  state,
  request: "Add slugify",
  reason,
  tasks,
  createdAt: "2026-01-01T09:00:00.000Z",
  updatedAt: "2026-01-01T10:00:00.000Z",
});

/** A trace event; `seq` orders events. */
const ev = (seq: number, type: string, o: Record<string, unknown> = {}): any => ({
  seq,
  type,
  ts: new Date(Date.UTC(2026, 0, 1, 9, 0, seq)).toISOString(),
  ...o,
});

const seqs = (events: any[]): number[] => events.map((e) => e.seq);

// ---- stylesheet helpers: the page's <style> text, split into the base rules and the @media blocks ----

const styles = (html: string): string =>
  [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)]
    .map((m) => m[1]!)
    .join("\n")
    .replace(/\/\*[\s\S]*?\*\//g, "");

/** The end of the block whose opening brace is at `open`. */
function blockEnd(css: string, open: number): { inner: string; end: number } {
  let depth = 0;
  for (let i = open; i < css.length; i++) {
    if (css[i] === "{") depth++;
    else if (css[i] === "}" && --depth === 0) return { inner: css.slice(open + 1, i), end: i + 1 };
  }
  throw new Error("unbalanced braces in the stylesheet");
}

/** Plain rules outside any @media, and each @media block with its prelude. */
function splitMedia(css: string): { base: string; media: { prelude: string; inner: string }[] } {
  const media: { prelude: string; inner: string }[] = [];
  let base = "";
  let rest = css;
  for (;;) {
    const at = rest.indexOf("@media");
    if (at < 0) return { base: base + rest, media };
    base += rest.slice(0, at);
    const open = rest.indexOf("{", at);
    const { inner, end } = blockEnd(rest, open);
    media.push({ prelude: rest.slice(at + "@media".length, open).trim(), inner });
    rest = rest.slice(end);
  }
}

/** The stylesheet as the dark and the light theme see it: base rules, then that theme's media block. */
function themes(html: string): { dark: string; light: string } {
  const { base, media } = splitMedia(styles(html));
  const pick = (scheme: string) =>
    media
      .filter((m) => m.prelude.includes(scheme))
      .map((m) => m.inner)
      .join("\n");
  return { dark: `${base}\n${pick("prefers-color-scheme: dark")}`, light: `${base}\n${pick("prefers-color-scheme: light")}` };
}

function rules(css: string): { selector: string; body: string }[] {
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1]!.trim(), body: m[2]! }));
}

function declarations(body: string): [string, string][] {
  return body.split(";").flatMap((d) => {
    const i = d.indexOf(":");
    return i > 0 ? [[d.slice(0, i).trim().toLowerCase(), d.slice(i + 1).trim()] as [string, string]] : [];
  });
}

function variables(css: string): Map<string, string> {
  const vars = new Map<string, string>();
  for (const r of rules(css)) for (const [p, v] of declarations(r.body)) if (p.startsWith("--")) vars.set(p.slice(2), v);
  return vars;
}

/** Replaces var(--name) with its value in the theme, following nested references a few times. */
function resolve(value: string, vars: Map<string, string>): string {
  let v = value;
  for (let i = 0; i < 5 && /var\(/.test(v); i++) {
    v = v.replace(/var\(--([\w-]+)\s*(?:,\s*([^)]*))?\)/g, (_, name: string, fallback?: string) => vars.get(name) ?? fallback ?? "");
  }
  return v.trim();
}

/** The colour declarations of the rules whose selector names one of `keys`, with variables resolved. */
function paintOf(theme: string, keys: string[]): Map<string, string> {
  const vars = variables(theme);
  const paint = new Map<string, string>();
  for (const r of rules(theme)) {
    if (!keys.some((k) => r.selector.includes(k))) continue;
    for (const [p, v] of declarations(r.body)) {
      if (/color|background/.test(p) || /^border(-(top|right|bottom|left))?$/.test(p)) paint.set(p, resolve(v, vars));
    }
  }
  return paint;
}

const signature = (paint: Map<string, string>): string => [...paint].map(([p, v]) => `${p}:${v}`).sort().join("; ");

describe("run detail panel", () => {
  // scenario: run-detail-panel/panel-content
  it("lists the current task's events only, marks the failed gate, and sums the cost over all events", () => {
    const tasks = [task("1.1", "done", 1), task("1.2", "in_progress", 2)];
    const r = run("building", tasks);
    const events = [
      ev(1, "attempt", { taskId: "1.1", attempt: 1 }),
      ev(2, "step", { taskId: "1.1", attempt: 1, costUsd: 0.1 }),
      ev(3, "task.done", { taskId: "1.1", attempt: 1 }),
      ev(4, "attempt", { taskId: "1.2", attempt: 1 }),
      ev(5, "gate", { taskId: "1.2", attempt: 1, gate: "red", outcome: "failed", costUsd: 0.2 }),
      ev(6, "attempt", { taskId: "1.2", attempt: 2 }),
      ev(7, "step", { taskId: "1.2", attempt: 2, costUsd: 0.3 }),
    ];
    expect(L.itemStatus(tasks[0], r, events).label).toBe("Done");
    expect(L.itemStatus(tasks[1], r, events).label).toBe("In progress");
    expect(L.currentItem(r, events).id).toBe("1.2");
    const shown = L.visibleEvents(r, events);
    expect(seqs(shown)).toEqual([7, 6, 5, 4]);
    expect(shown.some((e: any) => e.taskId === "1.1")).toBe(false);
    expect(shown.find((e: any) => e.seq === 5)).toMatchObject({ gate: "red", outcome: "failed" });
    expect(L.reportedCost(events)).toBeCloseTo(0.6);
  });

  // scenario: run-detail-panel/no-reason
  it("renders the Reason section only when the run has a reason", () => {
    const js = get("/app.js");
    expect(js).toContain("Reason");
    expect(js).toMatch(/\bif\s*\(\s*[\w.?]*reason\s*\)|\breason\s*(\?|&&)/i);
  });

  // scenario: run-detail-panel/run-disappears
  it("reports that the run could not be loaded when its detail request answers 404", () => {
    const js = get("/app.js");
    expect(js).toMatch(/\bstatus\s*===?\s*404\b/);
    expect(js).toContain("could not be loaded");
  });
});

describe("work item rows", () => {
  // scenario: work-item-rows/item-with-a-description
  it("shows an item's id, description, status and attempts, with status Done for a done task", () => {
    const t = task("1.1", "done", 2, "Implement slugify");
    const r = run("building", [t]);
    expect(L.itemStatus(t, r, []).label).toBe("Done");
    const js = get("/app.js");
    expect(js).toMatch(/\.description\b/);
    expect(js).toContain("attempts");
  });

  // scenario: work-item-rows/item-without-a-description
  it("renders no description for an item without one, and never the text undefined", () => {
    const tasks = [task("1.1", "done", 1), task("1.2", "pending", 0)];
    const r = run("building", tasks);
    expect(tasks.map((t) => L.itemStatus(t, r, []).label)).toEqual(["Done", "Pending"]);
    const js = get("/app.js");
    expect(js).toMatch(/\bif\s*\(\s*[\w.]*description\s*\)|\bdescription\s*(\?|&&)/);
  });

  // scenario: work-item-rows/long-description
  it("clamps a collapsed description to two lines and gives its toggle a keyboard button with aria-expanded", () => {
    const html = get("/");
    const js = get("/app.js");
    expect(styles(html)).toMatch(/line-clamp:\s*2\b/);
    expect(styles(html)).toMatch(/overflow:\s*hidden/);
    expect(js).toMatch(/createElement\(\s*["']button["']\s*\)/);
    expect(js).toMatch(/setAttribute\(\s*["']aria-expanded["']|\.ariaExpanded\s*=/);
  });
});

describe("work item status colours", () => {
  // scenario: work-item-status/distinct-colours
  it("gives in-progress and needs-you items different colours, and a tinted background to needs-you, in both themes", () => {
    const html = get("/");
    const t = themes(html);
    for (const [name, theme] of Object.entries(t)) {
      const progress = paintOf(theme, ["in_progress", "in-progress"]);
      const needs = paintOf(theme, ["needs_you", "needs-you"]);
      expect(progress.size, `${name} theme: in-progress colours`).toBeGreaterThan(0);
      expect(needs.size, `${name} theme: needs-you colours`).toBeGreaterThan(0);
      expect(signature(progress), `${name} theme: in-progress and needs-you colours`).not.toBe(signature(needs));
      const background = needs.get("background-color") ?? needs.get("background");
      expect(background, `${name} theme: needs-you background`).toBeDefined();
      expect(background, `${name} theme: needs-you tinted background`).not.toMatch(/^(transparent|none|inherit|initial|unset|)$/);
    }
  });
});

describe("events when no work item is current", () => {
  // scenario: events-when-no-work-item-is-current/done-run
  it("shows no events for a done run, and the script guards the Events section on the done state", () => {
    const tasks = [task("1.1", "done", 1), task("1.2", "done", 1)];
    const r = run("done", tasks);
    const events = [
      ev(1, "attempt", { taskId: "1.1", attempt: 1 }),
      ev(2, "task.done", { taskId: "1.1", attempt: 1 }),
      ev(3, "gate", { gate: "final-verification", outcome: "ok" }),
      ev(4, "approval", { gate: "ship", outcome: "ok" }),
    ];
    expect(L.currentItem(r, events)).toBeNull();
    expect(L.visibleEvents(r, events)).toEqual([]);
    expect(get("/app.js")).toMatch(/\.state\s*[!=]==?\s*["']done["']/);
  });
});
