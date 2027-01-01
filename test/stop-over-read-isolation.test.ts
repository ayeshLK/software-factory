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

import { describe, expect, it } from "vitest";
import type { StepRequest } from "../src/harness/types.js";
import { agents, APPROVE, GOOD_IMPL, GOOD_TEST, SCEN, setup, write, type Scripts } from "./support/pipeline.js";

const SCENARIO = SCEN.split(", ")[0]!;
const REQUEST = "an empty string gives an empty slug";
const asksForATest = JSON.stringify({ approve: false, comments: "also rename it", concerns: [], tests: [{ for: SCENARIO, assert: REQUEST }] });

const NOTE = "PERSON-NOTE-ONE";
const NEW_NOTE = "PERSON-NOTE-TWO";
const JUDGE_NOTE = "NOTE-FROM-THE-JUDGE";
/** Printed only by running the code below, so that it can come from the failing output alone. */
const FAILURE = "FAILING-OUTPUT-MARK";
const THROWING_IMPL = `exports.slugify = () => { throw new Error(["FAILING", "OUTPUT", "MARK"].join("-")); };\n`;

type Stopped = Awaited<ReturnType<typeof setup>>;

/** A task whose reviewer asks for a test, gets it, and asks again: a stop that holds requests. */
async function stoppedWithRequests() {
  const t = await setup({ maxRetriesPerTask: 4 });
  const stricter = `${GOOD_TEST}test("empty", () => assert.strictEqual(require("../slug.js").slugify(""), ""));\n`;
  const a = agents({ verify: (n, ws) => write(ws, "test/slug.test.js", n === 1 ? GOOD_TEST : stricter), code: (_n, ws) => write(ws, "slug.js", GOOD_IMPL), review: (n) => (n <= 2 ? asksForATest : APPROVE) });
  a.reviewer.adapter.canDenyRead = async () => true;
  expect((await t.go(a)).status).toBe("stopped");
  expect(t.run()).toMatchObject({ state: "awaiting_human", judgement: { taskId: "1.1" } });
  return t;
}

/** A task whose checks fail and whose judge cannot tell who is at fault: a stop that holds the failing output. */
async function stoppedByTheJudge() {
  const t = await setup({ maxRetriesPerTask: 4 });
  const a = agents({
    verify: (_n, ws) => write(ws, "test/slug.test.js", GOOD_TEST),
    code: (_n, ws) => write(ws, "slug.js", THROWING_IMPL),
    review: () => APPROVE,
    judge: () => JSON.stringify({ fault: "unsure", note: JUDGE_NOTE, why: "w" }),
  });
  a.reviewer.adapter.canDenyRead = async () => true;
  expect((await t.go(a)).status).toBe("stopped");
  expect(t.run()).toMatchObject({ state: "awaiting_human", judgement: { taskId: "1.1" } });
  return t;
}

/** Answers the stop in the store, then runs the build loop again with or without a harness that can deny reads. */
async function answer(t: Stopped, fault: "code" | "test" | "both", options: { note?: string; canDenyRead: boolean }) {
  t.store.save({
    ...t.run(),
    judgement: { ...t.run().judgement!, answer: fault, note: options.note },
    tasks: t.run().tasks.map((task) => (task.id === "1.1" ? { ...task, status: "pending" as const, attempts: 0 } : task)),
  });
  t.store.resolveHuman(t.runId);
  const testers: StepRequest[] = [];
  const scripts: Scripts = {
    verify: (_n, ws, req) => {
      testers.push(req);
      write(ws, "test/slug.test.js", `${GOOD_TEST}// added\n`);
    },
    code: (_n, ws) => write(ws, "slug.js", GOOD_IMPL),
    review: () => APPROVE,
  };
  const a = agents(scripts);
  a.reviewer.adapter.canDenyRead = async () => options.canDenyRead;
  const outcome = await t.go(a);
  return { a, outcome, testers };
}

/** The answer stops again over read isolation: the tester is not run, and the run waits for a person. */
async function stopsAgain(t: Stopped, fault: "test" | "both", note?: string) {
  const r = await answer(t, fault, { note, canDenyRead: false });
  expect(r.outcome.status).toBe("stopped");
  expect(r.a.counts.verify).toBe(0);
  expect(t.run()).toMatchObject({ state: "awaiting_human", judgement: { taskId: "1.1" } });
  return r;
}

