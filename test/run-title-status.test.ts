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

// `software-factory status`, with the approved title of a run: the list shows the whole title in place of the request,
// one run shows its title on a line above the whole request, and a run without a title keeps the output it had.

import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { main } from "../src/cli.js";
import { RunStore } from "../src/run/store.js";
import { factoryDir } from "../src/workspace/git.js";
import { world, type World } from "./support/e2e.js";

const REQUEST = ("Add a slugify helper for the page links, ".repeat(20)).slice(0, 500);
const TITLE = "Add a slugify helper";
// Exactly 100 characters, the longest title the plan allows, and not ending in a space.
const TITLE_100 = "Add slugs to every page link on the site, so each one reads well in the list and board in full here.";

/** A run that is building, with an approved title when one is given. */
function building(store: RunStore, id: string, request: string, title?: string): void {
  store.create(id, [{ id: "1.1", dependsOn: [] }]);
  store.patch(id, { idea: request });
  store.move(id, "awaiting_plan_approval");
  store.move(id, "building");
  if (title !== undefined) {
    const run = store.load(id);
    const titled = { ...run, title };
    store.save(titled);
  }
}

/** A repository with three runs: one titled with a 100-character title, one with a short title, one without a title. */
async function seeded(): Promise<World> {
  const w = await world();
  const store = new RunStore(join(await factoryDir(w.repo), "runs"));
  building(store, "run-titled-100", REQUEST, TITLE_100);
  building(store, "run-slug", REQUEST, TITLE);
  building(store, "run-plain", REQUEST);
  return w;
}

/** The output lines of one `status` call, with the call's exit code checked. */
async function statusLines(w: World, args: string[] = []): Promise<string[]> {
  w.clearOutput();
  expect(await main(["status", ...args], w.env())).toBe(0);
  return w.stdout().split("\n");
}

/** The list line of one run. */
function lineOf(lines: string[], id: string): string {
  const line = lines.find((l) => l.includes(id));
  expect(line, `a list line for ${id}`).toBeDefined();
  return line!;
}

describe("status shows the run's title", () => {
  // scenario: status-shows-the-run-s-title/title-in-the-list
  it("ends the run's list line with the whole title, and leaves the request out", async () => {
    expect(TITLE_100).toHaveLength(100);
    const w = await seeded();
    const line = lineOf(await statusLines(w), "run-titled-100");
    expect(line.trimEnd().endsWith(TITLE_100)).toBe(true);
    expect(line).not.toContain(REQUEST);
    // Nor the 60-character request excerpt that the list showed before titles existed.
    expect(line).not.toContain(REQUEST.slice(0, 60));
    expect(line).not.toContain(REQUEST.slice(0, 20));
  });

  // scenario: status-shows-the-run-s-title/title-of-one-run
  it("shows the title on a line directly above the whole request, for one run", async () => {
    const w = await seeded();
    const lines = await statusLines(w, ["run-slug"]);
    const at = lines.findIndex((l) => l.trim() === `title: ${TITLE}`);
    expect(at).toBeGreaterThanOrEqual(0);
    expect(lines[at + 1]?.trim().startsWith("request:")).toBe(true);
    expect(lines[at + 1]).toContain(REQUEST);
  });

  // scenario: status-shows-the-run-s-title/status-without-a-title
  it("keeps the list line of a run without a title, ending with the first 60 characters of its request, and no title line", async () => {
    const w = await seeded();
    const list = await statusLines(w);
    // Today's list line for this run, copied from the output of `software-factory status` before titles existed.
    expect(lineOf(list, "run-plain")).toBe(`run-plain  building               0/1 tasks  ${REQUEST.slice(0, 60)}`);
    // The titled run in the same listing shows its title, so this test is not met by today's output alone.
    expect(lineOf(list, "run-titled-100").trimEnd().endsWith(TITLE_100)).toBe(true);

    // Today's output for the run on its own, line by line, copied from `software-factory status <run>` before titles existed.
    const one = await statusLines(w, ["run-plain"]);
    expect(one).toEqual([
      "run run-plain: building",
      `request: ${REQUEST}`,
      "  1.1  pending     attempts 0",
      "follow-up rounds: 0 (not watched)",
      "calls used: 0",
      "",
    ]);
  });
});
