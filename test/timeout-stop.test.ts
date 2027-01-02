// Copyright 2027 Ayesh Almeida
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

// A verification that failed only because commands ran out of time stops for a person: no judge and no further agent
// step. The build loop is run with verification commands that sleep past a short limit. The counts of the stand-in
// judge, coder and tester steps show which steps ran. A command that sleeps is quick before the coder has written
// code (it exits 1, so the tester's tests are red) and slow afterwards.

import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { describe, expect, it } from "vitest";
import { main } from "../src/cli.js";
import type { StepRequest, StepResult } from "../src/harness/types.js";
import { coreLayer, type PromptKey } from "../src/prompts/core.js";
import { startFollowUp } from "../src/run/follow-up.js";
import { RunStore } from "../src/run/store.js";
import { EventLog } from "../src/trace/log.js";
import { runFiles } from "../src/trace/paths.js";
import { factoryDir } from "../src/workspace/git.js";
import type { PullRequestClient, PullRequestComment } from "../src/workspace/ship.js";
import { CONFIG, world, type World } from "./support/e2e.js";
import { sh } from "./support/git.js";
import { agents, APPROVE, BAD_IMPL, GOOD_IMPL, GOOD_TEST, SCEN, setup, write, type Scripts } from "./support/pipeline.js";

const LIMIT = 3000;
const SLEEP = 6;
const TIMEOUT = 90_000;

const outside = () => realpathSync(mkdtempSync(join(tmpdir(), "sf-stop-")));

/** Quick and failing before there is code; sleeps past the limit once there is. */
const SLOW_AFTER_CODE = `if [ -f slug.js ]; then echo SLOW-OUTPUT-41; sleep ${SLEEP}; else exit 1; fi`;

type Command = { name: string; command: string };

/** One task run through the build loop, with these verification commands. */
async function build(commands: Command[], scripts: Scripts = {}, budgets: Record<string, number> = {}) {
  const t = await setup({ maxRetriesPerTask: 3, maxCommandMs: LIMIT, ...budgets }, undefined, commands);
  const a = agents({
    verify: (_n, ws) => write(ws, "test/slug.test.js", GOOD_TEST),
    code: (_n, ws) => write(ws, "slug.js", GOOD_IMPL),
    review: () => APPROVE,
    ...scripts,
  });
  const outcome = await t.go(a);
  const read = (rel: string) => readFileSync(join(t.ws.path, rel), "utf8");
  return { ...t, a, outcome, read };
}
type Built = Awaited<ReturnType<typeof build>>;

/** The run waits for a person because of the timeout. */
function expectTimeoutStop(t: Built, name = "test", limit = LIMIT) {
  expect(t.outcome.status).toBe("stopped");
  expect(t.run()).toMatchObject({ state: "awaiting_human", judgement: { taskId: "1.1" } });
  expect(t.run().reason).toMatch(new RegExp(`\\b${name}\\b.*timed out`));
  expect(t.run().reason).toContain(`${limit} ms`);
  expect(t.run().reason).toContain("budgets.maxCommandMs");
}

