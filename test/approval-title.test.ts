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
import { EventLog } from "../src/trace/log.js";
import { runFiles } from "../src/trace/paths.js";
import { planFixture, type Fixture } from "./support/workspace.js";

const PROMPT = "Title for this run (up to 100 characters, Enter to skip): ";
const WHEN = new Date("2026-02-03T04:05:06Z");
const TITLE = "Add a slugify helper";
const newLog = () => new EventLog(join(mkdtempSync(join(tmpdir(), "alog-")), "e.jsonl"), "run1", { factory: "0.0.0" });
const count = (text: string, part: string) => text.split(part).length - 1;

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
async function atGate(f: Fixture, answers: string, whileWaiting?: () => void) {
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
  const result = await planGate({ store: f.store, runId: f.runId, workspace: f.ws, change: f.change, channel, log });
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
