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

import { appendFileSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { main } from "../src/cli.js";
import { RunStore } from "../src/run/store.js";
import { runFiles } from "../src/trace/paths.js";
import { factoryDir } from "../src/workspace/git.js";
import { put } from "./support/git.js";
import { world, type World } from "./support/e2e.js";

const MARKER = "DISTINCTIVE-EVIDENCE-MARKER-7f3a9";

async function finished(w: World) {
  expect(await main(["run", "add a slugify helper"], w.env())).toBe(0);
  const store = new RunStore(join(await factoryDir(w.repo), "runs"));
  const id = store.list().at(-1)!;
  w.clearOutput();
  return { store, id };
}

/** Add coder history that makes the coder's first-pass rate low (3 of 7 overall). */
function addFailingCoderTasks(store: RunStore, id: string): void {
  const file = runFiles(store, id).events;
  let seq = readFileSync(file, "utf8").split("\n").filter(Boolean).length;
  const ev = (e: Record<string, unknown>) => appendFileSync(file, JSON.stringify({ seq: ++seq, ts: "2026-12-20T00:00:00.000Z", runId: id, versions: { factory: "test" }, ...e }) + "\n");
  for (let t = 1; t <= 4; t++) {
    const b = { harness: "codex", model: "gpt-6.2-sol", taskId: `9.${t}` };
    ev({ type: "step", attempt: 1, ...b, data: { phase: "code" } });
    ev({ type: "step", attempt: 2, ...b, data: { phase: "code" } });
    ev({ type: "task.done", taskId: `9.${t}`, attempt: 2 });
  }
}

function snapshot(dir: string, out: Record<string, string> = {}): Record<string, string> {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) snapshot(p, out);
    else out[p] = readFileSync(p, "utf8");
  }
  return out;
}

describe("report --suggest", () => {
  // scenario: suggest-option-on-the-report-command/suggestions-follow-the-aggregate-report
  it("prints the report --all text, then a Suggestions section", async () => {
    const w = await world();
    const { store, id } = await finished(w);
    addFailingCoderTasks(store, id);
    expect(await main(["report", "--all"], w.env())).toBe(0);
    const plain = w.stdout();
    w.clearOutput();
    expect(await main(["report", "--suggest"], w.env())).toBe(0);
    const out = w.stdout();
    expect(out.startsWith(plain)).toBe(true);
    expect(out.slice(plain.length)).toContain("Suggestions");
    expect(out).toContain(id);
  });

  // scenario: suggest-option-on-the-report-command/plain-report-is-unchanged
  it("prints no Suggestions section without --suggest", async () => {
    const w = await world();
    const { store, id } = await finished(w);
    addFailingCoderTasks(store, id);
    expect(await main(["report", "--all"], w.env())).toBe(0);
    expect(w.stdout()).toContain("coder");
    expect(w.stdout()).not.toContain("Suggestions");
    w.clearOutput();
    expect(await main(["report"], w.env())).toBe(0);
    expect(w.stdout()).not.toContain("Suggestions");
    // and --suggest only appends to it
    const plain = w.stdout();
    w.clearOutput();
    expect(await main(["report", "--all", "--suggest"], w.env())).toBe(0);
    expect(w.stdout().startsWith(plain)).toBe(true);
    expect(w.stdout()).toContain("Suggestions");
  });

  // scenario: suggest-option-on-the-report-command/run-id-with-suggest-is-refused
  it("refuses a run id together with --suggest", async () => {
    const w = await world();
    const { id } = await finished(w);
    expect(await main(["report", id, "--suggest"], w.env())).toBe(2);
    expect(w.stderr()).toContain("all runs");
    expect(w.stdout()).not.toContain("Suggestions");
  });

  // scenario: suggest-option-on-the-report-command/listed-in-help
  it("lists --suggest on the report usage line", async () => {
    const w = await world();
    expect(await main(["--help"], w.env())).toBe(0);
    const line = w.stdout().split("\n").find((l) => /software-factory report\b/.test(l) && l.includes("[<run>]"));
    expect(line, "usage line for report").toBeDefined();
    expect(line).toContain("--suggest");
  });

  // scenario: not-enough-history-and-no-suggestions/empty-repository
  it("says there is not enough history in a repository with no runs, and exits 0", async () => {
    const w = await world();
    expect(await main(["report", "--suggest"], w.env())).toBe(0);
    expect(w.stdout()).toContain("Suggestions");
    expect(w.stdout()).toContain("not enough run history yet");
  });

  // scenario: suggestions-are-advisory-and-use-metadata-only/nothing-is-written
  it("changes no configuration, prompt file or run directory", async () => {
    const w = await world();
    const { store, id } = await finished(w);
    addFailingCoderTasks(store, id);
    put(w.repo, ".software-factory/prompts/coder.md", "coder additions\n");
    const watched = [join(w.repo, ".software-factory"), store.dir(id)];
    const before = watched.map((d) => snapshot(d));
    expect(await main(["report", "--suggest"], w.env())).toBe(0);
    expect(w.stdout()).toContain("Suggestions");
    expect(w.stdout()).toContain(".software-factory/prompts/coder.md"); // suggestions were triggered
    expect(watched.map((d) => snapshot(d))).toEqual(before);
  });

  // scenario: suggestions-are-advisory-and-use-metadata-only/evidence-content-stays-out
  it("never prints the content of an evidence file", async () => {
    const w = await world();
    const { store, id } = await finished(w);
    addFailingCoderTasks(store, id);
    const dir = runFiles(store, id).evidence;
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "note.txt"), `output ${MARKER}\n`);
    expect(await main(["report", "--suggest"], w.env())).toBe(0);
    expect(w.stdout()).toContain("Suggestions");
    expect(w.stdout()).not.toContain(MARKER);
    expect(w.stderr()).not.toContain(MARKER);
  });

  // scenario: suggestions-are-advisory-and-use-metadata-only/no-policy-or-budget-suggestions
  it("never suggests changing policy or budgets", async () => {
    const w = await world();
    const { store, id } = await finished(w);
    addFailingCoderTasks(store, id);
    expect(await main(["report", "--suggest"], w.env())).toBe(0);
    const section = w.stdout().slice(w.stdout().indexOf("Suggestions"));
    expect(section.length).toBeGreaterThan("Suggestions".length);
    expect(section).not.toMatch(/policy|budgets/);
  });
});