describe.concurrent("a verification that only timed out stops for a person", () => {
  // scenario: a-verification-that-only-timed-out-stops-for-a-person/stop-without-a-judge
  it("asks no judge, runs no further step and keeps the coder's work", async () => {
    const t = await build([{ name: "test", command: SLOW_AFTER_CODE }]);
    expect(t.a.judge.count).toBe(0);
    expect(t.a.counts).toEqual({ verify: 1, code: 1, review: 0 });
    expectTimeoutStop(t);
    expect(t.gates("judge")).toEqual([]);
    expect(t.read("slug.js")).toBe(GOOD_IMPL);
    expect(t.read("test/slug.test.js")).toBe(GOOD_TEST);
    expect(await sh(t.ws.path, ["status", "--porcelain", "--untracked-files=all"])).toContain("slug.js");
  }, TIMEOUT);

  // scenario: a-verification-that-only-timed-out-stops-for-a-person/reason-of-the-stop
  it("names the command, the limit, the setting and the evidence file in the reason", async () => {
    const t = await build([{ name: "test", command: SLOW_AFTER_CODE }], {}, { maxCommandMs: 1000 });
    expectTimeoutStop(t, "test", 1000);
    const evidence = /evidence\/[\w.-]+\.txt/.exec(t.run().reason ?? "")?.[0];
    expect(evidence, t.run().reason).toBeDefined();
    const file = join(runFiles(t.store, t.runId).evidence, basename(evidence!));
    expect(readFileSync(file, "utf8")).toContain("SLOW-OUTPUT-41");
  }, TIMEOUT);

  // scenario: a-verification-that-only-timed-out-stops-for-a-person/several-commands-timed-out
  it("names both commands that ran out of time when the others passed", async () => {
    const t = await build([
      { name: "test", command: SLOW_AFTER_CODE },
      { name: "lint", command: `if [ -f slug.js ]; then sleep ${SLEEP}; fi` },
      { name: "build", command: "true" },
    ]);
    expect(t.a.judge.count).toBe(0);
    expect(t.a.counts).toEqual({ verify: 1, code: 1, review: 0 });
    expectTimeoutStop(t, "test");
    expectTimeoutStop(t, "lint");
    expect(t.run().reason).not.toMatch(/\bbuild\b[^;,.]*timed out/);
  }, TIMEOUT);

  // scenario: a-verification-that-only-timed-out-stops-for-a-person/several-commands-timed-out
  it("names every command that ran out of time, however long the list is, with the limit, setting and evidence", async () => {
    const limit = 1000;
    const numbers = Array.from({ length: 10 }, (_, i) => String(i + 1).padStart(2, "0"));
    const names = numbers.map((n) => `integration-suite-for-the-whole-of-the-slug-library-part-${n}`);
    // The names alone are longer than the 500 characters to which other stop explanations may be shortened.
    expect(names.join("").length).toBeGreaterThan(500);
    const commands = names.map((name, i) => ({
      name,
      command: `if [ -f slug.js ]; then echo SLOW-PART-${numbers[i]}; sleep ${SLEEP}; ${i === 0 ? "else exit 1; " : ""}fi`,
    }));
    const t = await build(commands, {}, { maxCommandMs: limit });
    expect(t.a.judge.count).toBe(0);
    expect(t.a.counts).toEqual({ verify: 1, code: 1, review: 0 });
    expect(t.run()).toMatchObject({ state: "awaiting_human", judgement: { taskId: "1.1" } });
    const reason = t.run().reason ?? "";
    for (const name of names) expect(reason).toContain(name);
    expect(reason).toContain("timed out");
    expect(reason).toContain(`${limit} ms`);
    expect(reason).toContain("budgets.maxCommandMs");
    // The evidence reference is whole, and the files the reason names hold the output of every command.
    const evidence = reason.match(/evidence\/[\w.-]+\.txt/g) ?? [];
    expect(evidence.length, reason).toBeGreaterThan(0);
    const output = evidence.map((e) => readFileSync(join(runFiles(t.store, t.runId).evidence, basename(e)), "utf8")).join("\n");
    for (const n of numbers) expect(output).toContain(`SLOW-PART-${n}`);
  }, TIMEOUT);

  // scenario: a-verification-that-only-timed-out-stops-for-a-person/timeout-together-with-a-real-failure
  it("asks the judge with the output of both when another command exited with an error, and follows its answer", async () => {
    const fixed = join(outside(), "fixed");
    const t = await build(
      [
        { name: "test", command: `if [ ! -f slug.js ]; then exit 1; elif [ ! -f ${fixed} ]; then echo SLOW-OUTPUT-41; sleep ${SLEEP}; fi` },
        { name: "lint", command: `if [ -f slug.js ] && [ ! -f ${fixed} ]; then echo LINT-OUTPUT-22; exit 1; fi` },
      ],
      {
        code: (n, ws) => {
          write(ws, "slug.js", GOOD_IMPL);
          if (n === 2) writeFileSync(fixed, "");
        },
      },
    );
    expect(t.a.judge.count).toBe(1);
    expect(t.a.judge.prompts[0]).toContain("SLOW-OUTPUT-41");
    expect(t.a.judge.prompts[0]).toContain("LINT-OUTPUT-22");
    expect(t.a.counts).toEqual({ verify: 1, code: 2, review: 1 });
    expect(t.outcome).toMatchObject({ status: "done", attempts: 2 });
  }, TIMEOUT);

  // scenario: a-verification-that-only-timed-out-stops-for-a-person/last-allowed-attempt
  it("stops for the timeout, not for the retry limit, when no retries are left", async () => {
    const t = await build([{ name: "test", command: SLOW_AFTER_CODE }], {}, { maxRetriesPerTask: 0 });
    expect(t.a.judge.count).toBe(0);
    expect(t.a.counts).toEqual({ verify: 1, code: 1, review: 0 });
    expectTimeoutStop(t);
    expect(t.run().reason).not.toMatch(/retry limit/i);
  }, TIMEOUT);

  // scenario: a-verification-that-only-timed-out-stops-for-a-person/missing-claim-as-well
  it("stops for the timeout without a judge when the task's tests also have a claim problem", async () => {
    // The command leaves a test that claims an unknown scenario; the id is split so that this file does not claim it.
    const claim = `// ${"scen"}ario: no-such-requirement/no-such-scenario`;
    const leaveClaim = (then: string) => `if [ -f slug.js ]; then echo '${claim}' > test/extra.test.js; ${then}; else exit 1; fi`;
    // Control: with a command that passes, the claim alone fails the traceability gate, so it is a claim problem.
    const control = await build([{ name: "test", command: leaveClaim("true") }], {}, { maxRetriesPerTask: 0 });
    expect(control.gates("verification")).toEqual([true]);
    expect(control.gates("traceability")).toEqual([false]);

    const t = await build([{ name: "test", command: leaveClaim(`sleep ${SLEEP}`) }]);
    // The same problem is there, and reported, beside the timeout.
    expect(t.gates("traceability")).toEqual([false]);
    expect(t.gates("verification")).toEqual([false]);
    expect(t.read("test/extra.test.js")).toContain("no-such-requirement/no-such-scenario");
    expect(t.a.judge.count).toBe(0);
    expect(t.a.counts).toEqual({ verify: 1, code: 1, review: 0 });
    expectTimeoutStop(t);
  }, TIMEOUT);

  // scenario: a-verification-that-only-timed-out-stops-for-a-person/protected-test-changed-by-the-stopped-command
  it("puts back a protected test that the stopped command changed", async () => {
    const t = await build([
      { name: "test", command: `if [ -f slug.js ]; then echo '// rewritten' > test/slug.test.js; sleep ${SLEEP}; else exit 1; fi` },
    ]);
    expect(t.a.judge.count).toBe(0);
    expect(t.a.counts).toEqual({ verify: 1, code: 1, review: 0 });
    expectTimeoutStop(t);
    expect(t.read("test/slug.test.js")).toBe(GOOD_TEST);
    expect(t.read("slug.js")).toBe(GOOD_IMPL);
  }, TIMEOUT);
});

