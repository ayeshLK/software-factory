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

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parsePlanDir } from "../src/planning/format.js";
import { changeDir } from "../src/planning/planner.js";
import { runTask } from "../src/pipeline/task.js";
import { parseVerdict } from "../src/pipeline/verdict.js";
import { BudgetsSchema } from "../src/schemas/config.js";
import { EventLog } from "../src/trace/log.js";
import { checkFinalTraceability } from "../src/verify/traceability.js";
import { sh } from "./support/git.js";
import { planFixture } from "./support/workspace.js";
import { agents, APPROVE, BAD_IMPL, GOOD_IMPL, GOOD_TEST, setup, TRIVIAL_TEST, write } from "./support/pipeline.js";

describe("task pipeline: red, green, review", () => {
  it("runs a task end to end and has the factory tick and commit it", async () => {
    const t = await setup();
    const a = agents({ verify: (_n, ws) => write(ws, "test/slugify.test.js", GOOD_TEST), code: (_n, ws) => write(ws, "slug.js", GOOD_IMPL), review: () => APPROVE });
    const out = await t.go(a);
    expect(out).toMatchObject({ status: "done", attempts: 1 });
    expect(a.counts).toEqual({ verify: 1, code: 1, review: 1 });
    expect(readFileSync(join(changeDir(t.ws.path, t.change), "tasks.md"), "utf8")).toContain("- [x] 1.1");
    expect(await sh(t.ws.path, ["log", "--format=%s", "-1"])).toMatch(/^task 1\.1: /);
    expect(await sh(t.ws.path, ["status", "--porcelain"])).toBe("");
    expect(t.run().tasks.find((x) => x.id === "1.1")?.status).toBe("done");
    for (const g of ["red", "spec-immutable", "privilege-coder", "verification", "traceability", "review"]) expect(t.gates(g)).toEqual([true]);
    expect(t.events().find((e) => e.type === "task.done")?.data?.concerns).toBe("touches nothing risky");
  });

  it("rejects acceptance tests that pass without any implementation, and sends the reviewer back", async () => {
    const t = await setup();
    const a = agents({
      verify: (n, ws) => write(ws, "test/slugify.test.js", n === 1 ? TRIVIAL_TEST : GOOD_TEST),
      code: (_n, ws) => write(ws, "slug.js", GOOD_IMPL), review: () => APPROVE,
    });
    const out = await t.go(a);
    expect(out).toMatchObject({ status: "done", attempts: 2 });
    expect(a.counts.code).toBe(1); // the coder never saw the useless tests
    expect(a.prompts.verify![1]).toContain("pass without any implementation");
    expect(t.gates("red")).toEqual([false, true]);
  });

  it("returns the failing output to the coder and links the retry to the failed gate", async () => {
    const t = await setup();
    const a = agents({
      verify: (_n, ws) => write(ws, "test/slugify.test.js", GOOD_TEST),
      code: (n, ws) => write(ws, "slug.js", n === 1 ? BAD_IMPL : GOOD_IMPL), review: () => APPROVE,
    });
    expect(await t.go(a)).toMatchObject({ status: "done", attempts: 2 });
    expect(a.prompts.code![1]).toContain("FEEDBACK FROM THE LAST ATTEMPT");
    expect(a.prompts.code![1]).toContain("test failed (exit 1)");
    const ev = t.events();
    const failing = ev.find((e) => e.gate === "verification" && e.ok === false)!;
    expect(ev.find((e) => e.type === "attempt" && e.attempt === 2)?.parent).toBeDefined();
    expect(ev.filter((e) => e.type === "attempt").at(-1)!.parent).toBeGreaterThanOrEqual(failing.seq);
    expect(a.counts.verify).toBe(1); // tests are written once, not per retry
  });

  it("restores acceptance tests the coder tries to weaken", async () => {
    const t = await setup();
    const testFile = (ws: string) => join(ws, "test/slugify.test.js");
    const a = agents({
      verify: (_n, ws) => write(ws, "test/slugify.test.js", GOOD_TEST),
      code: (n, ws) => { write(ws, "slug.js", n === 1 ? BAD_IMPL : GOOD_IMPL); if (n === 1) writeFileSync(testFile(ws), TRIVIAL_TEST); }, // weaken instead of fixing
      review: () => APPROVE,
    });
    expect(await t.go(a)).toMatchObject({ status: "done", attempts: 2 });
    expect(t.gates("privilege-coder")).toEqual([false, true]);
    expect(readFileSync(testFile(t.ws.path), "utf8")).toBe(GOOD_TEST);
    expect(a.prompts.code![1]).toContain("protected");
  });

  it("stops the run and discards the change when an agent modifies the approved plan", async () => {
    const t = await setup();
    const spec = join(changeDir(t.ws.path, t.change), "specs/text-utils/spec.md");
    const original = readFileSync(spec, "utf8");
    const a = agents({
      verify: (_n, ws) => write(ws, "test/slugify.test.js", GOOD_TEST),
      code: (_n, ws) => { write(ws, "slug.js", GOOD_IMPL); writeFileSync(spec, original.replace('"hello-world"', '"x"')); },
      review: () => APPROVE,
    });
    const out = await t.go(a);
    expect(out).toMatchObject({ status: "stopped" });
    expect(readFileSync(spec, "utf8")).toBe(original);
    expect(t.run()).toMatchObject({ state: "failed" });
    expect(t.run().reason).toContain("modified the approved plan");
    expect(a.counts.review).toBe(0);
  });

  it("starts every retry fresh by default, and resumes the previous session only where configured", async () => {
    const script = (): Parameters<typeof agents>[0] => ({
      verify: (_n, ws) => write(ws, "test/slugify.test.js", GOOD_TEST),
      code: (n, ws) => write(ws, "slug.js", n === 1 ? BAD_IMPL : GOOD_IMPL), review: () => APPROVE,
    });
    const fresh = agents(script());
    expect(await (await setup()).go(fresh)).toMatchObject({ status: "done", attempts: 2 });
    expect(fresh.resumes.code).toEqual([undefined, undefined]);

    const resumed = agents(script());
    expect(await (await setup({}, { coder: "resume" })).go(resumed)).toMatchObject({ status: "done", attempts: 2 });
    expect(resumed.resumes.code).toEqual([undefined, "code1"]); // the retry continues the coder's own session
    expect(resumed.resumes.review).toEqual([undefined]); // the reviewer was not configured to resume
    expect(resumed.resumes.verify).toEqual([undefined]);
  });

  it("feeds a reviewer rejection back to the coder", async () => {
    const t = await setup();
    const a = agents({
      verify: (_n, ws) => write(ws, "test/slugify.test.js", GOOD_TEST),
      code: (_n, ws) => write(ws, "slug.js", GOOD_IMPL),
      review: (n) => (n === 1 ? JSON.stringify({ approve: false, comments: "slugify drops unicode silently", concerns: [] }) : APPROVE),
    });
    expect(await t.go(a)).toMatchObject({ status: "done", attempts: 2 });
    expect(a.prompts.code![1]).toContain("REVIEWER FEEDBACK:\nslugify drops unicode silently");
  });

  it("escalates to a human with the evidence when retries run out", async () => {
    const t = await setup({ maxRetriesPerTask: 1 });
    const a = agents({ verify: (_n, ws) => write(ws, "test/slugify.test.js", GOOD_TEST), code: (_n, ws) => write(ws, "slug.js", BAD_IMPL), review: () => APPROVE });
    const out = await t.go(a);
    expect(out).toMatchObject({ status: "escalated", attempts: 2 });
    expect(t.run()).toMatchObject({ state: "awaiting_human", resumeTo: "building" });
    expect(t.run().reason).toContain("retry limit reached for task 1.1");
    expect(t.run().reason).toContain("verification");
    expect(a.counts.review).toBe(0);
    expect(t.events().at(-1)).toMatchObject({ type: "escalated", ok: false });
  });

  it("reverts and rejects a tester that writes anything but tests", async () => {
    const t = await setup();
    const a = agents({
      verify: (n, ws) => { write(ws, "test/slugify.test.js", GOOD_TEST); if (n === 1) write(ws, "slug.js", GOOD_IMPL); },
      code: (_n, ws) => write(ws, "slug.js", GOOD_IMPL), review: () => APPROVE,
    });
    expect(await t.go(a)).toMatchObject({ status: "done", attempts: 2 });
    expect(a.prompts.verify![1]).toContain("You may only write test files");
    expect(t.gates("privilege-tester-verify")).toEqual([false, true]);
  });

  it("rejects acceptance tests that claim no scenario or an unknown one", async () => {
    const t = await setup();
    const a = agents({
      verify: (n, ws) => write(ws, "test/slugify.test.js", n === 1 ? "const test = require('node:test'); test('x', () => { throw new Error('red'); });\n" : GOOD_TEST),
      code: (_n, ws) => write(ws, "slug.js", GOOD_IMPL), review: () => APPROVE,
    });
    expect(await t.go(a)).toMatchObject({ status: "done", attempts: 2 });
    expect(a.prompts.verify![1]).toContain("no test claims any scenario");
    const b = await setup();
    const typo = agents({
      verify: (n, ws) => write(ws, "test/slugify.test.js", n === 1 ? GOOD_TEST.replace("punctuation-and-case", "punctuation") : GOOD_TEST),
      code: (_n, ws) => write(ws, "slug.js", GOOD_IMPL), review: () => APPROVE,
    });
    expect(await b.go(typo)).toMatchObject({ status: "done", attempts: 2 });
    expect(typo.prompts.verify![1]).toContain("not in the plan");
  });

  it("does not trust a review step that changes files, or an unreadable verdict", async () => {
    const t = await setup();
    const a = agents({
      verify: (_n, ws) => write(ws, "test/slugify.test.js", GOOD_TEST),
      code: (_n, ws) => write(ws, "slug.js", GOOD_IMPL),
      review: (n, ws) => { if (n === 1) { write(ws, "slug.js", "// reviewer tampering\n"); return APPROVE; } return n === 2 ? "looks fine to me" : APPROVE; },
    });
    expect(await t.go(a)).toMatchObject({ status: "done", attempts: 3 });
    expect(readFileSync(join(t.ws.path, "slug.js"), "utf8")).toBe(GOOD_IMPL);
  });

  it("counts a crashed agent step as a failed attempt", async () => {
    const t = await setup({ maxRetriesPerTask: 0 });
    const a = agents({ failStep: "verify" });
    expect(await t.go(a)).toMatchObject({ status: "escalated", attempts: 1 });
    expect(t.run().reason).toContain("agent crashed");
  });

  it("stops the run, naming the budget, when the call budget is exhausted", async () => {
    const t = await setup({ maxCalls: 1 });
    const a = agents({ verify: (_n, ws) => write(ws, "test/slugify.test.js", GOOD_TEST), code: (_n, ws) => write(ws, "slug.js", GOOD_IMPL), review: () => APPROVE });
    const out = await t.go(a);
    expect(out).toMatchObject({ status: "stopped" });
    expect(out.status === "stopped" && out.reason).toContain("call budget");
    expect(t.run().state).toBe("failed");
    expect(a.counts.code).toBe(0);
  });

  it("requires the plan to be approved first", async () => {
    const f = await planFixture();
    const plan = parsePlanDir(changeDir(f.ws.path, f.change)).plan!;
    const a = agents({});
    await expect(runTask({ store: f.store, runId: f.runId, workspace: f.ws, plan, task: plan.tasks[0]!, coder: a.coder, reviewer: a.reviewer, budgets: BudgetsSchema.parse({}), log: new EventLog(join(mkdtempSync(join(tmpdir(), "x-")), "e"), "r", { factory: "0" }) })).rejects.toThrow(/no pinned verification commands/);
  });
});

