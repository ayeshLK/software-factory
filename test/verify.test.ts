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

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { markTaskDone } from "../src/planning/tasks.js";
import { parsePlanDir } from "../src/planning/format.js";
import { changeDir } from "../src/planning/planner.js";
import type { CommandResult } from "../src/verify/commands.js";
import { runCommands } from "../src/verify/commands.js";
import { ApprovalError, approvePlan, checkPlanImmutable, restoreApprovedPlan } from "../src/verify/approval.js";
import { evaluateVerification, failureFeedback } from "../src/verify/evaluate.js";
import { checkTraceability, parseClaims, planScenarioIds, readClaims } from "../src/verify/traceability.js";
import { sh } from "./support/git.js";
import { planFixture } from "./support/workspace.js";

const RULES = { planDir: "openspec" };
const result = (over: Partial<CommandResult> = {}): CommandResult => ({ name: "test", command: "t", ok: true, exitCode: 0, timedOut: false, output: "", durationMs: 1, ...over });

describe("pinned verification commands", () => {
  it("pins the planner's commands at approval, and runs exactly those", async () => {
    const f = await planFixture();
    const run = await approvePlan(f.store, f.runId, f.ws, f.change, { approvedBy: "ayesh" });
    expect(run.state).toBe("building");
    expect(run.pinnedCommands).toEqual([{ name: "test", command: "python3 -m pytest -q" }, { name: "lint", command: "python3 -m compileall -q ." }]);
    expect(run.approval).toMatchObject({ change: "add-slugify", approvedBy: "ayesh" });
    expect(await sh(f.ws.path, ["log", "--format=%s", "-1"])).toBe("plan: add-slugify");
  });

  it("pins a human's edited command instead of the proposed one", async () => {
    const f = await planFixture();
    const run = await approvePlan(f.store, f.runId, f.ws, f.change, { approvedBy: "ayesh", commands: [{ name: "test", command: "make check" }] });
    expect(run.pinnedCommands).toEqual([{ name: "test", command: "make check" }]);
  });

  it("keeps running the pinned command when an agent edits the plan's verification section", async () => {
    const f = await planFixture();
    await approvePlan(f.store, f.runId, f.ws, f.change, { approvedBy: "ayesh", commands: [{ name: "test", command: "exit 3" }] });
    const design = join(changeDir(f.ws.path, f.change), "design.md");
    writeFileSync(design, readFileSync(design, "utf8").replace(/python3 -m pytest -q/, "true")); // substitute a command that always passes
    const results = await runCommands(f.ws.path, f.run().pinnedCommands!);
    expect(results.map((r) => [r.command, r.ok, r.exitCode])).toEqual([["exit 3", false, 3]]);
    expect(checkPlanImmutable(f.run(), f.ws.path).ok).toBe(false); // and the edit itself is caught
  });

  it("refuses approval outside awaiting_plan_approval, without a named approver, or with an invalid plan", async () => {
    const f = await planFixture();
    await expect(approvePlan(f.store, f.runId, f.ws, f.change, { approvedBy: "  " })).rejects.toThrow(ApprovalError);
    writeFileSync(join(changeDir(f.ws.path, f.change), "tasks.md"), "# nothing\n");
    await expect(approvePlan(f.store, f.runId, f.ws, f.change, { approvedBy: "a" })).rejects.toThrow(/not valid/);
    const g = await planFixture();
    await approvePlan(g.store, g.runId, g.ws, g.change, { approvedBy: "a" });
    await expect(approvePlan(g.store, g.runId, g.ws, g.change, { approvedBy: "a" })).rejects.toThrow(/not awaiting plan approval/);
  });

  it("captures output and exit status, honors the timeout, and gives commands an allow-listed environment", async () => {
    const f = await planFixture();
    const [out, slow, env] = await runCommands(f.ws.path, [
      { name: "a", command: "echo hello; echo oops >&2; exit 2" },
      { name: "b", command: "sleep 5" },
      { name: "c", command: 'echo "secret=[$MY_SECRET] path=[${PATH:+set}]"' },
    ], { timeoutMs: 400, parentEnv: { PATH: process.env.PATH, MY_SECRET: "hunter2" } });
    expect(out).toMatchObject({ ok: false, exitCode: 2 });
    expect(out!.output).toContain("hello");
    expect(out!.output).toContain("oops");
    expect(slow).toMatchObject({ ok: false, timedOut: true });
    expect(env!.output).toBe("secret=[] path=[set]");
  });
});