const WRONG_LINE = `assert.strictEqual(slugify("Hello, World!"), "hello_world");`;
const WRONG_TEST = GOOD_TEST.replace(`assert.strictEqual(slugify("Hello, World!"), "hello-world");`, WRONG_LINE);
const SCENARIO = SCEN.split(", ")[0]!;

/**
 * A task whose tester first asserts something the plan contradicts and puts it right when asked. The judge answers
 * `fault`. A second command sleeps past the limit once `slow` has been called by a script.
 */
async function wrongTest(fault: "test" | "both" | "unsure", script: (slow: () => void) => Scripts = () => ({}), revised = GOOD_TEST) {
  const flag = join(outside(), "slow");
  const slow = () => writeFileSync(flag, "");
  const commands = [
    { name: "test", command: "node --test" },
    { name: "check", command: `if [ -f ${flag} ]; then echo SLOW-OUTPUT-41; sleep ${SLEEP}; fi` },
  ];
  const t = await setup({ maxRetriesPerTask: 4, maxCommandMs: LIMIT }, undefined, commands);
  const scenario = t.plan.requirements.flatMap((r) => r.scenarios).find((s) => s.id === SCENARIO)!;
  const reply = JSON.stringify({ fault, note: "NOTE-FOR-FIXING", why: "w", tests: [{ file: "test/slug.test.js", kind: "wrong", for: SCENARIO, spec: scenario.then, line: WRONG_LINE }] });
  const a = agents({
    verify: (n, ws) => write(ws, "test/slug.test.js", n === 1 ? WRONG_TEST : revised),
    code: (_n, ws) => write(ws, "slug.js", GOOD_IMPL),
    review: () => APPROVE,
    judge: () => reply,
    ...script(slow),
  });
  const steps: StepRequest[] = [];
  /** The order of the steps that write: the first tests, the code and the revised tests. */
  const order: string[] = [];
  const code = a.coder.adapter.run.bind(a.coder.adapter);
  a.coder.adapter.run = async (req) => {
    order.push("code");
    return code(req);
  };
  const step = a.reviewer.adapter.run.bind(a.reviewer.adapter);
  a.reviewer.adapter.canDenyRead = async () => true;
  a.reviewer.adapter.run = async (req) => {
    steps.push(req);
    if (req.prompt.includes("says these tests are at fault")) order.push("revise");
    else if (req.prompt.startsWith("PHASE: VERIFY")) order.push("verify");
    if (!req.prompt.startsWith("PHASE: COMPARE")) return step(req);
    const versions = req.prompt.slice(req.prompt.indexOf("VERSION A:"));
    const newIsA = versions.indexOf(`"hello-world"`) < versions.indexOf(`"hello_world"`);
    return { ...(await step({ ...req, prompt: "PHASE: REVIEW" })), output: JSON.stringify({ better: newIsA ? "A" : "B" }) };
  };
  const outcome = await t.go(a);
  const read = (rel: string) => readFileSync(join(t.ws.path, rel), "utf8");
  const privateTester = () => steps.find((q) => q.prompt.includes("says these tests are at fault"));
  return { ...t, a, outcome, read, steps, order, privateTester };
}