describe("superseded tests belong to the reviewer", () => {
  // An existing test that is true today and breaks once the task is implemented: the plan makes it obsolete.
  const LEGACY = `const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
test("legacy: there is no slug helper", () => { assert.strictEqual(fs.existsSync(__dirname + "/../slug.js"), false); });
`;
  const withLegacy = async () => {
    const t = await setup({ maxRetriesPerTask: 1 });
    write(t.ws.path, "test/legacy.test.js", LEGACY);
    await sh(t.ws.path, ["add", "-A"]);
    await sh(t.ws.path, ["commit", "-qm", "an older test"]);
    return t;
  };
  const writeTest = (_n: number, ws: string) => write(ws, "test/slugify.test.js", GOOD_TEST);
  const legacyPath = (t: Awaited<ReturnType<typeof setup>>) => join(t.ws.path, "test/legacy.test.js");

  // scenario: verification-gates/reviewer-retires-the-nominated-test
  it("lets the coder nominate a superseded test, and the reviewer retire it and protect the decision", async () => {
    const t = await withLegacy();
    const a = agents({
      verify: writeTest,
      code: (_n, ws) => { write(ws, "slug.js", GOOD_IMPL); return "I did it.\nSUPERSEDED: test/legacy.test.js\n"; },
      supersede: (_n, ws) => { rmSync(join(ws, "test/legacy.test.js")); },
      review: () => APPROVE,
    });
    const out = await t.go(a);
    expect(out).toMatchObject({ status: "done", attempts: 1 });
    expect(a.supersede.count).toBe(1);
    expect(a.supersede.prompts[0]).toContain("test/legacy.test.js");
    expect(a.supersede.prompts[0]).toContain("The implementation for this task now exists");
    expect(existsSync(legacyPath(t))).toBe(false);
    expect(t.gates("supersede")).toEqual([true]);
    expect(t.events().find((e) => e.gate === "supersede")?.data).toMatchObject({ nominated: 1, changed: 1, paths: "test/legacy.test.js" });
  });

  // scenario: verification-gates/reviewer-declines
  it("keeps a nominated test the reviewer leaves unchanged, and the coder must make it pass", async () => {
    const t = await withLegacy();
    const a = agents({
      verify: writeTest,
      code: (_n, ws) => { write(ws, "slug.js", GOOD_IMPL); return "SUPERSEDED: test/legacy.test.js"; },
      supersede: () => {}, review: () => APPROVE,
    });
    const out = await t.go(a);
    expect(out.status).toBe("escalated");
    expect(existsSync(legacyPath(t))).toBe(true);
    expect(a.supersede.count).toBe(2); // once per attempt, never more
    expect(t.gates("verification")).toEqual([false, false]);
  });

  // scenario: verification-gates/coder-cannot-edit-an-existing-test
  it("restores an existing test the coder deleted, fails the attempt and says how to nominate it instead", async () => {
    const t = await withLegacy();
    const a = agents({
      verify: writeTest,
      code: (n, ws) => {
        write(ws, "slug.js", GOOD_IMPL);
        if (n === 1) rmSync(join(ws, "test/legacy.test.js"));
        else return "SUPERSEDED: test/legacy.test.js";
      },
      supersede: (_n, ws) => { rmSync(join(ws, "test/legacy.test.js")); },
      review: () => APPROVE,
    });
    const out = await t.go(a);
    expect(out).toMatchObject({ status: "done", attempts: 2 });
    expect(t.gates("privilege-coder")).toEqual([false, true]);
    expect(a.prompts.code![1]).toContain("Existing tests are not yours to edit or delete");
    expect(a.prompts.code![1]).toContain("test/legacy.test.js");
    expect(existsSync(legacyPath(t))).toBe(false); // the reviewer retired it on the second attempt
  });

  // scenario: verification-gates/coder-adds-a-new-test
  it("allows the coder to add a test file that did not exist before", async () => {
    const t = await setup();
    const a = agents({
      verify: writeTest,
      code: (_n, ws) => { write(ws, "slug.js", GOOD_IMPL); write(ws, "test/extra.test.js", "const test = require(\"node:test\");\ntest(\"extra\", () => {});\n"); },
      review: () => APPROVE,
    });
    expect(await t.go(a)).toMatchObject({ status: "done", attempts: 1 });
    expect(t.gates("privilege-coder")).toEqual([true]);
  });

  // scenario: verification-gates/nomination-of-a-protected-or-non-test-file
  it("ignores nominations of files that are not existing tests, are protected, or leave the repository", async () => {
    const t = await setup();
    const a = agents({
      verify: writeTest,
      code: (_n, ws) => { write(ws, "slug.js", GOOD_IMPL); return "SUPERSEDED: slug.js\nSUPERSEDED: test/slugify.test.js\nSUPERSEDED: ../outside.test.js\nSUPERSEDED: /etc/passwd\nSUPERSEDED: test/missing.test.js"; },
      supersede: () => { throw new Error("must not run"); }, review: () => APPROVE,
    });
    expect(await t.go(a)).toMatchObject({ status: "done", attempts: 1 });
    expect(a.supersede.count).toBe(0);
    expect(t.gates("supersede")).toEqual([]);
  });

  // scenario: verification-gates/reviewer-retires-a-superseded-test, verification-gates/coder-restores-a-deleted-test
  it("protects a test the reviewer deleted while verifying: the coder cannot bring it back", async () => {
    const t = await withLegacy();
    const a = agents({
      verify: (_n, ws) => { write(ws, "test/slugify.test.js", GOOD_TEST); rmSync(join(ws, "test/legacy.test.js")); },
      code: (n, ws) => { write(ws, "slug.js", GOOD_IMPL); if (n === 1) write(ws, "test/legacy.test.js", LEGACY); },
      review: () => APPROVE,
    });
    const out = await t.go(a);
    expect(out).toMatchObject({ status: "done", attempts: 2 });
    expect(t.gates("privilege-coder")).toEqual([false, true]);
    expect(existsSync(legacyPath(t))).toBe(false);
    expect(a.prompts.code![1]).toContain("Restored: test/legacy.test.js");
  });
});

