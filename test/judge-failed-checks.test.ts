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

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { main } from "../src/cli.js";
import type { StepRequest } from "../src/harness/types.js";
import { parseJudgement } from "../src/pipeline/verdict.js";
import { coreLayer } from "../src/prompts/core.js";
import { RunStore } from "../src/run/store.js";
import { factoryDir } from "../src/workspace/git.js";
import { world } from "./support/e2e.js";
import { sh } from "./support/git.js";
import { agents, APPROVE, BAD_IMPL, GOOD_IMPL, GOOD_TEST, setup, write, type Scripts } from "./support/pipeline.js";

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