describe.concurrent("corrected tests and the timeout", () => {
  // scenario: a-verification-that-only-timed-out-stops-for-a-person/corrected-tests-time-out-before-the-coder
  it("runs no coder step when the checks of the corrected tests only time out", async () => {
    const t = await wrongTest("test", (slow) => ({
      verify: (n, ws) => {
        write(ws, "test/slug.test.js", n === 1 ? WRONG_TEST : GOOD_TEST);
        if (n === 2) slow();
      },
    }));
    expect(t.a.counts.code).toBe(1);
    expect(t.a.counts.verify).toBe(2);
    expect(t.a.judge.count).toBe(1);
    expectTimeoutStop(t, "check");
    expect(t.read("test/slug.test.js")).toBe(GOOD_TEST);
    expect(t.read("slug.js")).toBe(GOOD_IMPL);
  }, TIMEOUT);
});

describe.concurrent("a failed check is judged, unless it only timed out", () => {
  // scenario: a-failed-check-is-judged-before-it-is-sent-on/the-code-is-at-fault
  it("sends a code fault to the coder with output and note, and does not judge the timeout that follows", async () => {
    const slow = join(outside(), "slow");
    const t = await build(
      [{ name: "test", command: `if [ -f ${slow} ]; then sleep ${SLEEP}; else echo FAILING-OUTPUT-77; exit 1; fi` }],
      {
        code: (n, ws) => {
          write(ws, "slug.js", GOOD_IMPL);
          if (n === 2) writeFileSync(slow, "");
        },
        judge: () => JSON.stringify({ fault: "code", note: "NOTE-FOR-FIXING", why: "w" }),
      },
    );
    expect(t.a.judge.count).toBe(1);
    expect(t.a.counts).toEqual({ verify: 1, code: 2, review: 0 });
    expect(t.a.prompts.code![1]).toContain("FAILING-OUTPUT-77");
    expect(t.a.prompts.code![1]).toContain("NOTE-FOR-FIXING");
    expectTimeoutStop(t);
  }, TIMEOUT);

  // scenario: a-failed-check-is-judged-before-it-is-sent-on/every-failure
  it("judges every ordinary failure, the first and later ones, but not one that only timed out", async () => {
    const slow = join(outside(), "slow");
    const t = await build(
      [{ name: "test", command: `if [ -f ${slow} ]; then sleep ${SLEEP}; else exit 1; fi` }],
      {
        code: (n, ws) => {
          write(ws, "slug.js", GOOD_IMPL);
          if (n === 3) writeFileSync(slow, "");
        },
      },
    );
    expect(t.a.judge.count).toBe(2);
    expect(t.a.counts).toEqual({ verify: 1, code: 3, review: 0 });
    expectTimeoutStop(t);
  }, TIMEOUT);

  // scenario: a-failed-check-is-judged-before-it-is-sent-on/a-test-is-at-fault
  it("asks the tester in a private copy for a test fault, with no further coder step once the checks pass", async () => {
    const t = await wrongTest("test");
    expect(t.a.judge.count).toBe(1);
    expect(t.a.counts.code).toBe(1);
    expect(t.a.counts.verify).toBe(2);
    expect(t.privateTester()!.cwd).not.toBe(t.ws.path);
    expect(t.privateTester()!.denyRead).toContain(t.ws.path);
    expect(t.outcome.status).toBe("done");
  }, TIMEOUT);

  // scenario: a-failed-check-is-judged-before-it-is-sent-on/both-are-at-fault
  it("has the tester revise first and then gives the coder the note and output, and does not judge a later timeout", async () => {
    // Only the revised tests print this line, and its bracketed part is computed by the code, so that the coder's
    // input can hold it only as output of the checks of the revised tests.
    const revised = `${GOOD_TEST}test("marker", () => console.log("REVISED-SAW[" + require("../slug.js").slugify("Revised Run") + "]"));\n`;
    const t = await wrongTest(
      "both",
      (slow) => ({
        code: (n, ws) => {
          write(ws, "slug.js", n === 1 ? BAD_IMPL : GOOD_IMPL);
          if (n === 2) slow();
        },
      }),
      revised,
    );
    expect(t.a.judge.count).toBe(1);
    expect(t.a.counts.verify).toBe(2);
    expect(t.a.counts.code).toBe(2);
    expect(t.order).toEqual(["verify", "code", "revise", "code"]);
    expect(t.a.prompts.code![1]).toContain("NOTE-FOR-FIXING");
    expect(t.a.prompts.code![1]).toMatch(/fail/i);
    expect(t.a.prompts.code![1]).toContain("REVISED-SAW[revised run]");
    expect(t.read("test/slug.test.js")).toBe(revised);
    expectTimeoutStop(t, "check");
  }, TIMEOUT);

  // scenario: a-failed-check-is-judged-before-it-is-sent-on/cannot-tell
  it("stops with the judge's reason and no further step when it cannot tell about a timeout beside a real failure", async () => {
    const t = await wrongTest("unsure", (slow) => ({
      code: (_n, ws) => {
        write(ws, "slug.js", GOOD_IMPL);
        slow();
      },
      judge: () => JSON.stringify({ fault: "unsure", note: "", why: "WHY-IT-CANNOT-TELL" }),
    }));
    expect(t.a.judge.count).toBe(1);
    expect(t.a.counts).toEqual({ verify: 1, code: 1, review: 0 });
    expect(t.run()).toMatchObject({ state: "awaiting_human", judgement: { taskId: "1.1" } });
    expect(t.run().reason).toContain("WHY-IT-CANNOT-TELL");
    const evidence = runFiles(t.store, t.runId).evidence;
    expect(readdirSync(evidence).map((n) => readFileSync(join(evidence, n), "utf8")).join("\n")).toContain("SLOW-OUTPUT-41");
  }, TIMEOUT);
});

