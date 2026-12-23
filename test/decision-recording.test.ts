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

import { readFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { main } from "../src/cli.js";
import { RunStore } from "../src/run/store.js";
import { runFiles } from "../src/trace/paths.js";
import { readEvents } from "../src/trace/events.js";
import { factoryDir } from "../src/workspace/git.js";
import { world, CONFIG, type World } from "./support/e2e.js";

const storeOf = async (w: World) => new RunStore(join(await factoryDir(w.repo), "runs"));

/** A run stopped for a person with resume state `building`. */
async function waitingRun() {
  const w = await world({ config: { ...CONFIG, budgets: { maxCalls: 60, maxRetriesPerTask: 1 } } });
  let broken = true;
  w.script.badCode = (task) => broken && task === 1;
  expect(await main(["run", "add a slugify helper"], w.env())).toBe(0);
  const store = await storeOf(w);
  const id = store.list().at(-1)!;
  expect(store.load(id)).toMatchObject({ state: "awaiting_human", resumeTo: "building" });
  return { w, store, id, fix: () => (broken = false) };
}

const humanDecisions = (store: RunStore, id: string) =>
  readEvents(runFiles(store, id).events).filter((e) => e.type === "approval" && e.gate === "human");

describe("needs-you decisions are recorded", () => {
  it("scenario: needs-you-decisions-recorded/cli-approval-recorded", async () => {
    const { w, store, id, fix } = await waitingRun();
    fix();
    const before = readEvents(runFiles(store, id).events).length;
    expect(await main(["approve", id], w.env())).toBe(0);
    const events = readEvents(runFiles(store, id).events);
    const decisions = humanDecisions(store, id);
    expect(decisions).toHaveLength(1);
    expect(decisions[0]).toMatchObject({ ok: true, data: { by: userInfo().username, via: "cli" } });
    expect(typeof decisions[0]!.data!.at).toBe("string");
    // Appended before any event of the continued run.
    const at = events.indexOf(events.find((e) => e.seq === decisions[0]!.seq)!);
    expect(at).toBe(before);
    expect(events.length).toBeGreaterThan(at + 1);
  });

  it("records a CLI rejection without its reason", async () => {
    const { w, store, id } = await waitingRun();
    expect(await main(["reject", id, "--reason", "secret detail"], w.env())).toBe(0);
    const decisions = humanDecisions(store, id);
    expect(decisions).toHaveLength(1);
    expect(decisions[0]).toMatchObject({ ok: false, data: { by: userInfo().username, via: "cli" } });
    expect(readFileSync(runFiles(store, id).events, "utf8")).not.toContain("secret detail");
  });

  it("scenario: needs-you-decisions-recorded/refused-decision-not-recorded", async () => {
    const { w, store, id } = await waitingRun();
    expect(await main(["reject", id], w.env())).toBe(0);
    expect(humanDecisions(store, id)).toHaveLength(1); // the accepted decision
    const events = readFileSync(runFiles(store, id).events, "utf8");
    // The run is failed now, so both are refused and must record nothing.
    expect(await main(["reject", id], w.env())).toBe(1);
    expect(await main(["approve", id], w.env())).toBe(1);
    expect(readFileSync(runFiles(store, id).events, "utf8")).toBe(events);
    expect(humanDecisions(store, id)).toHaveLength(1);
  });
});
