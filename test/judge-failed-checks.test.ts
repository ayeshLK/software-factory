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

import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { main } from "../src/cli.js";
import type { StepRequest } from "../src/harness/types.js";
import { changedLines, grounded, revisionOf } from "../src/pipeline/judgement.js";
import { parseJudgement } from "../src/pipeline/verdict.js";
import { coreLayer } from "../src/prompts/core.js";
import { RunStore } from "../src/run/store.js";
import { exportRun } from "../src/trace/export.js";
import { changedTests } from "../src/workspace/ship.js";
import { factoryDir } from "../src/workspace/git.js";
import { world } from "./support/e2e.js";
import { sh } from "./support/git.js";
import { agents, APPROVE, BAD_IMPL, GOOD_IMPL, GOOD_TEST, SCEN, setup, write, type Scripts } from "./support/pipeline.js";

const judged = (fault: string, note = "NOTE-FOR-FIXING", why = "WHY-IT-SAYS-SO") => JSON.stringify({ fault, note, why });

async function run(scripts: Scripts) {
  const t = await setup({ maxRetriesPerTask: 3 });
  const a = agents({ verify: (_n, ws) => write(ws, "test/slug.test.js", GOOD_TEST), review: () => APPROVE, ...scripts });
  const outcome = await t.go(a);
  return { ...t, a, outcome };
}
const badThenGood: Scripts["code"] = (n, ws) => write(ws, "slug.js", n === 1 ? BAD_IMPL : GOOD_IMPL);

