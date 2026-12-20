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

import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { HarnessAdapter, StepRequest, StepResult } from "../src/harness/types.js";
import { parsePlanDir } from "../src/planning/format.js";
import { changeDir } from "../src/planning/planner.js";
import { runTask, type TaskOutcome } from "../src/pipeline/task.js";
import { parseVerdict } from "../src/pipeline/verdict.js";
import { BudgetsSchema } from "../src/schemas/config.js";
import { EventLog } from "../src/trace/log.js";
import { approvePlan } from "../src/verify/approval.js";
import { checkFinalTraceability } from "../src/verify/traceability.js";
import { sh } from "./support/git.js";
import { planFixture } from "./support/workspace.js";

const SCEN = "slugify-text/punctuation-and-case, slugify-text/surrounding-separators";
const GOOD_TEST = `// scenario: ${SCEN}
const test = require("node:test");
const assert = require("node:assert");
test("slugify", () => {
  const { slugify } = require("../slug.js");
  assert.strictEqual(slugify("Hello, World!"), "hello-world");
  assert.strictEqual(slugify("  --Hi--  "), "hi");
});
`;
const TRIVIAL_TEST = `// scenario: ${SCEN}\nconst test = require("node:test");\ntest("slugify", () => {});\n`;
const GOOD_IMPL = `exports.slugify = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");\n`;
const BAD_IMPL = `exports.slugify = (s) => s.toLowerCase();\n`;
const APPROVE = JSON.stringify({ approve: true, comments: "", concerns: ["touches nothing risky"] });

type Fn = (n: number, ws: string, req: StepRequest) => string | void;
interface Scripts { verify?: Fn; code?: Fn; review?: Fn; failStep?: "verify" | "code" | "review" }

function write(ws: string, rel: string, text: string): void {
  mkdirSync(join(ws, rel, ".."), { recursive: true });
  writeFileSync(join(ws, rel), text);
}

function agents(s: Scripts) {
  const counts = { verify: 0, code: 0, review: 0 };
  const prompts: Record<string, string[]> = { verify: [], code: [], review: [] };
  const mk = (name: "claude" | "codex"): HarnessAdapter => ({
    name,
    version: async () => "stub",
    run: async (req): Promise<StepResult> => {
      const phase = req.prompt.startsWith("PHASE: VERIFY") ? "verify" : req.prompt.startsWith("PHASE: CODE") ? "code" : "review";
      counts[phase]++;
      prompts[phase]!.push(req.prompt);
      const fn = s[phase];
      const out = fn?.(counts[phase], req.cwd, req) ?? "";
      const failed = s.failStep === phase;
      return { ok: !failed, output: out, exitCode: failed ? 1 : 0, timedOut: false, error: failed ? "agent crashed" : undefined, sessionRef: { harness: name, sessionId: `${phase}${counts[phase]}` }, costUsd: 0.01, durationMs: 1, harnessVersion: "stub" };
    },
  });
  return { coder: { adapter: mk("codex"), model: "gpt-6.2-sol" }, reviewer: { adapter: mk("claude"), model: "sonnet" }, counts, prompts };
}

async function setup(budgets: Record<string, number> = {}) {
  const f = await planFixture();
  await approvePlan(f.store, f.runId, f.ws, f.change, { approvedBy: "ayesh", commands: [{ name: "test", command: "node --test" }] });
  const plan = parsePlanDir(changeDir(f.ws.path, f.change)).plan!;
  const log = new EventLog(join(mkdtempSync(join(tmpdir(), "plog-")), "e.jsonl"), f.runId, { factory: "0.0.0" });
  const go = (a: ReturnType<typeof agents>): Promise<TaskOutcome> =>
    runTask({ store: f.store, runId: f.runId, workspace: f.ws, plan, task: plan.tasks[0]!, coder: a.coder, reviewer: a.reviewer, budgets: BudgetsSchema.parse({ maxRetriesPerTask: 2, ...budgets }), log });
  return { ...f, plan, log, go, events: () => log.read(), gates: (name: string) => log.read().filter((e) => e.gate === name).map((e) => e.ok) };
}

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

  it("reverts and rejects a reviewer that writes anything but tests", async () => {
    const t = await setup();
    const a = agents({
      verify: (n, ws) => { write(ws, "test/slugify.test.js", GOOD_TEST); if (n === 1) write(ws, "slug.js", GOOD_IMPL); },
      code: (_n, ws) => write(ws, "slug.js", GOOD_IMPL), review: () => APPROVE,
    });
    expect(await t.go(a)).toMatchObject({ status: "done", attempts: 2 });
    expect(a.prompts.verify![1]).toContain("You may only write test files");
    expect(t.gates("privilege-reviewer-verify")).toEqual([false, true]);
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

  it("parses the reviewer's verdict and reports why an unusable one is unusable", () => {
    expect(parseVerdict('Sure.\n{"approve": false, "comments": "fix x", "concerns": ["a", 3]}')).toEqual({ approve: false, comments: "fix x", concerns: ["a"] });
    expect(parseVerdict("no json")).toContain("no JSON");
    expect(parseVerdict('{"approve": "yes"}')).toContain("boolean");
    expect(parseVerdict("{oops}")).toContain("parsed");
    expect(existsSync(".")).toBe(true);
  });
});
