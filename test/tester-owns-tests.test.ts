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

import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import type { StepRequest } from "../src/harness/types.js";
import { coreLayer } from "../src/prompts/core.js";
import { agents, APPROVE, GOOD_IMPL, GOOD_TEST, SCEN, setup, write, type Scripts } from "./support/pipeline.js";
import { sh } from "./support/git.js";

const SCENARIO = SCEN.split(", ")[0]!;
const ASKED = "an empty string gives an empty slug";
const COMMENT = "rename the helper";
const STRONGER = `${GOOD_TEST}test("empty", () => {\n  assert.strictEqual(require("../slug.js").slugify(""), "");\n});\n`;

const reject = (tests: object[], comments = "") => JSON.stringify({ approve: false, comments, tests, concerns: [] });
const request = (ref = SCENARIO, assert = ASKED) => ({ for: ref, assert });

/** A tester that writes the test, then whatever `revised` does when it is asked again. */
function tester(steps: StepRequest[], revised: (dir: string) => void = (dir) => write(dir, "test/slug.test.js", STRONGER)): Scripts["verify"] {
  return (n, ws, req) => {
    steps.push(req);
    if (n === 1) write(ws, "test/slug.test.js", GOOD_TEST);
    else revised(ws);
  };
}

async function run(scripts: Scripts, boundary = true) {
  const t = await setup({ maxRetriesPerTask: 4 });
  const a = agents({ code: (_n, ws) => write(ws, "slug.js", GOOD_IMPL), ...scripts });
  a.reviewer.adapter.canDenyRead = async () => boundary;
  const outcome = await t.go(a);
  const file = (rel: string) => join(t.ws.path, rel);
  return { ...t, a, outcome, file, test: () => readFileSync(file("test/slug.test.js"), "utf8") };
}

describe("only the tester creates tests", () => {
  // scenario: only-the-tester-creates-updates-or-deletes-tests/new-test-file-removed
  it("removes a test file the coder creates, without failing the attempt", async () => {
    const t = await run({
      verify: tester([]),
      code: (_n, ws) => {
        write(ws, "slug.js", GOOD_IMPL);
        write(ws, "test/mine.test.js", `require("node:test")("mine", () => { throw new Error("never run"); });\n`);
      },
      review: () => APPROVE,
    });
    expect(t.outcome).toMatchObject({ status: "done", attempts: 1 });
    expect(existsSync(t.file("test/mine.test.js"))).toBe(false);
    expect(t.events().find((e) => e.gate === "coder-tests-removed")?.data).toMatchObject({ removed: 1, paths: "test/mine.test.js" });
  });
});

