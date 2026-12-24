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
import { sh } from "./support/git.js";
import { agents, APPROVE, GOOD_IMPL, GOOD_TEST, SCEN, setup, write } from "./support/pipeline.js";

describe("acceptance tests claim every covered scenario", () => {
  // Task 1.1 of the fixture plan covers the requirement slugify-text, so these two scenarios.
  const FIRST = "slugify-text/punctuation-and-case";
  const SECOND = "slugify-text/surrounding-separators";
  const HEADING = "SCENARIOS THIS TASK MUST PROVE";
  const ONE_CLAIM = GOOD_TEST.replace(SCEN, FIRST);
  const NO_CLAIM = GOOD_TEST.replace("scen" + "ario: " + SCEN, "no claim");
  const code = (_n: number, ws: string) => write(ws, "slug.js", GOOD_IMPL);
  /** What a retry's input says that the first input did not: the feedback, not the plan text both of them carry. */
  const news = (first: string, retry: string) => {
    const old = new Set(first.split("\n"));
    return retry.split("\n").filter((line) => !old.has(line)).join("\n");
  };
  const commitOldTest = async (t: Awaited<ReturnType<typeof setup>>, claimed: string) => {
    write(t.ws.path, "test/old.test.js", "// scen" + `ario: ${claimed}\n`);
    await sh(t.ws.path, ["add", "-A"]);
    await sh(t.ws.path, ["commit", "-qm", "an older test"]);
  };

  // scenario: acceptance-tests-claim-every-covered-scenario/covered-scenario-missed
  it("returns tests that miss a covered scenario to the reviewer, naming it, before any coder step", async () => {
    const t = await setup();
    const coderCallsAtRetry: number[] = [];
    const a = agents({
      verify: (n, ws) => {
        if (n === 2) coderCallsAtRetry.push(a.counts.code);
        write(ws, "test/slugify.test.js", n === 1 ? ONE_CLAIM : GOOD_TEST);
      },
      code, review: () => APPROVE,
    });
    expect(await t.go(a)).toMatchObject({ status: "done", attempts: 2 });
    expect(coderCallsAtRetry).toEqual([0]);
    expect(t.gates("acceptance-tests-valid")).toEqual([false, true]);
    const feedback = news(a.prompts.verify![0]!, a.prompts.verify![1]!);
    expect(feedback).toContain(SECOND);
    expect(feedback).not.toContain(FIRST);
  });

  // scenario: acceptance-tests-claim-every-covered-scenario/covered-scenario-missed
  it("gives up within the retry limit, without ever running the coder", async () => {
    const t = await setup({ maxRetriesPerTask: 1 });
    const a = agents({ verify: (_n, ws) => write(ws, "test/slugify.test.js", ONE_CLAIM), code, review: () => APPROVE });
    expect(await t.go(a)).toMatchObject({ status: "escalated", attempts: 2 });
    expect(a.counts).toEqual({ verify: 2, code: 0, review: 0 });
    expect(t.run().reason).toContain("acceptance-tests-valid");
  });

  // scenario: acceptance-tests-claim-every-covered-scenario/every-covered-scenario-claimed
  it("accepts tests that claim every covered scenario across files, and runs the coder", async () => {
    const t = await setup();
    const a = agents({
      verify: (_n, ws) => {
        write(ws, "test/slugify.test.js", ONE_CLAIM);
        write(ws, "test/separators.test.js", GOOD_TEST.replace(SCEN, SECOND));
      },
      code, review: () => APPROVE,
    });
    expect(await t.go(a)).toMatchObject({ status: "done", attempts: 1 });
    expect(a.prompts.verify![0]).toContain(HEADING);
    expect(t.gates("acceptance-tests-valid")).toEqual([true]);
    expect(a.counts.code).toBe(1);
  });

  // scenario: acceptance-tests-claim-every-covered-scenario/covered-scenario-claimed-by-an-existing-test
  it("counts a claim in a test file the task did not change", async () => {
    const t = await setup();
    await commitOldTest(t, SECOND);
    const a = agents({ verify: (_n, ws) => write(ws, "test/slugify.test.js", ONE_CLAIM), code, review: () => APPROVE });
    expect(await t.go(a)).toMatchObject({ status: "done", attempts: 1 });
    expect(a.prompts.verify![0]).toContain(HEADING);
    expect(t.gates("acceptance-tests-valid")).toEqual([true]);
  });

  // scenario: acceptance-tests-claim-every-covered-scenario/covered-scenario-claimed-by-an-existing-test
  it("still requires the task's own tests to claim a scenario when existing tests claim all covered ones", async () => {
    const t = await setup();
    await commitOldTest(t, SCEN);
    const a = agents({ verify: (n, ws) => write(ws, "test/slugify.test.js", n === 1 ? NO_CLAIM : GOOD_TEST), code, review: () => APPROVE });
    expect(await t.go(a)).toMatchObject({ status: "done", attempts: 2 });
    expect(a.prompts.verify![0]).toContain(HEADING);
    expect(a.prompts.verify![1]).toContain("no test claims any scenario");
    expect(t.gates("acceptance-tests-valid")).toEqual([false, true]);
  });

  // scenario: acceptance-tests-claim-every-covered-scenario/approved-task-without-coverage
  it("accepts one valid claim for a task that covers nothing, though not for one that covers two", async () => {
    const script = (): Parameters<typeof agents>[0] => ({ verify: (_n, ws) => write(ws, "test/slugify.test.js", ONE_CLAIM), code, review: () => APPROVE });
    const covering = await setup({ maxRetriesPerTask: 0 });
    expect(await covering.go(agents(script()))).toMatchObject({ status: "escalated" });

    const t = await setup({ maxRetriesPerTask: 0 });
    t.plan.tasks[0]!.covers = [];
    const a = agents(script());
    expect(await t.go(a)).toMatchObject({ status: "done", attempts: 1 });
    expect(t.gates("acceptance-tests-valid")).toEqual([true]);
    expect(a.prompts.verify![0]).not.toContain(HEADING);
  });
});