describe("a failed check is judged", () => {
  // scenario: a-failed-check-is-judged-before-it-is-sent-on/the-code-is-at-fault, a-failed-check-is-judged-before-it-is-sent-on/every-failure
  it("judges the first failure, and gives the coder the output and the note", async () => {
    const t = await run({ code: badThenGood, judge: () => judged("code") });
    expect(t.outcome).toMatchObject({ status: "done", attempts: 2 });
    expect(t.a.judge.count).toBe(1);
    expect(t.a.judge.prompts[0]).toContain("FAILING CHECKS:");
    expect(t.a.judge.prompts[0]).toContain("DIFF:");
    expect(t.a.prompts.code![1]).toContain("NOTE-FOR-FIXING");
    expect(t.events().find((e) => e.gate === "judge")?.data).toEqual({ fault: "code" });
    expect(JSON.stringify(t.events())).not.toContain("WHY-IT-SAYS-SO");
  });

  // scenario: a-failed-check-is-judged-before-it-is-sent-on/cannot-tell
  it.each([
    ["a test", judged("test")],
    ["both", judged("both")],
    ["cannot tell", judged("unsure")],
    ["nothing usable", "I think the test is wrong"],
  ])("stops for a person, keeping the work, when the judge says %s", async (_name, reply) => {
    const t = await run({ code: badThenGood, judge: () => reply });
    expect(t.outcome.status).toBe("stopped");
    expect(t.a.counts.code).toBe(1);
    expect(t.run()).toMatchObject({ state: "awaiting_human", judgement: { taskId: "1.1" } });
    expect(t.run().reason).toContain("--fault code|test|both");
    expect(readFileSync(join(t.ws.path, "slug.js"), "utf8")).toBe(BAD_IMPL);
  });

  it("cuts a long explanation and keeps the commands", async () => {
    const t = await run({ code: badThenGood, judge: () => judged("unsure", "", "w".repeat(3000)) });
    expect(t.run().reason!.length).toBeLessThan(900);
    expect(t.run().reason).toContain("to start the task again");
  });

  it("keeps the saved test files out of the evidence that is exported", async () => {
    const t = await run({ code: badThenGood, judge: () => judged("unsure") });
    expect(t.run().judgement!.file).toMatch(/^state\//);
  });

  // scenario: judge-prompt/judge-prompt
  it("keeps the four answers in the core layer and reads anything else as unsure", () => {
    const core = coreLayer("reviewer.judge");
    for (const answer of ['"code"', '"test"', '"both"', '"unsure"']) expect(core).toContain(answer);
    expect(parseJudgement('{"fault": "maybe"}').fault).toBe("unsure");
    expect(parseJudgement("{").fault).toBe("unsure");
  });
});

/** A whole run in which the first task's code is wrong once, so its checks fail and the judge is asked. */
async function stoppedRun(reply: string) {
  const w = await world();
  w.script.badCode = (task, attempt) => task === 1 && attempt === 1;
  w.script.judge = () => reply;
  const base = w.env();
  const seen: StepRequest[] = [];
  const spy = (adapter: NonNullable<typeof base.adapters>["claude"]) => ({
    ...adapter,
    canDenyRead: async () => true,
    run: async (req: StepRequest) => {
      seen.push(req);
      const result = await adapter.run(req);
      // The stand-in tester writes a new file each call; one that revises rewrites the accepted one.
      return result;
    },
  });
  const env = () => w.env({ adapters: { claude: spy(base.adapters!.claude), codex: spy(base.adapters!.codex) } });
  await main(["run", "add a slugify helper"], env()).catch(() => 1);
  const store = new RunStore(join(await factoryDir(w.repo), "runs"));
  const id = store.list().at(-1)!;
  expect(store.load(id)).toMatchObject({ state: "awaiting_human", judgement: { taskId: "1.1" } });
  const worktree = store.load(id).workspace!.path;
  seen.length = 0;
  w.clearOutput();
  const approve = (...args: string[]) => main(["approve", id, ...args], env());
  return { w, env, store, id, worktree, seen, approve };
}

describe("a person says who is at fault", () => {
  // scenario: a-person-can-name-the-fault/answer-names-the-coder
  it("carries on with the coder, the note and the same work", async () => {
    const r = await stoppedRun(judged("unsure"));
    expect(existsSync(join(r.worktree, "lib.js"))).toBe(true);

    expect(await r.approve("--fault", "code", "--note", "FROM-THE-PERSON"), r.w.stderr()).toBe(0);

    expect(r.store.load(r.id)).toMatchObject({ state: "done" });
    expect(r.store.load(r.id).judgement).toBeUndefined();
    const first = r.seen.find((q) => q.prompt.startsWith("PHASE: CODE"))!;
    expect(first.prompt).toContain("TASK 1.1");
    expect(first.prompt).toContain("FROM-THE-PERSON");
    // The tester was not asked to start the task over.
    expect(r.seen.findIndex((q) => q.prompt.startsWith("PHASE: VERIFY") && q.prompt.includes("TASK 1.1"))).toBe(-1);
  });

  // scenario: a-person-can-name-the-fault/answer-names-the-tester
  it("has the tester correct its tests in a private copy, told the person's note", async () => {
    const r = await stoppedRun(judged("test"));
    await r.approve("--fault", "test", "--note", "FROM-THE-PERSON");
    const tester = r.seen.find((q) => q.prompt.includes("says these tests are at fault"))!;
    expect(tester.prompt).toContain("FROM-THE-PERSON");
    expect(tester.prompt).not.toContain("NOTE-FOR-FIXING"); // the judge saw the implementation
    expect(tester.cwd).not.toBe(r.worktree);
    expect(tester.denyRead).toContain(r.worktree);
  });

  // scenario: a-person-can-name-the-fault/work-changed-while-waiting
  it("refuses the answer when the work was changed, and leaves the run waiting", async () => {
    const r = await stoppedRun(judged("unsure"));
    writeFileSync(join(r.worktree, "lib.js"), "// by hand\n");
    expect(await r.approve("--fault", "code")).not.toBe(0);
    expect(r.w.stderr()).toContain("changed while it waited");
    expect(r.store.load(r.id).state).toBe("awaiting_human");
  });

  // scenario: a-person-can-name-the-fault/work-changed-while-waiting
  it("refuses the answer when something was committed while the run waited", async () => {
    const r = await stoppedRun(judged("unsure"));
    await sh(r.worktree, ["commit", "-q", "--allow-empty", "-m", "by hand"]);
    expect(await r.approve("--fault", "code")).not.toBe(0);
    expect(r.w.stderr()).toContain("changed while it waited");
  });

  it("refuses the answer when something else was staged while the run waited", async () => {
    const r = await stoppedRun(judged("unsure"));
    const file = join(r.worktree, "lib.js");
    const stopped = readFileSync(file, "utf8");
    writeFileSync(file, "// staged by hand\n");
    await sh(r.worktree, ["add", "lib.js"]);
    writeFileSync(file, stopped);
    expect(await r.approve("--fault", "code")).not.toBe(0);
  });

  // scenario: a-person-can-name-the-fault/answer-names-the-tester
  it("asks the person again, not the coder, when the checks still fail after the tester alone", async () => {
    const r = await stoppedRun(judged("test"));
    r.w.script.judge = () => judged("code");
    await r.approve("--fault", "test");
    expect(r.store.load(r.id)).toMatchObject({ state: "awaiting_human" });
    expect(r.store.load(r.id).reason).toContain("still fail after the tester's correction");
    expect(r.seen.some((q) => q.prompt.startsWith("PHASE: CODE") || q.prompt.startsWith("PHASE: JUDGE"))).toBe(false);
  });

  // scenario: a-person-can-name-the-fault/plain-approval
  it("starts the task again from its last commit on a plain approval", async () => {
    const r = await stoppedRun(judged("unsure"));
    expect(await r.approve(), r.w.stderr()).toBe(0);
    expect(r.store.load(r.id)).toMatchObject({ state: "done" });
    expect(r.seen.some((q) => q.prompt.startsWith("PHASE: VERIFY") && q.prompt.includes("TASK 1.1"))).toBe(true);
  });

  it("rejects a fault that is not one of the three, and --fault on a run that did not ask", async () => {
    const r = await stoppedRun(judged("unsure"));
    expect(await r.approve("--fault", "neither")).not.toBe(0);
    await r.approve("--fault", "code");
    r.w.clearOutput();
    expect(await r.approve("--fault", "code")).not.toBe(0);
  });

  // scenario: judgements-and-answers-are-recorded/counting-disagreement
  it("counts a person overruling the judge in the report", async () => {
    const r = await stoppedRun(judged("test"));
    await r.approve("--fault", "code");
    r.w.clearOutput();
    await main(["report", "--all"], r.env());
    expect(r.w.stdout()).toContain("answered by a person: 1, overruling the judge: 1");
  });
});

const WRONG_LINE = `assert.strictEqual(slugify("Hello, World!"), "hello_world");`;
const WRONG_TEST = GOOD_TEST.replace(`assert.strictEqual(slugify("Hello, World!"), "hello-world");`, WRONG_LINE);
const SCENARIO = SCEN.split(", ")[0]!;

/** A tester whose first test asserts something the plan contradicts, and who puts it right when asked. */
const wrongThenRight: Scripts["verify"] = (n, ws) => write(ws, "test/slug.test.js", n === 1 ? WRONG_TEST : GOOD_TEST);

const blame = (t: { plan: Awaited<ReturnType<typeof setup>>["plan"] }, over: Record<string, string> = {}) => {
  const scenario = t.plan.requirements.flatMap((r) => r.scenarios).find((s) => s.id === SCENARIO)!;
  return JSON.stringify({ fault: "test", note: "NOTE-FOR-FIXING", why: "w", tests: [{ file: "test/slug.test.js", kind: "wrong", for: SCENARIO, spec: scenario.then, line: WRONG_LINE, ...over }] });
};

async function routed(options: { reply?: (t: Awaited<ReturnType<typeof setup>>) => string; better?: "new" | "old" | "equal"; boundary?: boolean } = {}) {
  const t = await setup({ maxRetriesPerTask: 4 });
  const steps: StepRequest[] = [];
  const a = agents({ verify: wrongThenRight, code: (_n, ws) => write(ws, "slug.js", GOOD_IMPL), review: () => APPROVE, judge: () => (options.reply ?? blame)(t) });
  const step = a.reviewer.adapter.run.bind(a.reviewer.adapter);
  a.reviewer.adapter.canDenyRead = async () => options.boundary ?? true;
  a.reviewer.adapter.run = async (req) => {
    steps.push(req);
    if (!req.prompt.startsWith("PHASE: COMPARE")) return step(req);
    const versions = req.prompt.slice(req.prompt.indexOf("VERSION A:"));
    const newIsA = versions.indexOf(`"hello-world"`) < versions.indexOf(`"hello_world"`);
    const pick = options.better ?? "new";
    const better = pick === "equal" ? "equal" : (pick === "new") === newIsA ? "A" : "B";
    return { ...(await step({ ...req, prompt: "PHASE: REVIEW" })), output: JSON.stringify({ better }) };
  };
  const outcome = await t.go(a);
  const testFile = () => readFileSync(join(t.ws.path, "test/slug.test.js"), "utf8");
  return { ...t, a, steps, outcome, testFile };
}

describe("a test fault goes to the tester without asking", () => {
  // scenario: a-failed-check-is-judged-before-it-is-sent-on/a-test-is-at-fault, the-tester-may-change-what-contradicts-the-spec/wrong-assertion-replaced, a-changed-assertion-passes-a-blind-check/new-version-wins
  it("has the tester correct it blind, checks the change blind, and notes it", async () => {
    const t = await routed();
    expect(t.outcome).toMatchObject({ status: "done" });
    expect(t.testFile()).toBe(GOOD_TEST);
    expect(t.a.counts.code).toBe(1);
    const tester = t.steps.find((q) => q.prompt.includes("says these tests are at fault"))!;
    expect(tester.prompt).toContain(WRONG_LINE);
    expect(tester.prompt).not.toContain("NOTE-FOR-FIXING");
    expect(tester.denyRead).toContain(t.ws.path);
    const compare = t.steps.find((q) => q.prompt.startsWith("PHASE: COMPARE"))!;
    expect(compare.cwd).not.toBe(t.ws.path);
    expect(compare.denyRead).toContain(t.ws.path);
    expect(compare.prompt).not.toContain("exports.slugify");
    expect(t.run().testChanges).toEqual([expect.objectContaining({ by: "judge", file: "test/slug.test.js", removed: [expect.stringContaining(WRONG_LINE)], for: [SCENARIO] })]);
    expect(t.gates("blind-check")).toEqual([true]);
  });

  // scenario: a-changed-assertion-passes-a-blind-check/old-version-wins-or-unclear
  it.each(["old", "equal"] as const)("stops for a person when the blind check answers %s", async (better) => {
    const t = await routed({ better });
    expect(t.outcome.status).toBe("stopped");
    expect(t.testFile()).toBe(WRONG_TEST);
    expect(t.run()).toMatchObject({ state: "awaiting_human", judgement: { taskId: "1.1" } });
    expect(t.run().testChanges ?? []).toEqual([]);
  });

  // scenario: a-test-fault-names-what-the-factory-can-check/wrong-assertion-with-no-basis, a-test-fault-quotes-what-it-rests-on/quote-not-found
  it.each([
    ["no scenario", { for: "made-up" }],
    ["words the plan does not hold", { spec: "it gives an underscore" }],
    ["a line the test does not hold", { line: "assert.ok(neverWritten)" }],
    ["a file that is not the task's test", { file: "slug.js" }],
  ])("stops for a person when the judge names %s", async (_name, over) => {
    const t = await routed({ reply: (s) => blame(s, over) });
    expect(t.outcome.status).toBe("stopped");
    expect(t.a.counts.verify).toBe(1);
  });

  // scenario: a-judged-tester-sees-no-implementation/what-the-tester-is-given
  it("stops for a person when the tester cannot be kept from the implementation", async () => {
    const t = await routed({ boundary: false });
    expect(t.outcome.status).toBe("stopped");
    expect(t.a.counts.verify).toBe(1);
  });
});

describe("what counts as a changed test", () => {
  it("sees a re-indented, moved or inserted line, not only a removed one", () => {
    const before = "if (a) {\n}\ncheck(x);\n";
    expect(changedLines(before, "if (a) {\n  check(x);\n}\n").removed).toEqual(["check(x);"]);
    expect(changedLines("one\ntwo\n", "return;\none\ntwo\n")).toEqual({ removed: [], added: ["return;"] });
  });

  it("accepts only a whole line of the test as the quoted assertion", () => {
    const files = new Map([["t.test.js", '  assert.equal(a, "x");\n']]);
    const spec = new Map([["s", "it returns y"]]);
    const fault = (line: string) => [{ file: "t.test.js", kind: "wrong" as const, for: "s", spec: "returns y", line }];
    expect(grounded(fault('assert.equal(a, "x");'), files, spec)).toBe(true);
    expect(grounded(fault("assert.equal"), files, spec)).toBe(false);
  });

  it("blind-checks a change that only adds lines", async () => {
    const t = await setup({ maxRetriesPerTask: 4 });
    const disabled = WRONG_TEST.replace('test("slugify", () => {', 'test("slugify", () => {\n  return;');
    const a = agents({ verify: (n, ws) => write(ws, "test/slug.test.js", n === 1 ? WRONG_TEST : disabled), code: (_n, ws) => write(ws, "slug.js", GOOD_IMPL), review: () => APPROVE, judge: () => blame(t) });
    a.reviewer.adapter.canDenyRead = async () => true;
    await t.go(a);
    // The added line leaves the test passing on nothing, so it never reaches the blind check or it is refused there.
    expect(readFileSync(join(t.ws.path, "test/slug.test.js"), "utf8")).toBe(WRONG_TEST);
  });
});

describe("limits of a correction", () => {
  it("still lets a person answer when the correction never passes before the retries run out", async () => {
    const t = await setup({ maxRetriesPerTask: 2 });
    // The tester never changes anything when asked.
    const a = agents({ verify: (n, ws) => { if (n === 1) write(ws, "test/slug.test.js", WRONG_TEST); }, code: (_n, ws) => write(ws, "slug.js", GOOD_IMPL), review: () => APPROVE, judge: () => blame(t) });
    a.reviewer.adapter.canDenyRead = async () => true;
    expect((await t.go(a)).status).toBe("stopped");
    expect(t.run()).toMatchObject({ state: "awaiting_human", judgement: { taskId: "1.1", fault: "test" } });
  });

  it("keeps the list of changed tests small enough for a pull request", () => {
    const lines = Array.from({ length: 40 }, (_v, i) => `assert(${"x".repeat(200)}${i});`);
    const changes = Array.from({ length: 30 }, (_v, i) => ({ taskId: "1", file: `test/t${i}.test.js`, by: "judge" as const, removed: lines, added: lines }));
    const text = changedTests(changes).join("\n");
    expect(text.length).toBeLessThan(25_000);
    expect(text).toContain("more changed file(s) are not shown");
  });
});

describe("what a later review found", () => {
  it("drops the whole list of blamed tests when one entry cannot be read", () => {
    const reply = JSON.stringify({ fault: "test", tests: [{ file: "a.test.js", kind: "broken" }, { kind: "broken" }] });
    expect(parseJudgement(reply).faults).toEqual([]);
  });

  it("leaves changed test lines out of an export", async () => {
    const t = await routed();
    const out = join(mkdtempSync(join(tmpdir(), "export-")), "bundle");
    exportRun(t.store, t.runId, out);
    expect(t.run().testChanges?.length).toBe(1);
    expect(readFileSync(join(out, "run.json"), "utf8")).not.toContain("testChanges");
  });

  it("runs the coder in the same attempt when the tests a review asked for fail", async () => {
    const t = await setup({ maxRetriesPerTask: 3 });
    const stricter = `${GOOD_TEST}test("new", () => assert.strictEqual(require("../slug.js").slugify("A"), "z"));\n`;
    const reply = JSON.stringify({ approve: false, comments: "", concerns: [], tests: [{ for: SCENARIO, assert: "x" }] });
    const a = agents({ verify: (n, ws) => write(ws, "test/slug.test.js", n === 1 ? GOOD_TEST : stricter), code: (_n, ws) => write(ws, "slug.js", GOOD_IMPL), review: (n) => (n === 1 ? reply : APPROVE) });
    a.reviewer.adapter.canDenyRead = async () => true;
    await t.go(a);
    const coded = t.events().filter((e) => e.type === "step" && e.role === "coder").map((e) => e.attempt);
    expect(coded.slice(0, 2)).toEqual([1, 2]);
    expect(a.prompts.code![1]).toMatch(/fail/i);
  });
});

describe("what counts as a revision", () => {
  const held = (bytes: number[], mode = 0o644) => ({ bytes: Buffer.from(bytes), mode });
  it("counts a deleted empty file, bytes that read the same, and the executable bit", () => {
    expect(revisionOf(held([]), null)?.added).toContain("(the file was deleted)");
    expect(revisionOf(held([0xff]), held([0xfe]))).toBeDefined();
    expect(revisionOf(held([97]), held([97], 0o755))).toBeDefined();
    expect(revisionOf(held([97]), held([97]))).toBeUndefined();
  });
});

const SECOND = "an empty string gives an empty slug";
const asksForATest = JSON.stringify({ approve: false, comments: "also rename it", concerns: [], tests: [{ for: SCENARIO, assert: SECOND }] });

/** A task whose reviewer asks for a test, gets it, and asks again. */
async function askedTwice() {
  const t = await setup({ maxRetriesPerTask: 4 });
  const stricter = `${GOOD_TEST}test("empty", () => assert.strictEqual(require("../slug.js").slugify(""), ""));\n`;
  const a = agents({ verify: (n, ws) => write(ws, "test/slug.test.js", n === 1 ? GOOD_TEST : stricter), code: (_n, ws) => write(ws, "slug.js", GOOD_IMPL), review: (n) => (n <= 2 ? asksForATest : APPROVE) });
  a.reviewer.adapter.canDenyRead = async () => true;
  const outcome = await t.go(a);
  return { ...t, a, outcome };
}

describe("a second request for tests", () => {
  // scenario: tests-are-sent-back-once-per-task/second-request
  it("stops for a person with the work kept and the answers offered", async () => {
    const t = await askedTwice();
    expect(t.outcome.status).toBe("stopped");
    expect(readFileSync(join(t.ws.path, "slug.js"), "utf8")).toBe(GOOD_IMPL);
    expect(t.run()).toMatchObject({ state: "awaiting_human", judgement: { taskId: "1.1" } });
    expect(t.run().reason).toContain("asked for tests again");
    expect(t.run().reason).toContain("--fault code|test|both");
  });

  it("keeps the requests through a later stop, until a correction is accepted", async () => {
    const t = await askedTwice();
    const answer = () => {
      t.store.save({ ...t.run(), judgement: { ...t.run().judgement!, answer: "test" }, tasks: t.run().tasks.map((task) => (task.id === "1.1" ? { ...task, status: "pending" as const, attempts: 0 } : task)) });
      t.store.resolveHuman(t.runId);
    };
    answer();
    const idle = agents({ verify: () => undefined, review: () => APPROVE }); // the tester writes nothing
    idle.reviewer.adapter.canDenyRead = async () => true;
    expect((await t.go(idle)).status).toBe("stopped");
    answer();
    const again = agents({ verify: (_n, ws) => write(ws, "test/slug.test.js", `${GOOD_TEST}// added\n`), review: () => APPROVE });
    again.reviewer.adapter.canDenyRead = async () => true;
    expect((await t.go(again)).status).toBe("done");
    expect(again.prompts.verify![0]).toContain(SECOND);
  });

  it("gives the tester the requests when a person answers that the tests are at fault", async () => {
    const t = await askedTwice();
    t.store.save({ ...t.run(), judgement: { ...t.run().judgement!, answer: "test" }, tasks: t.run().tasks.map((task) => (task.id === "1.1" ? { ...task, status: "pending" as const, attempts: 0 } : task)) });
    t.store.resolveHuman(t.runId);
    const again = agents({ verify: (_n, ws) => write(ws, "test/slug.test.js", `${GOOD_TEST}// added\n`), review: () => APPROVE });
    again.reviewer.adapter.canDenyRead = async () => true;
    expect((await t.go(again)).status).toBe("done");
    expect(again.prompts.verify![0]).toContain(SECOND);
    expect(again.counts.code).toBe(0);
  });
});