describe("tests a review asks for", () => {
  // scenario: requested-tests-are-written-without-sight-of-the-implementation/tester-adds-the-requested-test, requested-tests-are-written-without-sight-of-the-implementation/only-tests-were-wanted
  it("has the tester add them in a private copy, then reviews again with no coder step", async () => {
    const steps: StepRequest[] = [];
    let copyHadImplementation: boolean | undefined;
    const t = await run({
      verify: tester(steps, (dir) => {
        copyHadImplementation = existsSync(join(dir, "slug.js"));
        write(dir, "test/slug.test.js", STRONGER);
      }),
      review: (n) => (n === 1 ? reject([request()]) : APPROVE),
    });
    expect(t.outcome).toMatchObject({ status: "done", attempts: 2 });
    expect(t.a.counts).toEqual({ verify: 2, code: 1, review: 2 });
    expect(t.test()).toBe(STRONGER);
    const second = steps[1]!;
    expect(second.cwd).not.toBe(t.ws.path);
    expect(second.denyRead?.length).toBeGreaterThan(0);
    expect(copyHadImplementation).toBe(false);
    expect(existsSync(second.cwd)).toBe(false);
    expect(second.prompt).toContain(`- for ${SCENARIO}: ${ASKED}`);
    expect(second.prompt).not.toContain("DIFF");
  });

  // scenario: requested-tests-are-written-without-sight-of-the-implementation/code-must-change-too
  it("gives the coder its comments, and the tester only the requests", async () => {
    const steps: StepRequest[] = [];
    const t = await run({ verify: tester(steps), review: (n) => (n === 1 ? reject([request()], COMMENT) : APPROVE) });
    expect(t.a.counts).toEqual({ verify: 2, code: 2, review: 2 });
    expect(t.a.prompts.code![1]).toContain(COMMENT);
    expect(t.a.prompts.code![1]).not.toContain(ASKED);
    expect(steps[1]!.prompt).not.toContain(COMMENT);
  });

  // scenario: requested-tests-are-written-without-sight-of-the-implementation/claims-kept
  it("rejects revised tests that drop a claim, and keeps the earlier ones", async () => {
    const t = await run({
      verify: tester([], (dir) => write(dir, "test/slug.test.js", STRONGER.replace(SCEN, SCENARIO))),
      review: (n) => (n === 1 ? reject([request()]) : APPROVE),
    });
    expect(t.outcome.status).toBe("escalated");
    expect(t.test()).toBe(GOOD_TEST);
    expect(t.gates("acceptance-tests-valid")).toContain(false);
  });

  // scenario: a-test-request-must-rest-on-the-spec/request-with-no-basis-in-the-spec
  it("does not pass on a request that rests on nothing in the spec, and records it as a concern", async () => {
    const t = await run({ verify: tester([]), review: (n) => (n === 1 ? reject([request("made-up", "uses a map")], COMMENT) : APPROVE) });
    expect(t.a.counts).toEqual({ verify: 1, code: 2, review: 2 });
    expect(t.events().find((e) => e.type === "task.done")?.data?.concerns).toContain("1 test request(s)");
  });

  // scenario: a-test-request-must-rest-on-the-spec/nothing-left-to-act-on
  it("treats a rejection with nothing but such requests as unusable", async () => {
    const t = await run({ verify: tester([]), review: (n) => (n === 1 ? reject([request("made-up")]) : APPROVE) });
    expect(t.outcome.status).toBe("done");
    expect(t.gates("review-verdict")).toContain(false);
    expect(t.a.counts.verify).toBe(1);
  });

  // scenario: requested-tests-are-written-without-sight-of-the-implementation/no-read-boundary
  it("stops for a person when the tester cannot be kept from the implementation", async () => {
    const t = await run({ verify: tester([]), review: () => reject([request()]) }, false);
    expect(t.outcome.status).toBe("stopped");
    expect(t.a.counts.verify).toBe(1);
    expect(t.run()).toMatchObject({ state: "awaiting_human", reason: expect.stringContaining(ASKED) });
  });

  // scenario: tests-are-sent-back-once-per-task/second-request
  it("stops for a person when tests are asked for again", async () => {
    const t = await run({ verify: tester([]), review: () => reject([request()]) });
    expect(t.outcome.status).toBe("stopped");
    expect(t.a.counts).toEqual({ verify: 2, code: 1, review: 2 });
    expect(t.run()).toMatchObject({ state: "awaiting_human", reason: expect.stringContaining("asked for tests again") });
  });
});