/** The first tester step, which has to be in a private copy. */
function privateTester(t: Stopped, testers: StepRequest[]): StepRequest {
  const tester = testers[0];
  expect(tester).toBeDefined();
  expect(tester!.cwd).not.toBe(t.ws.path);
  expect(tester!.denyRead).toContain(t.ws.path);
  return tester!;
}

describe("a stop over read isolation keeps requests and notes apart", () => {
  // scenario: a-stop-over-read-isolation-keeps-requests-and-notes-apart/stopped-again
  it("shows the reviewer's requests in the new stop message, and not the person's note", async () => {
    const t = await stoppedWithRequests();
    await stopsAgain(t, "test", NOTE);
    expect(t.run().reason).toContain(REQUEST);
    expect(t.run().reason).not.toContain(NOTE);
  });

  // scenario: a-stop-over-read-isolation-keeps-requests-and-notes-apart/answered-when-reads-can-be-denied
  it("gives the tester the requests and the earlier note once reads can be denied", async () => {
    const t = await stoppedWithRequests();
    await stopsAgain(t, "test", NOTE);
    const r = await answer(t, "test", { canDenyRead: true });
    const tester = privateTester(t, r.testers);
    expect(tester.prompt).toContain(REQUEST);
    expect(tester.prompt).toContain(NOTE);
    expect(r.outcome.status).toBe("done");
  });

  // scenario: a-stop-over-read-isolation-keeps-requests-and-notes-apart/several-stops-in-a-row
  it("keeps the requests and the note over several stops", async () => {
    const t = await stoppedWithRequests();
    await stopsAgain(t, "test", NOTE);
    await stopsAgain(t, "test");
    expect(t.run().reason).toContain(REQUEST);
    expect(t.run().reason).not.toContain(NOTE);
    const r = await answer(t, "both", { canDenyRead: true });
    const tester = privateTester(t, r.testers);
    expect(tester.prompt).toContain(REQUEST);
    expect(tester.prompt).toContain(NOTE);
  });

  // scenario: a-stop-over-read-isolation-keeps-requests-and-notes-apart/new-note
  it("replaces the kept note with a new one", async () => {
    const t = await stoppedWithRequests();
    await stopsAgain(t, "test", NOTE);
    const r = await answer(t, "test", { note: NEW_NOTE, canDenyRead: true });
    const tester = privateTester(t, r.testers);
    expect(tester.prompt).toContain(REQUEST);
    expect(tester.prompt).toContain(NEW_NOTE);
    expect(tester.prompt).not.toContain(NOTE);
  });
});

describe("a kept note reaches only the roles it was given to", () => {
  // scenario: a-kept-note-reaches-only-the-roles-it-was-given-to/note-given-for-the-tests
  it("gives a later coder the failing output and the judge's note, not a note about the tests", async () => {
    const t = await stoppedByTheJudge();
    await stopsAgain(t, "test", NOTE);
    expect(t.run().reason).not.toContain(NOTE);
    const r = await answer(t, "code", { canDenyRead: false });
    const coder = r.a.prompts.code![0];
    expect(coder).toContain(FAILURE);
    expect(coder).toContain(JUDGE_NOTE);
    expect(coder).not.toContain(NOTE);
  });

  // scenario: a-kept-note-reaches-only-the-roles-it-was-given-to/note-given-for-both
  it("gives a later coder the failing output and a note given for both", async () => {
    const t = await stoppedByTheJudge();
    await stopsAgain(t, "both", NOTE);
    expect(t.run().reason).not.toContain(NOTE);
    const r = await answer(t, "code", { canDenyRead: false });
    const coder = r.a.prompts.code![0];
    expect(coder).toContain(FAILURE);
    expect(coder).toContain(NOTE);
  });

  // scenario: a-kept-note-reaches-only-the-roles-it-was-given-to/tests-first-and-then-both
  it("gives a note about the tests to the tester, and not to the coder, when both are named later", async () => {
    const t = await stoppedByTheJudge();
    await stopsAgain(t, "test", NOTE);
    const r = await answer(t, "both", { canDenyRead: true });
    expect(privateTester(t, r.testers).prompt).toContain(NOTE);
    // The answer names the coder without a new note, so it is given the failing output and the judge's note.
    expect(r.a.prompts.code![0]).toContain(FAILURE);
    expect(r.a.prompts.code![0]).toContain(JUDGE_NOTE);
    for (const prompt of r.a.prompts.code!) expect(prompt).not.toContain(NOTE);
  });
});