const limited = () => ({ ...CONFIG, budgets: { ...CONFIG.budgets, maxCommandMs: LIMIT } });

/** The world's environment, with a second verification command added to the planner's design. */
function envWithCheck(w: World, command: string) {
  const env = w.env();
  const { claude, codex } = env.adapters!;
  return w.env({
    adapters: {
      codex,
      claude: {
        ...claude,
        run: async (req: StepRequest) => {
          const result = await claude.run(req);
          if (req.role === "planner") {
            const design = join(req.cwd, "openspec", "changes", "add-slugify", "design.md");
            writeFileSync(design, readFileSync(design, "utf8").replace("- test: `node --test`", `- test: \`node --test\`\n- check: \`${command}\``));
          }
          return result;
        },
      },
    },
  });
}

/** What a person is told at a timeout stop about how to answer it. */
function expectAnswers(shown: string, id: string, faults: string) {
  expect(shown).toContain(`approve ${id}`);
  expect(shown).toMatch(/\bruns? (the )?(checks|verification|verification commands) again/i);
  expect(shown).toContain(`--fault ${faults}`);
  expect(shown).toMatch(/if the worktree is unchanged/);
  expect(shown).not.toMatch(/start(s|ing)? (the |this )?task(\s+\S+)? (again|over)/i);
}

