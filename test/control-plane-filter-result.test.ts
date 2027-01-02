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

// What the keyword filter matches, what the status line says while it is set, and the button that clears a filter
// which matches nothing. The real script runs in node:vm against the DOM stand-ins.

/* eslint-disable @typescript-eslint/no-explicit-any */

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { handle } from "../src/control-plane/server.js";
import { RunStore } from "../src/run/store.js";
import { all, serve, settle } from "./support/dashboard.js";

const STATES = ["planning", "awaiting_plan_approval", "building", "awaiting_human", "shipping", "done", "failed"];

const listed = (o: Record<string, unknown>): any => ({ state: "building", request: "", tasksDone: 0, tasksTotal: 1, calls: 1, updatedAt: "2026-01-01T00:00:00Z", ...o });

const threeRuns = () => [
  listed({ id: "r-1", request: "Add login page" }),
  listed({ id: "r-2", request: "Fix CI" }),
  listed({ id: "r-3", request: "Write docs" }),
];

type Served = Awaited<ReturnType<typeof serve>>;

/** Types into the keyword filter, without waiting for a refresh. */
async function type(s: Served, text: string) {
  const input = s.find("#filter");
  input.value = text;
  input.fire("input");
  await settle();
}

/** The ids of the cards in every column, in column order. */
const shown = (s: Served): string[] =>
  STATES.flatMap((state) => (s.column(state)?.querySelector(".cards").children ?? []) as any[])
    .map((card: any) => card.dataset.runId)
    .filter(Boolean);

const status = (s: Served): string => s.find("#status").textContent;
const clearButton = (s: Served): any => s.find("#clear-filter");

