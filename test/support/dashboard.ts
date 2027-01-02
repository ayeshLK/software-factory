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

// Stand-ins for the dashboard's DOM, and the node:vm setup that runs its script against them. The dashboard suites
// share these, so each drives the same elements the same way. No mocks: the real script runs in node:vm.

/* eslint-disable @typescript-eslint/no-explicit-any */

import { runInNewContext } from "node:vm";
import { dashboardScript } from "../../src/control-plane/page.js";

/** Just enough of a DOM element for the script to build, read back and operate the dashboard. */
export function node(tag = "div"): any {
  const attributes: Record<string, string> = {};
  const classes = new Set<string>();
  const listeners: Record<string, (event: any) => void> = {};
  let text = "";
  return {
    tag, children: [] as any[], dataset: {} as Record<string, string>, attributes, className: "", value: "", hidden: false,
    /** As in a browser, assigning textContent stores a string, so a number becomes its digits and null becomes "". */
    get textContent(): string { return text; },
    set textContent(value: unknown) { text = value === null ? "" : String(value); },
    /** As in a browser, the number of element children, which the script reads to decide whether a group is empty. */
    get childElementCount(): number { return this.children.length; },
    // A paragraph is taller than its box, as a description cut to two lines is.
    scrollTop: 0, scrollHeight: tag === "p" ? 60 : 0, clientHeight: tag === "p" ? 40 : 0, isConnected: true,
    classList: {
      toggle: (name: string, on: boolean) => (on ? classes.add(name) : classes.delete(name)),
      contains: (name: string) => classes.has(name),
    },
    /** The options of every call to scrollIntoView, in order: a stand-in has no layout to scroll. */
    scrolls: [] as any[],
    scrollIntoView(options?: unknown) { this.scrolls.push(options); },
    append(...items: any[]) { this.children.push(...items); },
    replaceChildren(...items: any[]) { this.children = items; },
    setAttribute(name: string, value: string) { attributes[name] = value; },
    getAttribute: (name: string) => attributes[name] ?? null,
    addEventListener(type: string, listener: (event: any) => void) { listeners[type] = listener; },
    /** Runs the listener the script registered for an event type, as a user's input would. */
    fire(type: string) { listeners[type]?.({ type, target: this, stopPropagation() {}, preventDefault() {} }); },
    click() { listeners.click?.({ target: { closest: () => null } }); },
    /** Finds a descendant by class or tag, which is all the script asks of a built node. */
    querySelector(selector: string) {
      return all(this).slice(1).find((n) => (selector.startsWith(".") ? n.className === selector.slice(1) : n.tag === selector)) ?? null;
    },
    querySelectorAll: () => [],
    contains: () => false,
    // The script asks the focused element for an ancestor; a stand-in has none that matches.
    closest: () => null,
    focus() {},
  };
}

/** A node and every node under it, in document order. */
export const all = (root: any): any[] => [root, ...root.children.flatMap((child: any) => (typeof child === "object" && child ? all(child) : []))];

/** The text of a node and every node under it, without the empty ones. */
export const texts = (root: any): string[] => all(root).map((n) => n.textContent).filter(Boolean);

/** Lets the script's pending promises run, as the next turn of the event loop does. */
export const settle = () => new Promise((resolve) => setImmediate(resolve));

/** A document whose elements are made on first use and kept, so a test can read every one the script filled. */
export function page() {
  const elements = new Map<string, any>();
  // As in a browser, focusing an element makes it the document's active element.
  const make = (tag?: string) => {
    const element = node(tag);
    element.focus = () => { context.document.activeElement = element; };
    return element;
  };
  const find = (selector: string) => {
    if (!elements.has(selector)) elements.set(selector, make());
    return elements.get(selector);
  };
  const context: any = {
    // A selector for several elements finds none: a stand-in has no tree to search. A token change uses one.
    document: { querySelector: find, querySelectorAll: () => [], createElement: make,createElementNS: (_: string, tag: string) => make(tag), addEventListener() {}, activeElement: null },
    location: { hash: "", pathname: "/", search: "" },
    history: { replaceState() {} },
    window: { addEventListener() {} },
    setInterval() {},
  };
  return { find, elements, context };
}

/** Runs the dashboard script in a context, then `after` (for example a call into it) in the same context. */
export function runDashboard(context: object, after = ""): void {
  runInNewContext(`${dashboardScript}\n${after}`, context);
}

/** What the fake API serves: the board's runs, and each run's detail by id. */
export interface ServedBoard {
  runs: any[];
  details?: Record<string, any>;
  /** What `/api/report` answers; a promise that never settles stands for an unanswered request. */
  report?: unknown;
}

/**
 * The whole script on a board that the fake API serves, with columns and cards built as the script builds them.
 * `hash` is the page's location hash, which holds the token and, optionally, the run whose panel opens.
 */
export async function serve(server: ServedBoard, hash = "#token=t") {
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
  context.location.hash = hash;
  const windowListeners: Record<string, () => void> = {};
  context.window.addEventListener = (type: string, listener: () => void) => { windowListeners[type] = listener; };
  context.window.fetch = async (path: string) => {
    const [, , , id, events] = path.split("/");
    const body = path === "/api/runs" ? server.runs
      : path === "/api/report" ? server.report ?? {}
      : events ? []
      : server.details?.[id!];
    return { ok: body !== undefined, status: body === undefined ? 404 : 200, json: async () => body };
  };
  runDashboard(context);
  await settle();
  return {
    find,
    elements,
    /** The script's globals, for a test that has to give it one more, such as a clipboard. */
    context,
    column: (state: string): any => columns.get(`[data-state="${state}"]`),
    /** The cards in the building column, in the order the script shows them. */
    cards: (): any[] => columns.get('[data-state="building"]')?.querySelector(".cards").children ?? [],
    refresh: async () => { tick(); await settle(); },
    /** Changes the address's fragment, as a person editing it would. */
    navigate: async (to: string) => { context.location.hash = to; windowListeners.hashchange?.(); await settle(); },
  };
}