describe("verification-only tasks", () => {
  const verifyOnly = (t: Awaited<ReturnType<typeof setup>>) => ({ ...t.plan.tasks[0]!, verifyOnly: true });
  const runVerifyOnly = (t: Awaited<ReturnType<typeof setup>>, a: ReturnType<typeof agents>) =>
    runTask({ store: t.store, runId: t.runId, workspace: t.ws, plan: t.plan, task: verifyOnly(t), coder: a.coder, reviewer: a.reviewer, budgets: BudgetsSchema.parse({ maxRetriesPerTask: 3 }), log: t.log });

  it("passes on the pinned commands alone, ticks the task and makes no agent call", async () => {
    const t = await setup();
    const a = agents({});
    const out = await runVerifyOnly(t, a);
    expect(out).toMatchObject({ status: "done", attempts: 1 });
    expect(a.counts).toEqual({ verify: 0, code: 0, review: 0 });
    expect(t.run().tasks.find((x) => x.id === t.plan.tasks[0]!.id)).toMatchObject({ status: "done" });
    expect(t.events().filter((e) => e.type === "step")).toHaveLength(0);
    expect(readFileSync(join(changeDir(t.ws.path, "add-slugify"), "tasks.md"), "utf8")).toContain("- [x] 1.1");
  });

  it("waits for a person at once when a pinned command fails, without retries or agent calls", async () => {
    const t = await setup();
    write(t.ws.path, "test/red.test.js", "require('node:test')('red', () => { throw new Error('red'); });\n");
    const a = agents({});
    const out = await runVerifyOnly(t, a);
    expect(out.status).toBe("escalated");
    expect(a.counts).toEqual({ verify: 0, code: 0, review: 0 });
    expect(t.run()).toMatchObject({ state: "awaiting_human", resumeTo: "building" });
    expect(t.gates("verification")).toEqual([false]);
    expect(t.events().filter((e) => e.type === "attempt")).toHaveLength(1);
  });

  it("reverts and stops when the pinned commands change files, since a verify-only task changes nothing", async () => {
    const t = await setup();
    write(t.ws.path, "test/touch.test.js", "require('node:test')('touch', () => { require('node:fs').writeFileSync('generated.txt', 'x'); });\n");
    const out = await runVerifyOnly(t, agents({}));
    expect(out.status).toBe("escalated");
    expect(out.status === "escalated" && out.reason).toContain("may not change files");
    expect(existsSync(join(t.ws.path, "generated.txt"))).toBe(false);
  });

  it("does not let the marker skip tests for real work: the final check still needs every scenario claimed", async () => {
    const t = await setup();
    const out = await checkFinalTraceability(t.plan, t.ws.path, { planDir: "openspec" }, { ok: true, output: "" });
    expect(out.ok).toBe(false);
    expect(out.unclaimed).toHaveLength(4);
  });
});