describe("review findings on the return path", () => {
  it("removes the coder's new test even when the same step is rejected for touching a protected one", async () => {
    const t = await run({
      verify: tester([]),
      code: (n, ws) => {
        write(ws, "slug.js", GOOD_IMPL);
        if (n === 1) {
          write(ws, "test/slug.test.js", "// weakened\n");
          write(ws, "test/mine.test.js", GOOD_TEST);
        }
      },
      review: () => APPROVE,
    });
    expect(t.outcome.status).toBe("done");
    expect(existsSync(t.file("test/mine.test.js"))).toBe(false);
  });

  it("removes a test link the coder creates, without following it", async () => {
    const t = await run({
      verify: tester([]),
      code: (_n, ws) => { write(ws, "slug.js", GOOD_IMPL); symlinkSync("nowhere", join(ws, "test/link.test.js")); },
      review: () => APPROVE,
    });
    expect(t.outcome.status).toBe("done");
    expect(lstatSync(t.file("test/link.test.js"), { throwIfNoEntry: false })).toBeUndefined();
  });

  it("denies the returning tester the harnesses' saved sessions", async () => {
    const home = mkdtempSync(join(tmpdir(), "codex-home-"));
    mkdirSync(join(home, "sessions"));
    const before = process.env.CODEX_HOME;
    process.env.CODEX_HOME = home;
    onTestFinished(() => { if (before === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = before; });
    const steps: StepRequest[] = [];
    await run({ verify: tester(steps), review: (n) => (n === 1 ? reject([request()]) : APPROVE) });
    expect(steps[1]!.denyRead).toContain(realpathSync(join(home, "sessions")));
  });

  it("does not accept a return that changed no test", async () => {
    const t = await run({ verify: tester([], () => undefined), review: (n) => (n === 1 ? reject([request()]) : APPROVE) });
    expect(t.outcome.status).toBe("escalated");
    expect(t.a.counts.review).toBe(1);
  });

  it("fails the attempt and restores an existing test the coder renames in the index", async () => {
    const t = await setup({ maxRetriesPerTask: 4 });
    write(t.ws.path, "test/old.test.js", `require("node:test")("old", () => {});\n`);
    await sh(t.ws.path, ["add", "test/old.test.js"]);
    await sh(t.ws.path, ["commit", "-qm", "an earlier test"]);
    const a = agents({
      verify: tester([]),
      code: (_n, ws) => write(ws, "slug.js", GOOD_IMPL),
      review: () => APPROVE,
    });
    // The stubs cannot wait, so the coder's `git mv` is done around its step.
    const run = a.coder.adapter.run.bind(a.coder.adapter);
    let renamed = false;
    a.coder.adapter.run = async (req) => {
      const result = await run(req);
      if (!renamed) await sh(req.cwd, ["mv", "test/old.test.js", "test/new.test.js"]);
      renamed = true;
      return result;
    };
    expect(await t.go(a)).toMatchObject({ status: "done", attempts: 2 });
    expect(existsSync(join(t.ws.path, "test/old.test.js"))).toBe(true);
    expect(existsSync(join(t.ws.path, "test/new.test.js"))).toBe(false);
  });

  it("keeps the words of a request it drops out of the trace", async () => {
    const t = await run({ verify: tester([]), review: (n) => (n === 1 ? reject([request("made-up", "SECRET-LINE")], COMMENT) : APPROVE) });
    expect(JSON.stringify(t.events())).not.toContain("SECRET-LINE");
  });

  it("treats a rejection that says nothing as unusable", async () => {
    const t = await run({ verify: tester([]), review: (n) => (n === 1 ? reject([], "  ") : APPROVE) });
    expect(t.gates("review-verdict")).toContain(false);
    expect(t.a.prompts.code![1]).not.toContain("REVIEWER FEEDBACK");
  });

  it("keeps a harness diagnostic out of the trace", async () => {
    const t = await setup({ maxRetriesPerTask: 1 });
    const a = agents({ verify: tester([]), code: (_n, ws) => write(ws, "slug.js", GOOD_IMPL), review: () => reject([request()]) });
    a.reviewer.adapter.canDenyRead = async () => true;
    const step = a.reviewer.adapter.run.bind(a.reviewer.adapter);
    let asked = 0;
    a.reviewer.adapter.run = async (req) => {
      const result = await step(req);
      return req.prompt.includes("YOUR ACCEPTED TESTS") && ++asked > 0 ? { ...result, ok: false, error: "SECRET-LINE" } : result;
    };
    expect((await t.go(a)).status).toBe("escalated");
    expect(JSON.stringify(t.events())).not.toContain("SECRET-LINE");
  });

  it("tells the reviewer which scenarios the task covers, and denies the tester the run's own worktree", async () => {
    const steps: StepRequest[] = [];
    const t = await run({ verify: tester(steps), review: (n) => (n === 1 ? reject([request()]) : APPROVE) });
    expect(t.a.prompts.review![0]).toContain(`SCENARIOS THIS TASK COVERS:\n- ${SCENARIO}`);
    expect(steps[1]!.denyRead).toContain(realpathSync(t.ws.path));
  });

  it("shows the coder at once that the revised tests fail", async () => {
    const wrong = `${GOOD_TEST}test("new", () => assert.strictEqual(require("../slug.js").slugify("A"), "z"));\n`;
    const t = await run({ verify: tester([], (dir) => write(dir, "test/slug.test.js", wrong)), review: (n) => (n === 1 ? reject([request()], COMMENT) : APPROVE) });
    expect(t.a.prompts.code![1]).toContain(COMMENT);
    expect(t.a.prompts.code![1]).toMatch(/fail/i);
  });

  it("records a dropped request even when the task never succeeds", async () => {
    const t = await run({ verify: tester([]), review: () => reject([request("made-up")], COMMENT) });
    expect(t.outcome.status).toBe("escalated");
    expect(t.events().find((e) => e.gate === "test-request-dropped")?.data).toMatchObject({ dropped: 1 });
  });
});

describe("core guidance", () => {
  // scenario: the-coder-is-told-not-to-add-tests/coder-s-core-layer
  it("tells the coder to add no test files", () => {
    for (const ctx of [{}, { followUp: { testsFirst: true } }]) {
      const core = coreLayer("coder", ctx);
      expect(core).toContain("add no test files");
      expect(core).not.toContain("add tests in NEW files");
    }
  });

  // scenario: the-reviewer-asks-the-tester-for-missing-tests/guidance-on-tests
  it("tells the reviewer to ask the tester, for tests of the spec only", () => {
    const core = coreLayer("reviewer.review");
    expect(core).toContain("Only the tester writes tests");
    expect(core).toContain("never of the implementation");
    expect(core).toContain('"tests"');
  });
});