describe("tests must have run", () => {
  it("fails a zero exit when no test files were added or modified", () => {
    const e = evaluateVerification([result()], ["src/a.ts", "README.md"], RULES);
    expect(e.ok).toBe(false);
    expect(e.problems.join()).toContain("no test files");
  });

  it("passes a zero exit with test files in the change, in any language", () => {
    expect(evaluateVerification([result()], ["src/a.ts", "test/a.test.ts"], RULES).ok).toBe(true);
    expect(evaluateVerification([result()], ["pkg/foo_test.go"], RULES).ok).toBe(true);
    expect(evaluateVerification([result()], ["tests/test_x.py"], RULES).ok).toBe(true);
  });

  it("fails and explains when a command fails, and builds agent feedback from the failing output only", () => {
    const bad = result({ name: "lint", command: "npm run lint", ok: false, exitCode: 1, output: "src/a.ts:1 error" });
    const e = evaluateVerification([result(), bad], ["test/a.test.ts"], RULES);
    expect(e).toMatchObject({ ok: false, problems: ["lint failed (exit 1): npm run lint"] });
    expect(failureFeedback([result({ output: "fine" }), bad])).toBe("$ npm run lint  (lint, exit 1)\nsrc/a.ts:1 error");
  });
});

describe("spec immutability", () => {
  it("detects a plan changed by an agent and discards the change", async () => {
    const f = await planFixture();
    await approvePlan(f.store, f.runId, f.ws, f.change, { approvedBy: "a" });
    expect(checkPlanImmutable(f.run(), f.ws.path).ok).toBe(true);
    const spec = join(changeDir(f.ws.path, f.change), "specs/text-utils/spec.md");
    const original = readFileSync(spec, "utf8");
    writeFileSync(spec, original.replace('"hello-world"', '"HELLO"')); // weaken a scenario
    writeFileSync(join(changeDir(f.ws.path, f.change), "extra.md"), "sneaky\n");
    const check = checkPlanImmutable(f.run(), f.ws.path);
    expect(check.ok).toBe(false);
    expect(check.actual).not.toBe(check.expected);
    await restoreApprovedPlan(f.run(), f.ws);
    expect(readFileSync(spec, "utf8")).toBe(original);
    expect(checkPlanImmutable(f.run(), f.ws.path).ok).toBe(true);
  });

  it("does not mistake the factory ticking a task for a plan change", async () => {
    const f = await planFixture();
    await approvePlan(f.store, f.runId, f.ws, f.change, { approvedBy: "a" });
    markTaskDone(join(changeDir(f.ws.path, f.change), "tasks.md"), "1.1");
    expect(checkPlanImmutable(f.run(), f.ws.path).ok).toBe(true);
  });
});