describe.concurrent("the commands that answer a timeout stop", () => {
  // scenario: a-verification-that-only-timed-out-stops-for-a-person/commands-that-answer-the-stop
  it("says in the stop message and in status that approve runs the checks again, and shows --fault", async () => {
    const w = await world({ config: limited() });
    let judged = 0;
    w.script.judge = () => (judged++, JSON.stringify({ fault: "unsure", note: "", why: "stub" }));
    expect(await main(["run", "add a slugify helper"], envWithCheck(w, `if [ -f lib.js ]; then sleep ${SLEEP}; fi`)), w.stderr()).toBe(0);
    const stop = w.stdout() + w.stderr();
    const store = new RunStore(join(await factoryDir(w.repo), "runs"));
    const id = store.list().at(-1)!;

    expect(judged).toBe(0);
    expect(w.calls).toMatchObject({ verify: 1, code: 1, review: 0 });
    expect(store.load(id)).toMatchObject({ state: "awaiting_human" });

    w.clearOutput();
    expect(await main(["status", id], w.env()), w.stderr()).toBe(0);
    expectAnswers(stop, id, "code|test|both");
    expectAnswers(w.stdout(), id, "code|test|both");
  }, TIMEOUT);
});

const comment: PullRequestComment = { id: "IC_one", body: "Could you take care of this?", url: "https://example.test/pr/1#comment-IC_one", createdAt: "2026-01-01T00:00:00Z", author: { login: "someone", bot: false } };

/**
 * A finished run, then a follow-up round whose one comment asks for a change of this kind. The second verification
 * command is quick until the round's coder (kind "other") or tester (kind "test") has written its work.
 */
