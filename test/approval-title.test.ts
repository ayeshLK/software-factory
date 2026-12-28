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

// Asking for a title at plan approval, and saving the approved title with the run. The plan gate runs with the real
// terminal channel on in-memory streams.

import { mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { CliChannel } from "../src/approval/channel.js";
import { planGate } from "../src/approval/plan-gate.js";
import { changeDir } from "../src/planning/planner.js";
import { MAX_TITLE } from "../src/planning/title.js";
import type { RunStore } from "../src/run/store.js";
import { EventLog } from "../src/trace/log.js";
import { runFiles } from "../src/trace/paths.js";
import { planFixture, type Fixture } from "./support/workspace.js";

const PROMPT = "Title for this run (up to 100 characters, Enter to skip): ";
const WHEN = new Date("2026-02-03T04:05:06Z");
const TITLE = "Add a slugify helper";
const newLog = () => new EventLog(join(mkdtempSync(join(tmpdir(), "alog-")), "e.jsonl"), "run1", { factory: "0.0.0" });
const count = (text: string, part: string) => text.split(part).length - 1;

interface StoreCall {
  name: string;
  args: unknown[];
}

/** Whether a store call's arguments carry `text` (as JSON, so a state name or a field appears as it is stored). */
const mentions = (call: StoreCall, text: string): boolean => JSON.stringify(call.args).includes(text);

/**
 * The run store as the plan gate sees it. Every call is recorded. With `interruptOn`, the first call that matches
 * throws before it reaches the store, as if the process had stopped at that write.
 */
function recordingStore(store: RunStore, interruptOn?: (call: StoreCall) => boolean) {
  const calls: StoreCall[] = [];
  const state = { interrupted: false };
  const proxy = new Proxy(store, {
    get(target, prop) {
      const value: unknown = Reflect.get(target, prop, target);
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        const call = { name: String(prop), args };
        calls.push(call);
        if (!state.interrupted && interruptOn?.(call)) {
          state.interrupted = true;
          throw new Error("interrupted during approval");
        }
        return (value as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
  return { store: proxy, calls, state };
}

/** Sets the plan's `## Title` section to `title`, adding the section when the plan has none. */
function retitle(dir: string, title: string): void {
  const file = join(dir, "proposal.md");
  const text = readFileSync(file, "utf8");
  const section = `## Title\n\n${title}\n\n`;
  writeFileSync(file, text.includes("## Title") ? text.replace(/## Title\n[\s\S]*?(?=## Why)/, section) : text.replace("## Why", `${section}## Why`));
}

/** Every file of a plan folder, by its relative path. */
function snapshot(dir: string): Record<string, string> {
  const files: Record<string, string> = {};
  for (const rel of readdirSync(dir, { recursive: true }) as string[]) {
    const full = join(dir, rel);
    if (statSync(full).isFile()) files[rel] = readFileSync(full, "utf8");
  }
  return files;
}

/**
 * Runs the plan gate with the real terminal channel. The person types `answers`. With `whileWaiting`, the
 * answers are not sent until the channel has shown the plan, and `whileWaiting` runs first, as an edit made
 * while the prompt waits.
 */
async function atGate(f: Fixture, answers: string, whileWaiting?: () => void, store: RunStore = f.store) {
  const input = new PassThrough();
  const output = new PassThrough();
  let shown = "";
  let first = true;
  if (!whileWaiting) input.end(answers);
  output.on("data", (d: Buffer) => {
    shown += d;
    if (whileWaiting && first) {
      first = false;
      whileWaiting();
      input.end(answers);
    }
  });
  const channel = new CliChannel({ input, output, who: () => "ayesh", clock: () => WHEN });
  const log = newLog();
  const result = await planGate({ store, runId: f.runId, workspace: f.ws, change: f.change, channel, log });
  await new Promise((done) => setImmediate(done)); // let the last written output arrive
  return { result, shown, log };
}

describe("a missing title is asked for at plan approval", () => {
  // scenario: a-missing-title-is-asked-for-at-plan-approval/title-typed-at-approval
  it("asks once after y, saves the typed title and leaves the plan files as they were", async () => {
    const f = await planFixture();
    const dir = changeDir(f.ws.path, f.change);
    const before = snapshot(dir);
    const g = await atGate(f, `y\n${TITLE}\n`);
    expect(g.result).toMatchObject({ approved: true });
    expect(count(g.shown, PROMPT)).toBe(1);
    expect(f.run()).toMatchObject({ state: "building", approval: { approvedBy: "ayesh" }, title: TITLE });
    expect(snapshot(dir)).toEqual(before);
  });

  // scenario: a-missing-title-is-asked-for-at-plan-approval/typed-title-too-long
  it("refuses a title of 101 characters, says so, asks again and uses the second title", async () => {
    const f = await planFixture();
    const g = await atGate(f, `y\n${"x".repeat(MAX_TITLE + 1)}\n${TITLE}\n`);
    expect(g.result).toMatchObject({ approved: true });
    expect(count(g.shown, PROMPT)).toBe(2);
    expect(g.shown).toMatch(/101 characters/);
    expect(g.shown).toMatch(/limit is 100/);
    expect(f.run()).toMatchObject({ state: "building", title: TITLE });
  });

  // scenario: a-missing-title-is-asked-for-at-plan-approval/title-skipped
  it("skips the title on Enter, and still approves the run without one", async () => {
    const f = await planFixture();
    const g = await atGate(f, "y\n\n");
    expect(g.result).toMatchObject({ approved: true });
    expect(count(g.shown, PROMPT)).toBe(1);
    expect(f.run()).toMatchObject({ state: "building", approval: { approvedBy: "ayesh" } });
    expect(f.run()).not.toHaveProperty("title");
  });

  // scenario: a-missing-title-is-asked-for-at-plan-approval/title-skipped
  it("skips the title when the input closes after y, and still approves the run", async () => {
    const f = await planFixture();
    const g = await atGate(f, "y\n");
    expect(g.result).toMatchObject({ approved: true });
    expect(count(g.shown, PROMPT)).toBe(1);
    expect(f.run()).toMatchObject({ state: "building", approval: { approvedBy: "ayesh" } });
    expect(f.run()).not.toHaveProperty("title");
  });

  // scenario: a-missing-title-is-asked-for-at-plan-approval/usable-title-in-the-plan
  it("asks for no title when the plan already holds a usable one", async () => {
    const f = await planFixture();
    retitle(changeDir(f.ws.path, f.change), TITLE);
    const g = await atGate(f, "y\n");
    expect(g.result).toMatchObject({ approved: true });
    expect(count(g.shown, PROMPT)).toBe(0);
    expect(f.run()).toMatchObject({ state: "building", title: TITLE });
  });

  // scenario: a-missing-title-is-asked-for-at-plan-approval/title-fixed-while-the-prompt-waits
  it("asks for no title when the person writes one in proposal.md while the prompt waits", async () => {
    const f = await planFixture();
    const g = await atGate(f, "y\n", () => retitle(changeDir(f.ws.path, f.change), TITLE));
    expect(g.result).toMatchObject({ approved: true });
    expect(count(g.shown, PROMPT)).toBe(0);
    expect(f.run()).toMatchObject({ state: "building", title: TITLE });
  });

  // scenario: a-missing-title-is-asked-for-at-plan-approval/plan-rejected
  it("asks for no title when the person does not approve the plan", async () => {
    const f = await planFixture();
    const g = await atGate(f, "n\n\n");
    expect(g.result).toMatchObject({ approved: false });
    expect(count(g.shown, PROMPT)).toBe(0);
    expect(f.run()).toMatchObject({ state: "planning" });
    expect(f.run()).not.toHaveProperty("title");
  });
});

describe("the approved title is saved with the run", () => {
  // scenario: the-approved-title-is-saved-with-the-run/title-edited-at-approval
  it("saves the title as the plan files hold it when the person approves", async () => {
    const f = await planFixture();
    retitle(changeDir(f.ws.path, f.change), TITLE);
    const g = await atGate(f, "y\n", () => retitle(changeDir(f.ws.path, f.change), "Add slugs to page links"));
    expect(g.result).toMatchObject({ approved: true });
    expect(count(g.shown, PROMPT)).toBe(0);
    expect(f.run()).toMatchObject({ state: "building", title: "Add slugs to page links" });
  });

  // scenario: the-approved-title-is-saved-with-the-run/waiting-for-approval
  it("gives the run no title while its titled plan waits for approval, or after rejection", async () => {
    const f = await planFixture();
    retitle(changeDir(f.ws.path, f.change), TITLE);
    expect(f.run().state).toBe("awaiting_plan_approval");
    expect(f.run()).not.toHaveProperty("title");
    const g = await atGate(f, "n\n\n");
    expect(g.shown).toContain(`Title: ${TITLE}`); // the titled plan reached the gate with its title shown
    expect(count(g.shown, PROMPT)).toBe(0);
    expect(g.result).toMatchObject({ approved: false });
    expect(f.run().state).toBe("planning");
    expect(f.run()).not.toHaveProperty("title");
  });

  // scenario: the-approved-title-is-saved-with-the-run/title-kept-out-of-the-trace
  it("keeps the title out of every event in the run's trace", async () => {
    const f = await planFixture();
    retitle(changeDir(f.ws.path, f.change), TITLE);
    const g = await atGate(f, "y\n");
    expect(g.result).toMatchObject({ approved: true });
    expect(count(g.shown, PROMPT)).toBe(0);
    expect(f.run()).toMatchObject({ state: "building", title: TITLE });
    expect(g.log.read().length).toBeGreaterThan(0);
    expect(JSON.stringify(g.log.read())).not.toContain(TITLE);
  });

  // scenario: the-approved-title-is-saved-with-the-run/older-run
  it("loads a run stored without a title by an earlier version, with no title", async () => {
    const f = await planFixture();
    const stored = JSON.parse(readFileSync(join(runFiles(f.store, f.runId).dir, "run.json"), "utf8"));
    expect(stored).not.toHaveProperty("title");
    expect(f.run()).toMatchObject({ state: "awaiting_plan_approval" });
    expect(f.run()).not.toHaveProperty("title");
  });
});

describe("the approval is persisted in one write", () => {
  it("saves the title, the approval and the move to building in one store call", async () => {
    const f = await planFixture();
    const rec = recordingStore(f.store);
    const g = await atGate(f, `y\n${TITLE}\n`, undefined, rec.store);
    expect(g.result).toMatchObject({ approved: true });
    const toBuilding = rec.calls.filter((c) => mentions(c, '"building"'));
    expect(toBuilding).toHaveLength(1);
    expect(mentions(toBuilding[0]!, TITLE)).toBe(true);
    expect(mentions(toBuilding[0]!, '"approvedBy":"ayesh"')).toBe(true);
    expect(f.run()).toMatchObject({ state: "building", approval: { approvedBy: "ayesh" }, title: TITLE });
  });

  it("leaves the run awaiting approval, with no title and no approval, when the write to building is interrupted", async () => {
    const f = await planFixture();
    const rec = recordingStore(f.store, (c) => mentions(c, '"building"'));
    await atGate(f, `y\n${TITLE}\n`, undefined, rec.store).catch(() => undefined);
    expect(rec.state.interrupted).toBe(true);
    expect(f.run()).toMatchObject({ state: "awaiting_plan_approval" });
    expect(f.run()).not.toHaveProperty("title");
    expect(f.run()).not.toHaveProperty("approval");
  });

  it("keeps no title after a rejection that follows an interrupted approval", async () => {
    const f = await planFixture();
    const rec = recordingStore(f.store, (c) => mentions(c, '"building"'));
    await atGate(f, `y\n${TITLE}\n`, undefined, rec.store).catch(() => undefined);
    expect(rec.state.interrupted).toBe(true);
    const g = await atGate(f, "n\n\n");
    expect(g.result).toMatchObject({ approved: false });
    expect(f.run().state).toBe("planning");
    expect(f.run()).not.toHaveProperty("title");
    expect(f.run()).not.toHaveProperty("approval");
  });
});

describe("the title prompt uses the same cleanup as the plan", () => {
  it("treats an answer of only tabs and spaces as blank, so the title is skipped", async () => {
    const f = await planFixture();
    const g = await atGate(f, "y\n\t \t\n");
    expect(g.result).toMatchObject({ approved: true });
    expect(count(g.shown, PROMPT)).toBe(1);
    expect(f.run()).toMatchObject({ state: "building", approval: { approvedBy: "ayesh" } });
    expect(f.run()).not.toHaveProperty("title");
  });

  it("removes tabs from a typed title before measuring it, so 101 characters with one tab is accepted as 100", async () => {
    const f = await planFixture();
    const g = await atGate(f, `y\n${"a".repeat(60)}\t${"b".repeat(40)}\n`);
    expect(g.result).toMatchObject({ approved: true });
    expect(count(g.shown, PROMPT)).toBe(1);
    expect(f.run()).toMatchObject({ state: "building", title: "a".repeat(60) + "b".repeat(40) });
  });

  for (const [separator, name] of [["\u2028", "line separator (U+2028)"], ["\u2029", "paragraph separator (U+2029)"]] as const) {
    // Node 22 reads the typed line whole, so it is refused and asked again. Newer versions split the input at the
    // separator, so the part before it is read as the answer. On every version the separator is never saved.
    it(`never saves a typed title with an embedded ${name}`, async () => {
      const f = await planFixture();
      const g = await atGate(f, `y\nAdd a${separator}slugify helper\n${TITLE}\n`);
      expect(g.result).toMatchObject({ approved: true });
      expect(f.run().state).toBe("building");
      expect([TITLE, "Add a"]).toContain(f.run().title);
      expect(count(g.shown, PROMPT)).toBe(f.run().title === TITLE ? 2 : 1);
    });
  }
});
