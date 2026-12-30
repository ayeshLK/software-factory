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

import { cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { summarizePlan } from "../src/approval/plan-gate.js";
import { main } from "../src/cli.js";
import { parsePlanDir } from "../src/planning/format.js";
import { coreLayer } from "../src/prompts/core.js";
import { RunStore } from "../src/run/store.js";
import { targetedCommands, targetedTests } from "../src/verify/red-check.js";
import { factoryDir } from "../src/workspace/git.js";
import { SCENARIOS, world, type World } from "./support/e2e.js";
import { put, sh } from "./support/git.js";

const OPENSPEC = "test/fixtures/plans/openspec-style/add-slugify";
const SECTION = (command: string) => `\n## Red check\n\n- test: \`${command}\`\n`;

function parseWith(extra: string) {
  const dir = join(mkdtempSync(join(tmpdir(), "plan-")), "change");
  cpSync(OPENSPEC, dir, { recursive: true });
  writeFileSync(join(dir, "design.md"), readFileSync(join(dir, "design.md"), "utf8") + extra);
  return parsePlanDir(dir);
}

const storeOf = async (w: World) => new RunStore(join(await factoryDir(w.repo), "runs"));
const lastRun = async (w: World) => {
  const store = await storeOf(w);
  return store.load(store.list().at(-1)!);
};
const trace = async (w: World) => {
  const store = await storeOf(w);
  return readFileSync(join(store.dir(store.list().at(-1)!), "events.jsonl"), "utf8")
    .split("\n").filter(Boolean).map((line) => JSON.parse(line) as { type: string; gate?: string; ok?: boolean; data?: Record<string, unknown> });
};
const reds = async (w: World) => (await trace(w)).filter((e) => e.gate === "red");
const run = (w: World) => main(["run", "add a slugify helper", "--headless"], w.env());
const PASSES_ANYWAY = `// scenario: ${SCENARIOS}\nrequire("node:test")("nothing", () => {});\n`;

describe("a plan can declare a red check command", () => {
  // scenario: a-plan-can-declare-a-red-check-command/declared, a-plan-can-declare-a-red-check-command/not-a-verification-command
  it("reads the command and shows it at the gate apart from the verification commands", () => {
    const { plan, problems } = parseWith(SECTION("npx vitest run {testFiles}"));
    expect(problems).toEqual([]);
    expect(plan!.redCheckCommand).toEqual({ name: "test", command: "npx vitest run {testFiles}" });
    expect(plan!.verificationCommands.map((c) => c.command)).not.toContain("npx vitest run {testFiles}");
    const summary = summarizePlan(plan!);
    expect(summary.indexOf("npx vitest run {testFiles}")).toBeGreaterThan(-1);
    expect(summary.indexOf("npx vitest run {testFiles}")).toBeLessThan(summary.indexOf("Verification commands the factory will run"));
  });

  // scenario: a-plan-can-declare-a-red-check-command/not-declared
  it("is valid without the section", () => {
    const { plan, problems } = parseWith("");
    expect(problems).toEqual([]);
    expect(plan!.redCheckCommand).toBeUndefined();
  });

  // scenario: a-plan-can-declare-a-red-check-command/placeholder-missing, a-plan-can-declare-a-red-check-command/more-than-one-command
  it("is not valid without the placeholder or with two commands", () => {
    expect(parseWith(SECTION("npx vitest run")).problems.join()).toContain("'## Red check' command must contain {testFiles}");
    expect(parseWith(`${SECTION("a {testFiles}")}- more: \`b {testFiles}\`\n`).problems.join()).toContain("'## Red check' section takes one command");
  });

  // scenario: planners-are-told-when-to-declare-a-red-check-command/planner-instructions
  it("is described to the planner", () => {
    expect(coreLayer("planner.builtin")).toContain('"## Red check" (optional)');
    expect(coreLayer("planner.builtin")).toContain("{testFiles}");
  });
});

describe("which files the red check command is run for", () => {
  // scenario: the-red-check-runs-the-tasks-test-files-when-the-plan-says-how/helper-file
  it("takes the files that claim a scenario of the task, and leaves out helpers and missing files", () => {
    const dir = mkdtempSync(join(tmpdir(), "red-"));
    put(dir, "test/b.test.js", "// scenario: a/two\n");
    put(dir, "test/a.test.js", "// scenario: a/one\n");
    put(dir, "test/helper.js", "module.exports = 1;\n");
    expect(targetedTests(dir, ["test/b.test.js", "test/a.test.js", "test/helper.js", "test/gone.test.js"], ["a/one", "a/two"]))
      .toEqual(["test/a.test.js", "test/b.test.js"]);
    expect(targetedCommands({ name: "test", command: "run {testFiles}" }, ["test/a.test.js"]))
      .toEqual([{ name: "test test/a.test.js", command: "run test/a.test.js" }]);
  });

  // scenario: the-red-check-runs-the-tasks-test-files-when-the-plan-says-how/path-with-shell-characters
  it("takes none when a name is not plain, so no such name reaches the shell", () => {
    const dir = mkdtempSync(join(tmpdir(), "red-"));
    for (const name of ["test/a b.test.js", "test/$(touch x).test.js", "test/it's.test.js", "-x.test.js"]) {
      put(dir, name, "// scenario: a/one\n");
      put(dir, "test/ok.test.js", "// scenario: a/one\n");
      expect(targetedTests(dir, ["test/ok.test.js", name], ["a/one"]), name).toEqual([]);
    }
  });
});

describe("a run with a red check command", () => {
  // scenario: the-red-check-runs-the-tasks-test-files-when-the-plan-says-how/every-file-fails, a-targeted-red-is-confirmed-by-a-green/green-confirms
  it("runs it for each new test file, before the code and after, and finishes", async () => {
    const record = join(mkdtempSync(join(tmpdir(), "ran-")), "files");
    const w = await world({ redCheck: `echo {testFiles} >> ${record} && node --test {testFiles}` });
    expect(await run(w)).toBe(0);
    expect((await lastRun(w)).state).toBe("done");
    expect(readFileSync(record, "utf8").trim().split("\n")).toEqual([1, 2].flatMap((n) => [`test/t${n}.test.js`, `test/t${n}.test.js`]));
    expect((await reds(w)).map((e) => e.data?.["targeted"])).toEqual([1, 1, undefined]);
  });

  // scenario: the-red-check-runs-the-tasks-test-files-when-the-plan-says-how/one-file-passes
  it("rejects a test that passes without the implementation, and names it", async () => {
    const w = await world({ redCheck: "node --test {testFiles}" });
    w.script.testSource = (call) => (call === 1 ? PASSES_ANYWAY : undefined);
    expect(await run(w)).toBe(0);
    expect((await reds(w))[0]!.ok).toBe(false);
  });

  // scenario: a-targeted-red-is-confirmed-by-a-green/green-confirms
  it("keeps what the command writes or stages out of the worktree and the commit", async () => {
    const w = await world({ redCheck: "echo left > leftover.txt; echo '// changed' >> lib.js; git add -A; node --test {testFiles}" });
    expect(await run(w)).toBe(0);
    const done = await lastRun(w);
    expect(done.state).toBe("done");
    expect(await sh(done.workspace!.path, ["ls-files", "leftover.txt"])).toBe("");
    expect(readFileSync(join(done.workspace!.path, "lib.js"), "utf8")).not.toContain("// changed");
  });

  // scenario: a-targeted-red-is-confirmed-by-a-green/green-rewrites-a-test
  it("does not take a pass that rewrote the test as confirmation", async () => {
    // Fails while the code is missing; once it is there, "updates" the test and passes.
    const w = await world({ redCheck: "node --test {testFiles} && echo '// updated' >> {testFiles}" });
    expect(await run(w)).toBe(0);
    expect((await reds(w)).some((e) => e.data?.["fallback"] === 1)).toBe(true);
  });

  // scenario: the-red-check-runs-the-tasks-test-files-when-the-plan-says-how/helper-file
  it("takes no file for a task that owns no scenario", () => {
    const dir = mkdtempSync(join(tmpdir(), "red-"));
    put(dir, "test/a.test.js", "// scenario: a/one\n");
    expect(targetedTests(dir, ["test/a.test.js"], [])).toEqual([]);
    expect(targetedTests(dir, ["test/a.test.js"], undefined)).toEqual([]);
  });

  // scenario: the-red-check-runs-the-tasks-test-files-when-the-plan-says-how/broken-environment
  it("stops for a person when the command cannot run, though another file passes", async () => {
    const w = await world({ redCheck: "no-such-runner {testFiles}", tasks: (text) => text.replace("(covers: slugify-text)", "(covers: slugify-text) (interface: lib.js exports f1)") });
    await run(w);
    const stopped = await lastRun(w);
    expect(stopped.state).toBe("awaiting_human");
    expect(stopped.reason).toContain("a tool it needs is missing");
  });

  // scenario: a-targeted-red-is-confirmed-by-a-green/fallback-agrees
  it("falls back to the full red check when the command fails with the code there too", async () => {
    const w = await world({ redCheck: "false {testFiles}" });
    expect(await run(w)).toBe(0);
    expect((await lastRun(w)).state).toBe("done");
    expect((await reds(w)).some((e) => e.ok && e.data?.["fallback"] === 1)).toBe(true);
  });

  // scenario: a-targeted-red-is-confirmed-by-a-green/the-command-selects-nothing
  it("stops for a person when the command selects nothing and the test passes without the code", async () => {
    const w = await world({ redCheck: "false {testFiles}" });
    w.script.testSource = () => PASSES_ANYWAY;
    await run(w);
    const stopped = await lastRun(w);
    expect(stopped.state).toBe("awaiting_human");
    expect(stopped.reason).toContain("pass without any implementation");
    expect(existsSync(join(stopped.workspace!.path, "lib.js"))).toBe(true);
  });
});