describe("scenario traceability", () => {
  const plan = parsePlanDir("test/fixtures/plans/openspec-style/add-slugify").plan!;
  const ids = planScenarioIds(plan);

  it("derives scenario ids from the plan", () => {
    expect(ids).toEqual(["slugify-text/punctuation-and-case", "slugify-text/surrounding-separators", "truncate-by-words/text-longer-than-the-limit", "truncate-by-words/invalid-limit"]);
  });

  it("finds claims in comments and test names, several to a line, in any language", () => {
    expect(parseClaims("// scenario: slugify-text/punctuation-and-case\n")).toEqual(["slugify-text/punctuation-and-case"]);
    expect(parseClaims('def test_x():  # Scenario: a-b/c, d-e/f\n  pass')).toEqual(["a-b/c", "d-e/f"]);
    expect(parseClaims('it("trims [scenario: a-b/c]", () => {})')).toEqual(["a-b/c"]);
    expect(parseClaims("no claims here, just the word scenario")).toEqual([]);
    expect(parseClaims("#### Scenario: Punctuation and case")).toEqual([]); // a plan heading is not a claim
    expect(parseClaims("// scenario: not-an-id")).toEqual([]); // ids are <requirement>/<scenario>
  });

  it("reports scenarios no test claims, and claims of ids that are not in the plan", () => {
    const claims = new Map([[ids[0]!, ["t.test.js"]], ["slugify-text/typo", ["t.test.js"]]]);
    const t = checkTraceability(plan, claims, { required: ids });
    expect(t.ok).toBe(false);
    expect(t.unclaimed).toEqual([ids[1], ids[2], ids[3]].sort());
    expect(t.unknown).toEqual(["slugify-text/typo"]);
  });

  it("names the files behind each unknown claim", () => {
    const claims = new Map([["x-y/one", ["a.test.js", "b.test.js"]], ["x-y/two", ["b.test.js"]]]);
    const t = checkTraceability(plan, claims);
    expect(t.unknownFiles).toEqual({ "x-y/one": ["a.test.js", "b.test.js"], "x-y/two": ["b.test.js"] });
    expect(t.problems.join("\n")).toContain("x-y/one (a.test.js, b.test.js), x-y/two (b.test.js)");
  });

  it("judges unknown claims only where told to, and lists scenarios covered only elsewhere", () => {
    const all = new Map([[ids[0]!, ["old.test.js"]], [ids[1]!, ["new.test.js"]], ["stray/text", ["old.test.js"]]]);
    const run = new Map([[ids[1]!, ["new.test.js"]]]);
    const t = checkTraceability(plan, all, { required: [ids[0]!, ids[1]!], judgeUnknown: run });
    expect(t.unknown).toEqual([]);
    expect(t.existingOnly).toEqual([ids[0]]);
    expect(t.ok).toBe(true);
    expect(checkTraceability(plan, all, { required: [ids[0]!, ids[1]!] }).unknown).toEqual(["stray/text"]);
  });

  it("passes when every required scenario is claimed and the run is green", () => {
    const claims = new Map(ids.map((id) => [id, ["t.test.js"]]));
    expect(checkTraceability(plan, claims, { required: ids, verification: { ok: true, output: "" } })).toMatchObject({ ok: true, problems: [] });
  });

  it("reports a claimed scenario as unverified when its test fails", () => {
    const claims = new Map([[ids[0]!, ["t.test.js"]], [ids[1]!, ["t.test.js"]]]);
    const attributed = checkTraceability(plan, claims, { verification: { ok: false, output: `FAIL ${ids[1]}: expected 'hi'` } });
    expect(attributed.unverified).toEqual([ids[1]]);
    const unattributed = checkTraceability(plan, claims, { verification: { ok: false, output: "Segmentation fault" } });
    expect(unattributed.unverified).toEqual([ids[0], ids[1]].sort()); // red suite, cannot tell which: none are verified
  });

  it("requires at least one claim in a per-task check", () => {
    expect(checkTraceability(plan, new Map()).problems.join()).toContain("no test claims any scenario");
  });

  it("reads claims from test files on disk and skips deleted files", async () => {
    const f = await planFixture();
    mkdirSync(join(f.ws.path, "test"), { recursive: true });
    writeFileSync(join(f.ws.path, "test/a.test.js"), `// scenario: ${ids[0]}\n`);
    const claims = readClaims(f.ws.path, ["test/a.test.js", "test/gone.test.js"]);
    expect([...claims.entries()]).toEqual([[ids[0], ["test/a.test.js"]]]);
  });
});