/** The elements outside the board and the status line that hold exactly this text. */
const holders = (s: Served, text: string): string[] =>
  [...s.elements]
    .filter(([selector]) => !/^#(board|status|detail|decision)/.test(selector))
    .filter(([, n]) => all(n).some((c: any) => c.textContent === text))
    .map(([selector]) => selector);

function getPage(): string {
  const store = new RunStore(join(mkdtempSync(join(tmpdir(), "sf-cp-filter-")), "runs"), () => new Date(Date.UTC(2026, 0, 1)));
  const port = 43215;
  const r = handle({ method: "GET", path: "/", headers: { host: `127.0.0.1:${port}` } } as never, { store, token: "a".repeat(64), port } as never) as unknown as {
    body: unknown;
  };
  return String(r.body);
}

describe("filter result", () => {
  // scenario: filter-result/shown-out-of-all
  it("shows how many of all runs are shown while a filter is set, and keeps the header's number of runs", async () => {
    const s = await serve({ runs: threeRuns() });
    const figure = holders(s, "3");
    expect(figure.length).toBeGreaterThan(0);

    await type(s, "login");
    expect(status(s)).toBe("Showing 1 of 3 runs.");
    expect(holders(s, "3")).toEqual(figure);
    await s.refresh();
    expect(status(s)).toBe("Showing 1 of 3 runs.");
    expect(holders(s, "3")).toEqual(figure);

    await type(s, "");
    expect(status(s)).toBe("3 runs shown.");
    expect(holders(s, "3")).toEqual(figure);
  });

  // scenario: filter-result/empty-result-offers-to-clear
  it("says nothing matches, and its button empties the filter, shows every run and focuses the input", async () => {
    const s = await serve({ runs: threeRuns() });
    await type(s, "zzz");
    expect(status(s)).toBe("No runs match the filter. Showing 0 of 3 runs.");
    expect(shown(s)).toEqual([]);
    expect(clearButton(s).hidden).toBe(false);
    await s.refresh();
    expect(status(s)).toBe("No runs match the filter. Showing 0 of 3 runs.");
    expect(clearButton(s).hidden).toBe(false);

    clearButton(s).fire("click");
    await settle();
    expect(s.find("#filter").value).toBe("");
    expect(shown(s)).toEqual(["r-1", "r-2", "r-3"]);
    expect(status(s)).toBe("3 runs shown.");
    expect(s.context.document.activeElement).toBe(s.find("#filter"));
    expect(clearButton(s).hidden).toBe(true);

    // The filter stays empty at the next refresh.
    await s.refresh();
    expect(shown(s)).toEqual(["r-1", "r-2", "r-3"]);
    expect(clearButton(s).hidden).toBe(true);
  });

  // scenario: filter-result/empty-result-offers-to-clear
  it("serves the button hidden in the page header, outside the filter's label", () => {
    const header = /<header[\s>][\s\S]*?<\/header>/.exec(getPage())?.[0] ?? "";
    const button = /<button\b([^>]*\bid="clear-filter"[^>]*)>\s*Clear filter\s*<\/button>/.exec(header);
    expect(button, "the header has the Clear filter button").not.toBeNull();
    expect(button![1]).toMatch(/\btype="button"/);
    expect(button![1]).toMatch(/\shidden(\s|=|$)/);
    for (const [label] of header.matchAll(/<label[\s>][\s\S]*?<\/label>/g)) expect(label).not.toContain("clear-filter");
  });

  // scenario: filter-result/no-clear-button-without-an-empty-result
  it("keeps the button hidden with an empty filter, a filter of spaces, or a filter that matches a run", async () => {
    const s = await serve({ runs: threeRuns() });
    expect(clearButton(s).hidden).toBe(true);
    for (const text of ["login", "   ", ""]) {
      await type(s, "zzz");
      expect(clearButton(s).hidden).toBe(false);
      await type(s, text);
      expect(clearButton(s).hidden, `filter ${JSON.stringify(text)}`).toBe(true);
    }
  });

  // scenario: filter-result/no-clear-button-without-an-empty-result
  it("hides the button when there are no runs at all, whatever the filter says", async () => {
    const server = { runs: [] as any[] };
    const s = await serve(server);
    await type(s, "zzz");
    expect(clearButton(s).hidden).toBe(true);
    expect(status(s)).toBe("No runs yet.");

    server.runs = threeRuns();
    await s.refresh();
    expect(clearButton(s).hidden).toBe(false);
    server.runs = [];
    await s.refresh();
    expect(clearButton(s).hidden).toBe(true);
    expect(status(s)).toBe("No runs yet.");
  });
});

describe("keyword filter with its result", () => {
  // scenario: keyword-filter/filter-matches-request-text
  it("shows only the run whose request matches, with its column count and the status line", async () => {
    const s = await serve({ runs: [listed({ id: "r-login", request: "Add login page" }), listed({ id: "r-ci", request: "Fix CI" })] });
    await type(s, "login");
    expect(shown(s)).toEqual(["r-login"]);
    expect(s.column("building").querySelector(".count").textContent).toMatch(/^1\b/);
    expect(status(s)).toBe("Showing 1 of 2 runs.");
  });

  // scenario: keyword-filter/filter-matches-the-title
  it("matches the title and the request, and counts the match in the status line", async () => {
    const s = await serve({
      runs: [listed({ id: "r-slug", title: "Add a slugify helper", request: "See notes/21.md" }), listed({ id: "r-ci", request: "Fix CI" })],
    });
    for (const text of ["SLUGIFY", "notes/21"]) {
      await type(s, text);
      expect(shown(s), text).toEqual(["r-slug"]);
      expect(status(s), text).toBe("Showing 1 of 2 runs.");
    }
  });

  // scenario: keyword-filter/empty-filter
  it("shows every run, as with no filter, when the text is empty or only spaces", async () => {
    const s = await serve({ runs: [listed({ id: "r-a", request: "Add login page" }), listed({ id: "r-b", request: "Fix CI" })] });
    for (const text of ["", "   "]) {
      await type(s, "login");
      expect(status(s)).toBe("Showing 1 of 2 runs.");
      await type(s, text);
      expect(shown(s)).toEqual(["r-a", "r-b"]);
      expect(status(s)).toBe("2 runs shown.");
    }
  });

  // scenario: keyword-filter/filter-matches-the-column-name
  it("matches the name of a run's column, ignoring case, as well as its state", async () => {
    const s = await serve({
      runs: [
        listed({ id: "r-1", state: "awaiting_human", request: "Alpha" }),
        listed({ id: "r-2", state: "awaiting_plan_approval", request: "Beta" }),
        listed({ id: "r-3", state: "building", request: "Gamma" }),
        // A state the board does not know has no column name, and must not break the filter.
        listed({ id: "r-4", state: "mystery", request: "Delta" }),
      ],
    });
    for (const [text, id] of [["Needs you", "r-1"], ["NEEDS YOU", "r-1"], ["awaiting_human", "r-1"], ["Plan approval", "r-2"]] as const) {
      await type(s, text);
      expect(shown(s), text).toEqual([id]);
    }
  });
});