describe("final traceability and verdicts", () => {
  it("requires every plan scenario to be claimed by some test before shipping", async () => {
    const t = await setup();
    write(t.ws.path, "test/slugify.test.js", GOOD_TEST);
    const partial = await checkFinalTraceability(t.plan, t.ws.path, { planDir: "openspec" }, { ok: true, output: "" });
    expect(partial.ok).toBe(false);
    expect(partial.unclaimed).toEqual(["truncate-by-words/invalid-limit", "truncate-by-words/text-longer-than-the-limit"]);
    write(t.ws.path, "test/truncate.test.js", "// scenario: truncate-by-words/text-longer-than-the-limit, truncate-by-words/invalid-limit\n");
    const full = await checkFinalTraceability(t.plan, t.ws.path, { planDir: "openspec" }, { ok: true, output: "" });
    expect(full.problems).toEqual([]);
    expect(full.ok).toBe(true);
  });

  it("ignores scenario claims in test files the run did not touch", async () => {
    const t = await setup();
    write(t.ws.path, "test/old.test.js", "// scenario: old-feature/long-gone, a-b/c\n");
    await sh(t.ws.path, ["add", "-A"]);
    await sh(t.ws.path, ["commit", "-qm", "earlier work"]);
    const base = await sh(t.ws.path, ["rev-parse", "HEAD"]);
    write(t.ws.path, "test/slugify.test.js", GOOD_TEST);
    write(t.ws.path, "test/truncate.test.js", "// scenario: truncate-by-words/text-longer-than-the-limit, truncate-by-words/invalid-limit\n");
    const rules = { planDir: "openspec" };
    const all = await checkFinalTraceability(t.plan, t.ws.path, rules, { ok: true, output: "" });
    expect(all.unknown).toEqual(["a-b/c", "old-feature/long-gone"]);
    const scoped = await checkFinalTraceability(t.plan, t.ws.path, rules, { ok: true, output: "" }, base);
    expect(scoped.problems).toEqual([]);
  });

  it("lets a claim in an untouched file satisfy a plan scenario the run carries forward", async () => {
    const t = await setup();
    write(t.ws.path, "test/old.test.js", "// scenario: truncate-by-words/invalid-limit, old-feature/long-gone\n");
    await sh(t.ws.path, ["add", "-A"]);
    await sh(t.ws.path, ["commit", "-qm", "earlier work"]);
    const base = await sh(t.ws.path, ["rev-parse", "HEAD"]);
    write(t.ws.path, "test/slugify.test.js", GOOD_TEST);
    write(t.ws.path, "test/truncate.test.js", "// scenario: truncate-by-words/text-longer-than-the-limit\n");
    const out = await checkFinalTraceability(t.plan, t.ws.path, { planDir: "openspec" }, { ok: true, output: "" }, base);
    expect(out.problems).toEqual([]); // the unknown id in the untouched file is not judged
    expect(out.existingOnly).toEqual(["truncate-by-words/invalid-limit"]);
  });

  it("still reports a scenario that no test anywhere claims", async () => {
    const t = await setup();
    write(t.ws.path, "test/old.test.js", "// scenario: old-feature/long-gone\n");
    await sh(t.ws.path, ["add", "-A"]);
    await sh(t.ws.path, ["commit", "-qm", "earlier work"]);
    const base = await sh(t.ws.path, ["rev-parse", "HEAD"]);
    write(t.ws.path, "test/slugify.test.js", GOOD_TEST);
    const out = await checkFinalTraceability(t.plan, t.ws.path, { planDir: "openspec" }, { ok: true, output: "" }, base);
    expect(out.unclaimed).toEqual(["truncate-by-words/invalid-limit", "truncate-by-words/text-longer-than-the-limit"]);
  });

  it("leaves a claim a changed file already had, and judges the ones the run adds", async () => {
    const t = await setup();
    const earlier = `// ${"scen"}ario: old-feature/long-gone\n`;
    write(t.ws.path, "test/old.test.js", earlier);
    await sh(t.ws.path, ["add", "-A"]);
    await sh(t.ws.path, ["commit", "-qm", "earlier work"]);
    const base = await sh(t.ws.path, ["rev-parse", "HEAD"]);
    const rules = { planDir: "openspec" };
    const check = () => checkFinalTraceability(t.plan, t.ws.path, rules, { ok: true, output: "" }, base);
    write(t.ws.path, "test/slugify.test.js", GOOD_TEST);
    write(t.ws.path, "test/old.test.js", `${earlier}// changed by the run\n`);
    expect((await check()).unknown).toEqual([]);
    write(t.ws.path, "test/old.test.js", `${earlier}// ${"scen"}ario: old-feature/misspelt\n`);
    expect((await check()).unknownFiles).toEqual({ "old-feature/misspelt": ["test/old.test.js"] });
    write(t.ws.path, "test/old.test.js", earlier);
    write(t.ws.path, "test/copy.test.js", earlier);
    expect((await check()).unknownFiles).toEqual({ "old-feature/long-gone": ["test/copy.test.js"] });
  });

  it("lets a task change a test file without removing its earlier claims", async () => {
    const t = await setup();
    const earlier = `// ${"scen"}ario: old-feature/long-gone\n`;
    write(t.ws.path, "test/slugify.test.js", earlier);
    await sh(t.ws.path, ["add", "-A"]);
    await sh(t.ws.path, ["commit", "-qm", "earlier work"]);
    t.ws.baseCommit = await sh(t.ws.path, ["rev-parse", "HEAD"]);
    const a = agents({
      verify: (_n, ws) => write(ws, "test/slugify.test.js", earlier + GOOD_TEST),
      code: (_n, ws) => write(ws, "slug.js", GOOD_IMPL), review: () => APPROVE,
    });
    expect(await t.go(a)).toMatchObject({ status: "done", attempts: 1 });
    expect(t.gates("acceptance-tests-valid")).not.toContain(false);
  });

  it("parses the reviewer's verdict and reports why an unusable one is unusable", () => {
    expect(parseVerdict('Sure.\n{"approve": false, "comments": "fix x", "concerns": ["a", 3]}')).toEqual({ approve: false, comments: "fix x", concerns: ["a"], tests: [] });
    expect(parseVerdict('{"approve": false, "tests": [{"for": " a/b ", "assert": "it is 2"}, {"for": "a/b"}, 3]}')).toMatchObject({ tests: [{ for: "a/b", assert: "it is 2" }] });
    expect(parseVerdict("no json")).toContain("no JSON");
    expect(parseVerdict('{"approve": "yes"}')).toContain("boolean");
    expect(parseVerdict("{oops}")).toContain("parsed");
    expect(existsSync(".")).toBe(true);
  });
});