async function timedOutRound(kind: "other" | "test") {
  const flag = join(outside(), "slow");
  const w = await world({ config: limited() });
  await sh(w.repo, ["push", "-q", "origin", "main"]);
  expect(await main(["run", "add a slugify helper"], envWithCheck(w, `if [ -f ${flag} ]; then sleep ${SLEEP}; fi`)), w.stderr()).toBe(0);
  const store = new RunStore(join(await factoryDir(w.repo), "runs"));
  const id = store.list().at(-1)!;
  const run = store.load(id);
  expect(run).toMatchObject({ state: "done" });
  const worktree = run.workspace!.path;
  const head = () => sh(worktree, ["rev-parse", "HEAD"]);
  const pushed = () => sh(w.bare, ["rev-parse", `refs/heads/${run.workspace!.branch}`]);
  const before = { head: await head(), pushed: await pushed() };

  const phases: string[] = [];
  const done = (harness: "claude" | "codex", output: string): StepResult => ({ ok: true, output, exitCode: 0, timedOut: false, sessionRef: { harness, sessionId: `round${phases.length}` }, costUsd: 0.01, durationMs: 1, harnessVersion: "stub-1" });
  const base = w.env();
  const adapters = {
    claude: {
      ...base.adapters!.claude,
      canDenyRead: async () => true,
      run: async (req: StepRequest) => {
        if (req.system.includes(coreLayer("reviewer.triage" as PromptKey))) {
          phases.push("triage");
          return done("claude", JSON.stringify({ comments: [{ id: comment.id, decision: "fix", kind, request: "Also check that f1 returns a number.", explanation: "asked for" }] }));
        }
        if (req.prompt.startsWith("PHASE: JUDGE")) {
          phases.push("judge");
          return done("claude", JSON.stringify({ fault: "unsure", note: "", why: "stub" }));
        }
        if (req.privilege === "read-only") {
          phases.push("review");
          return done("claude", JSON.stringify({ approve: true, comments: "", concerns: [] }));
        }
        phases.push("verify");
        writeFileSync(join(req.cwd, "test/number.test.js"), `require("node:test")("number", () => require("node:assert").strictEqual(typeof require("../lib.js").f1(), "number"));\n`);
        writeFileSync(flag, "");
        return done("claude", "tests written");
      },
    },
    codex: {
      ...base.adapters!.codex,
      run: async (req: StepRequest) => {
        phases.push("code");
        const lib = join(req.cwd, "lib.js");
        writeFileSync(lib, `${readFileSync(lib, "utf8")}// TIDIED-BY-THE-ROUND\n`);
        writeFileSync(flag, "");
        return done("codex", "implemented");
      },
    },
  };
  const prClient: PullRequestClient = {
    ...base.prClient!,
    facts: async () => ({ state: "open", mergeable: "mergeable", threads: [], reviews: [], comments: [comment] }),
    reply: async () => undefined,
  };
  const env = () => w.env({ adapters, prClient });
  startFollowUp(store, id, { maxRounds: 3, log: new EventLog(runFiles(store, id).events, id, { factory: "0.0.0" }) });
  w.clearOutput();
  expect(await main(["resume", id], env()), w.stderr()).toBe(0);
  const stop = w.stdout() + w.stderr();
  w.clearOutput();
  expect(await main(["status", id], env()), w.stderr()).toBe(0);
  const status = w.stdout();

  const after = store.load(id);
  const unmoved = async () => ({ head: await head(), pushed: await pushed() });
  return { id, after, phases, stop, status, worktree, before, unmoved, existsIn: (rel: string) => existsSync(join(worktree, rel)) };
}

describe.concurrent("a follow-up round whose verification only timed out", () => {
  // scenario: a-verification-that-only-timed-out-stops-for-a-person/follow-up-round
  it("stops for a person without a judge and keeps the uncommitted work", async () => {
    const r = await timedOutRound("other");
    expect(r.phases).toEqual(["triage", "code"]);
    expect(r.after).toMatchObject({ state: "awaiting_human", judgement: {} });
    expect(r.after.reason).toMatch(/\bcheck\b.*timed out/);
    expect(r.after.reason).toContain(`${LIMIT} ms`);
    expect(r.after.reason).toContain("budgets.maxCommandMs");
    expect(readFileSync(join(r.worktree, "lib.js"), "utf8")).toContain("TIDIED-BY-THE-ROUND");
    expect(await sh(r.worktree, ["status", "--porcelain"])).toContain("lib.js");
    expect(await r.unmoved()).toEqual(r.before);
    expectAnswers(r.stop, r.id, "code|test|both");
  }, TIMEOUT);

  // scenario: a-verification-that-only-timed-out-stops-for-a-person/follow-up-round-with-no-coder
  it("runs no further tester step in a round of test requests alone, and does not offer code", async () => {
    const r = await timedOutRound("test");
    expect(r.phases).toEqual(["triage", "verify"]);
    expect(r.after).toMatchObject({ state: "awaiting_human", judgement: {} });
    expect(r.after.reason).toMatch(/\bcheck\b.*timed out/);
    expect(r.existsIn("test/number.test.js")).toBe(true);
    expect(await r.unmoved()).toEqual(r.before);
    for (const shown of [r.stop, r.status]) {
      expectAnswers(shown, r.id, "test|both");
      expect(shown).not.toMatch(/--fault[ =]code|code\|test/);
    }
  }, TIMEOUT);
});
