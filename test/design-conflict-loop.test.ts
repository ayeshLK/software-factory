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
import { main } from "../src/cli.js";
import type { StepRequest, StepResult } from "../src/harness/types.js";
import { parseReconsideration, reportedLine } from "../src/pipeline/conflict.js";
import { runTask } from "../src/pipeline/task.js";
import { changeDir } from "../src/planning/planner.js";
import { coreLayer, type PromptKey } from "../src/prompts/core.js";
import { startFollowUp } from "../src/run/follow-up.js";
import { RunStore } from "../src/run/store.js";
import { BudgetsSchema } from "../src/schemas/config.js";
import { EventLog } from "../src/trace/log.js";
import { runFiles } from "../src/trace/paths.js";
import { factoryDir } from "../src/workspace/git.js";
import type { PullRequestClient, PullRequestComment } from "../src/workspace/ship.js";
import { SCENARIOS, world } from "./support/e2e.js";
import { sh } from "./support/git.js";
import { agents, APPROVE, GOOD_IMPL, GOOD_TEST, setup, TRIVIAL_TEST, write, type Scripts } from "./support/pipeline.js";

/** A list item of the fixture's design.md, without its marker. */
const LINE = "Slugs are ASCII only.";
const REPORT = `I left the code as it is.\nCONFLICT: design.md, "${LINE}"`;
const CONTESTED = "CONTESTED-REQUEST: transliterate accented letters to their base letters";
const OTHER = "OTHER-CHANGE: name the regular expression";
const DESIGN = `# Design\n\n## Decisions\n\nStandard library only.\n\n## Assumptions\n\n- Python 3 with pytest available.\n- ${LINE}\n`;

const reject = (comments: string) => JSON.stringify({ approve: false, comments, concerns: [] });
const withdrawn = (over: object = {}) => JSON.stringify({ approve: true, comments: "", concerns: [], conflict: "withdrawn", request: "", ...over });
const insisted = (over: object = {}) => JSON.stringify({ approve: false, comments: "", concerns: [], conflict: "insisted", request: CONTESTED, ...over });

/** CONFLICT lines that do not have the report's form. Each still is the reply's first CONFLICT line. */
const MALFORMED = [
  `CONFLICT: design.md, ${LINE}`,
  `CONFLICT: design.md, "${LINE}`,
  `CONFLICT: "${LINE}"`,
  "CONFLICT: design.md",
];

const isReconsider = (prompt: string) => prompt.startsWith("PHASE: RECONSIDER");
const occurrences = (text: string, part: string) => text.split(part).length - 1;

/**
 * A plan task whose first review rejects. The coder writes a good implementation first and then, on its second step,
 * does what `second` says (by default it only reports). Review 2 answers with `reconsider`; later reviews approve.
 */
async function contested(options: { reconsider?: string; scripts?: Scripts; commands?: { name: string; command: string }[] } = {}) {
  const t = await setup({ maxRetriesPerTask: 4 }, undefined, options.commands);
  const a = agents({
    verify: (_n, ws) => write(ws, "test/slug.test.js", GOOD_TEST),
    code: (n, ws) => {
      if (n === 1) write(ws, "slug.js", GOOD_IMPL);
      return n === 2 ? REPORT : "done";
    },
    review: (n) => (n === 1 ? reject(CONTESTED) : n === 2 ? (options.reconsider ?? withdrawn()) : APPROVE),
    ...options.scripts,
  });
  const reconsiders = () => a.prompts.review!.filter(isReconsider);
  const trace = () => readFileSync(runFiles(t.store, t.runId).events, "utf8");
  const conflictEvents = () => t.events().filter((e) => e.gate === "conflict");
  const file = (rel: string) => readFileSync(join(t.ws.path, rel), "utf8");
  return { ...t, a, reconsiders, trace, conflictEvents, file };
}

/** The report went nowhere: no reconsider step, nothing saved, nothing traced. */
function expectIgnored(t: Awaited<ReturnType<typeof contested>>) {
  expect(t.reconsiders()).toEqual([]);
  for (const prompt of t.a.prompts.review!) expect(prompt.startsWith("PHASE: REVIEW")).toBe(true);
  expect(t.run().conflicts ?? []).toEqual([]);
  expect(t.run().conflict).toBeUndefined();
  expect(t.conflictEvents()).toEqual([]);
}

/** The run waits for a person on the reported line, with the work kept and uncommitted. */
async function expectStopped(t: Awaited<ReturnType<typeof contested>>, request: string) {
  expect(t.run()).toMatchObject({ state: "awaiting_human", conflict: { taskId: "1.1" } });
  expect(t.run().conflicts).toHaveLength(1);
  expect(t.run().conflicts![0]).toMatchObject({ taskId: "1.1", line: LINE });
  expect(t.run().conflicts![0]!.request).toContain(request);
  expect(t.run().conflicts![0]!.ending).toBeUndefined();
  expect(t.run().reason).toContain(LINE);
  expect(t.run().reason).toContain(request);
  expect(t.run().reason).toContain("--keep-design");
  expect(t.run().reason).toContain("--take-review");
  expect(t.file("slug.js")).toBe(GOOD_IMPL);
  expect(t.file("test/slug.test.js")).toBe(GOOD_TEST);
  expect(await sh(t.ws.path, ["status", "--porcelain"])).toContain("slug.js");
  expect(await sh(t.ws.path, ["log", "--format=%s", "-1"])).not.toMatch(/^task 1\.1: /);
}

describe("reading a report", () => {
  // scenario: the-coder-can-report-a-conflict-with-the-design/line-found
  it("returns the design's line, trimmed and without its list marker, however it was copied", () => {
    for (const quoted of [LINE, `- ${LINE}`, `  ${LINE}  `]) {
      expect(reportedLine(`CONFLICT: design.md, "${quoted}"`, DESIGN), quoted).toBe(LINE);
    }
    expect(reportedLine(`Some words first.\n${REPORT}\nAnd after.`, DESIGN)).toBe(LINE);
    expect(reportedLine('CONFLICT: design.md, "Standard library only."', DESIGN)).toBe("Standard library only.");
    expect(reportedLine('CONFLICT: design.md, "Keep it."', "  * Keep it.  \n")).toBe("Keep it.");
    expect(reportedLine('CONFLICT: design.md, "Say "no" to it."', '- Say "no" to it.\n')).toBe('Say "no" to it.');
  });

  // scenario: the-coder-can-report-a-conflict-with-the-design/line-not-found
  it("returns nothing for part of a line, a line the design lacks, or no report", () => {
    expect(reportedLine(REPORT, DESIGN)).toBe(LINE);
    for (const quoted of ["Slugs are ASCII", "ASCII only.", "the", "Slugs may hold any letter.", ""]) {
      expect(reportedLine(`CONFLICT: design.md, "${quoted}"`, DESIGN), quoted).toBeUndefined();
    }
    expect(reportedLine(`The design says "${LINE}"`, DESIGN)).toBeUndefined();
  });

  // scenario: the-coder-can-report-a-conflict-with-the-design/several-lines
  it("judges the first CONFLICT line only", () => {
    const good = `CONFLICT: design.md, "${LINE}"`;
    const bad = 'CONFLICT: design.md, "not in the design"';
    expect(reportedLine(`${good}\n${bad}`, DESIGN)).toBe(LINE);
    expect(reportedLine(`${bad}\n${good}`, DESIGN)).toBeUndefined();
  });

  // scenario: the-coder-can-report-a-conflict-with-the-design/several-lines
  it.each(MALFORMED)("does not look past a malformed first line %j", (malformed) => {
    const good = `CONFLICT: design.md, "${LINE}"`;
    expect(reportedLine(good, DESIGN)).toBe(LINE);
    expect(reportedLine(`${malformed}\n${good}`, DESIGN)).toBeUndefined();
  });
});

describe("reading a reconsider reply", () => {
  // scenario: the-reviewer-reconsiders-a-reported-conflict-once/withdrawn-with-nothing-else-to-change, the-reviewer-reconsiders-a-reported-conflict-once/reviewer-insists
  it("takes a clear withdrawal or a clear insistence", () => {
    expect(parseReconsideration(withdrawn())).toBeDefined();
    expect(parseReconsideration(withdrawn({ approve: false, comments: OTHER }))).toBeDefined();
    expect(parseReconsideration(insisted())).toBeDefined();
    expect(parseReconsideration(insisted({ comments: OTHER }))).toBeDefined();
  });

  // scenario: the-reviewer-reconsiders-a-reported-conflict-once/reply-cannot-be-used
  it.each([
    ["is not JSON", "I still want it."],
    ["does not say withdrawn or insisted", APPROVE],
    ["gives another answer", withdrawn({ conflict: "maybe" })],
    ["insists without a request", insisted({ request: undefined })],
    ["insists with an empty request", insisted({ request: "  " })],
    ["insists while approving", insisted({ approve: true })],
  ])("cannot use a reply that %s", (_name, reply) => {
    expect(parseReconsideration(reply)).toBeUndefined();
  });
});

describe("a report in the build loop", () => {
  // scenario: the-coder-can-report-a-conflict-with-the-design/line-found
  it("runs the pinned commands and then asks the reviewer to reconsider instead of reviewing", async () => {
    let checksAtReconsider: boolean[] = [];
    let privilege: unknown[] = [];
    const t = await contested({
      scripts: {
        verify: (_n, ws) => write(ws, "test/slug.test.js", GOOD_TEST),
        code: (n, ws) => {
          if (n === 1) write(ws, "slug.js", GOOD_IMPL);
          return n === 2 ? `CONFLICT: design.md, "${LINE}"` : "done";
        },
        review: (n, _ws, req) => {
          privilege = [...privilege, req.privilege];
          if (n === 1) return reject(CONTESTED);
          checksAtReconsider = t.gates("verification") as boolean[];
          return withdrawn();
        },
      },
    });

    expect((await t.go(t.a)).status).toBe("done");

    expect(t.a.prompts.review).toHaveLength(2);
    expect(isReconsider(t.a.prompts.review![1]!)).toBe(true);
    expect(checksAtReconsider).toEqual([true, true]);
    expect(privilege).toEqual(["read-only", "read-only"]);

    // The input holds the quoted line, the comments the coder answered and the diff, on top of the usual review input.
    const [review, reconsider] = t.a.prompts.review as [string, string];
    expect(occurrences(reconsider, LINE)).toBeGreaterThan(occurrences(review, LINE));
    expect(reconsider).toContain(CONTESTED);
    expect(reconsider).toContain(`+${GOOD_IMPL.trim()}`);
    expect(reconsider).toContain("Implement slugify");
  });

  // scenario: the-coder-can-report-a-conflict-with-the-design/line-found
  it("still counts the code as unchanged when the coder only added a new test file", async () => {
    const t = await contested({
      scripts: {
        verify: (_n, ws) => write(ws, "test/slug.test.js", GOOD_TEST),
        code: (n, ws) => {
          if (n === 1) write(ws, "slug.js", GOOD_IMPL);
          if (n === 2) write(ws, "test/extra.test.js", 'require("node:test")("extra", () => {});\n');
          return n === 2 ? REPORT : "done";
        },
        review: (n) => (n === 1 ? reject(CONTESTED) : withdrawn()),
      },
    });
    expect((await t.go(t.a)).status).toBe("done");
    expect(t.reconsiders()).toHaveLength(1);
  });

  // scenario: the-coder-can-report-a-conflict-with-the-design/line-not-found
  it.each(["Slugs are ASCII", "Slugs may hold any letter."])("makes an ordinary review when the quote is %j", async (quoted) => {
    const t = await contested({
      scripts: {
        verify: (_n, ws) => write(ws, "test/slug.test.js", GOOD_TEST),
        code: (n, ws) => {
          if (n === 1) write(ws, "slug.js", GOOD_IMPL);
          return n === 2 ? `CONFLICT: design.md, "${quoted}"` : "done";
        },
        review: (n) => (n === 1 ? reject(CONTESTED) : APPROVE),
      },
    });
    expect((await t.go(t.a)).status).toBe("done");
    expect(t.a.prompts.review).toHaveLength(2);
    expectIgnored(t);
  });

  // scenario: the-coder-can-report-a-conflict-with-the-design/code-changed-as-well
  it("checks and reviews the change as usual when the coder also changed a source file", async () => {
    const changed = `${GOOD_IMPL}// changed as asked\n`;
    const t = await contested({
      scripts: {
        verify: (_n, ws) => write(ws, "test/slug.test.js", GOOD_TEST),
        code: (n, ws) => {
          write(ws, "slug.js", n === 1 ? GOOD_IMPL : changed);
          return n === 2 ? REPORT : "done";
        },
        review: (n) => (n === 1 ? reject(CONTESTED) : APPROVE),
      },
    });
    expect((await t.go(t.a)).status).toBe("done");
    expect(t.a.prompts.review).toHaveLength(2);
    expect(t.a.prompts.review![1]).toContain("changed as asked");
    expect(t.gates("verification")).toEqual([true, true]);
    expectIgnored(t);
  });

  // scenario: the-coder-can-report-a-conflict-with-the-design/no-review-to-answer
  it("ignores a report in the coder's first step", async () => {
    // Fails once, for the red check, and passes from then on, so a first step that writes nothing gets to a review.
    const flag = join(mkdtempSync(join(tmpdir(), "once-")), "flag");
    const t = await contested({
      commands: [{ name: "test", command: `test -e '${flag}' || { touch '${flag}'; exit 1; }` }],
      scripts: { verify: (_n, ws) => write(ws, "test/slug.test.js", GOOD_TEST), code: () => REPORT, review: () => APPROVE },
    });
    expect((await t.go(t.a)).status).toBe("done");
    expect(t.a.counts).toEqual({ verify: 1, code: 1, review: 1 });
    expectIgnored(t);
    expect(reportedLine(REPORT, t.plan.design!)).toBe(LINE); // the report itself was a good one
  });

  // scenario: the-coder-can-report-a-conflict-with-the-design/no-review-to-answer
  it("ignores a report in a step that only answers failed checks", async () => {
    // Fails the first time the tests pass, so the second coder step answers a failed check and need change nothing.
    const flag = join(mkdtempSync(join(tmpdir(), "once-")), "flag");
    const t = await contested({
      commands: [{ name: "test", command: `node --test && { test -e '${flag}' || { touch '${flag}'; exit 1; }; }` }],
      scripts: {
        verify: (_n, ws) => write(ws, "test/slug.test.js", GOOD_TEST),
        code: (n, ws) => {
          if (n === 1) write(ws, "slug.js", GOOD_IMPL);
          return n === 2 ? REPORT : "done";
        },
        review: () => APPROVE,
      },
    });
    expect((await t.go(t.a)).status).toBe("done");
    expect(t.gates("verification")).toEqual([false, true]);
    expect(t.a.counts.review).toBe(1);
    expectIgnored(t);
    expect(reportedLine(REPORT, t.plan.design!)).toBe(LINE);
  });

  // scenario: the-coder-can-report-a-conflict-with-the-design/no-review-to-answer
  it("ignores a report that answers a failed check whose output repeats the earlier review comments", async () => {
    // Fails the second time the tests pass, right after the step that answered the review, and prints its comments.
    const runs = join(mkdtempSync(join(tmpdir(), "runs-")), "runs");
    const t = await contested({
      commands: [{ name: "test", command: `node --test && echo x >> '${runs}' && { [ "$(wc -l < '${runs}')" -ne 2 ] || { echo '${CONTESTED}'; exit 1; }; }` }],
      scripts: {
        verify: (_n, ws) => write(ws, "test/slug.test.js", GOOD_TEST),
        code: (n, ws) => {
          if (n === 1) write(ws, "slug.js", GOOD_IMPL);
          return n === 3 ? REPORT : "done";
        },
        review: (n) => (n === 1 ? reject(CONTESTED) : APPROVE),
      },
    });

    expect((await t.go(t.a)).status).toBe("done");

    expect(t.gates("verification")).toEqual([true, false, true]);
    expect(t.a.prompts.code![2]).toContain("test failed (exit 1)");
    expect(t.a.prompts.code![2]).toContain(CONTESTED);
    expect(t.a.counts).toEqual({ verify: 1, code: 3, review: 2 });
    expectIgnored(t);
    expect(reportedLine(REPORT, t.plan.design!)).toBe(LINE);
  });

  // scenario: the-coder-can-report-a-conflict-with-the-design/checks-fail
  it("judges a failed pinned command as usual and does not ask the reviewer to reconsider", async () => {
    // Fails the second time the tests pass: right after the coder's report.
    const runs = join(mkdtempSync(join(tmpdir(), "runs-")), "runs");
    const t = await contested({
      commands: [{ name: "test", command: `node --test && echo x >> '${runs}' && [ "$(wc -l < '${runs}')" -ne 2 ]` }],
      scripts: {
        verify: (_n, ws) => write(ws, "test/slug.test.js", GOOD_TEST),
        code: (n, ws) => {
          if (n === 1) write(ws, "slug.js", GOOD_IMPL);
          return n === 2 ? REPORT : "done";
        },
        review: (n) => (n === 1 ? reject(CONTESTED) : APPROVE),
      },
    });
    expect((await t.go(t.a)).status).toBe("done");
    expect(t.gates("verification")).toEqual([true, false, true]);
    expect(t.a.prompts.code![2]).toContain("test failed (exit 1)");
    expectIgnored(t);
    expect(reportedLine(REPORT, t.plan.design!)).toBe(LINE);
  });

  // scenario: the-coder-can-report-a-conflict-with-the-design/several-lines
  it("ignores a reply whose second CONFLICT line alone quotes the design", async () => {
    const reply = `CONFLICT: design.md, "not in the design"\nCONFLICT: design.md, "${LINE}"`;
    const t = await contested({
      scripts: {
        verify: (_n, ws) => write(ws, "test/slug.test.js", GOOD_TEST),
        code: (n, ws) => {
          if (n === 1) write(ws, "slug.js", GOOD_IMPL);
          return n === 2 ? reply : "done";
        },
        review: (n) => (n === 1 ? reject(CONTESTED) : APPROVE),
      },
    });
    expect((await t.go(t.a)).status).toBe("done");
    expectIgnored(t);
    expect(reportedLine(reply, t.plan.design!)).toBeUndefined();
    expect(reportedLine(REPORT, t.plan.design!)).toBe(LINE);
  });

  // scenario: the-coder-can-report-a-conflict-with-the-design/several-lines
  it.each(MALFORMED)("makes an ordinary review when a correct quote follows the malformed line %j", async (malformed) => {
    const reply = `${malformed}\nCONFLICT: design.md, "${LINE}"`;
    const t = await contested({
      scripts: {
        verify: (_n, ws) => write(ws, "test/slug.test.js", GOOD_TEST),
        code: (n, ws) => {
          if (n === 1) write(ws, "slug.js", GOOD_IMPL);
          return n === 2 ? reply : "done";
        },
        review: (n) => (n === 1 ? reject(CONTESTED) : APPROVE),
      },
    });
    expect((await t.go(t.a)).status).toBe("done");
    expect(t.a.counts).toEqual({ verify: 1, code: 2, review: 2 });
    expectIgnored(t);
    expect(reportedLine(REPORT, t.plan.design!)).toBe(LINE);
  });

  // scenario: the-coder-can-report-a-conflict-with-the-design/no-review-to-answer
  it("ignores a report after a rejection that gave no comments and asked for no tests", async () => {
    const t = await contested({
      scripts: {
        verify: (_n, ws) => write(ws, "test/slug.test.js", GOOD_TEST),
        code: (n, ws) => {
          if (n === 1) write(ws, "slug.js", GOOD_IMPL);
          return n === 2 ? REPORT : "done";
        },
        review: (n) => (n === 1 ? reject("") : APPROVE),
      },
    });
    expect((await t.go(t.a)).status).toBe("done");
    expect(t.a.counts).toEqual({ verify: 1, code: 2, review: 2 });
    expect(t.run().state).not.toBe("awaiting_human");
    expectIgnored(t);
    expect(reportedLine(REPORT, t.plan.design!)).toBe(LINE);
  });

  // scenario: the-coder-can-report-a-conflict-with-the-design/locked-test-changed
  it("undoes a change to a protected test and fails the attempt as without a report", async () => {
    const t = await contested({
      scripts: {
        verify: (_n, ws) => write(ws, "test/slug.test.js", GOOD_TEST),
        code: (n, ws) => {
          if (n === 1) write(ws, "slug.js", GOOD_IMPL);
          if (n === 2) write(ws, "test/slug.test.js", TRIVIAL_TEST);
          return n === 2 ? REPORT : "done";
        },
        review: (n) => (n === 1 ? reject(CONTESTED) : APPROVE),
      },
    });
    expect((await t.go(t.a)).status).toBe("done");
    expect(t.gates("privilege-coder")).toEqual([true, false, true]);
    expect(t.file("test/slug.test.js")).toBe(GOOD_TEST);
    expectIgnored(t);
    expect(reportedLine(REPORT, t.plan.design!)).toBe(LINE);
  });

  // scenario: the-coder-can-report-a-conflict-with-the-design/locked-test-changed
  it("fails the run when the coder changes the approved plan and reports", async () => {
    let design = "";
    let original = "";
    const t = await contested({
      scripts: {
        verify: (_n, ws) => write(ws, "test/slug.test.js", GOOD_TEST),
        code: (n, ws) => {
          if (n === 1) write(ws, "slug.js", GOOD_IMPL);
          if (n === 2) writeFileSync(design, original.replace(LINE, "Slugs may hold any letter."));
          return n === 2 ? REPORT : "done";
        },
        review: () => reject(CONTESTED),
      },
    });
    design = join(changeDir(t.ws.path, t.change), "design.md");
    original = readFileSync(design, "utf8");

    expect((await t.go(t.a)).status).toBe("stopped");
    expect(t.run().state).toBe("failed");
    expect(t.run().reason).toContain("modified the approved plan");
    expect(readFileSync(design, "utf8")).toBe(original);
    expect(t.a.counts.review).toBe(1);
    expectIgnored(t);
    expect(reportedLine(REPORT, t.plan.design!)).toBe(LINE);
  });
});

describe("the reviewer reconsiders once", () => {
  // scenario: the-reviewer-reconsiders-a-reported-conflict-once/withdrawn-with-nothing-else-to-change
  it("finishes the task without another step when the reviewer withdraws and approves", async () => {
    const t = await contested();

    expect((await t.go(t.a)).status).toBe("done");

    expect(t.a.counts).toEqual({ verify: 1, code: 2, review: 2 });
    expect(t.run().state).not.toBe("awaiting_human");
    expect(t.run().conflict).toBeUndefined();
    expect(t.run().conflicts).toHaveLength(1);
    expect(t.run().conflicts![0]).toMatchObject({ taskId: "1.1", line: LINE, ending: "withdrawn" });
    expect(t.run().conflicts![0]!.request).toContain(CONTESTED);
    expect(t.conflictEvents().map((e) => e.data)).toEqual([{ answer: "withdrawn" }]);
    expect(await sh(t.ws.path, ["log", "--format=%s", "-1"])).toMatch(/^task 1\.1: /);
  });

  // scenario: the-reviewer-reconsiders-a-reported-conflict-once/withdrawn-with-other-changes
  it("sends the other changes to the coder as after any rejection", async () => {
    const t = await contested({ reconsider: withdrawn({ approve: false, comments: OTHER }) });

    expect((await t.go(t.a)).status).toBe("done");

    expect(t.a.counts).toEqual({ verify: 1, code: 3, review: 3 });
    expect(t.a.prompts.code![2]).toContain(OTHER);
    expect(t.a.prompts.code![2]).not.toContain(CONTESTED);
    expect(isReconsider(t.a.prompts.review![2]!)).toBe(false);
    expect(t.run().conflict).toBeUndefined();
    expect(t.run().conflicts).toEqual([expect.objectContaining({ line: LINE, ending: "withdrawn" })]);
  });

  // scenario: the-reviewer-reconsiders-a-reported-conflict-once/withdrawn-with-other-changes
  it("sends a test the reviewer still asks for to the tester", async () => {
    const stricter = `${GOOD_TEST}test("empty", () => assert.strictEqual(require("../slug.js").slugify(""), ""));\n`;
    const tests = [{ for: "slugify-text/punctuation-and-case", assert: "ASKED-ASSERT: an empty string gives an empty slug" }];
    const t = await contested({
      scripts: {
        verify: (n, ws) => write(ws, "test/slug.test.js", n === 1 ? GOOD_TEST : stricter),
        code: (n, ws) => {
          if (n === 1) write(ws, "slug.js", GOOD_IMPL);
          return n === 2 ? REPORT : "done";
        },
        review: (n) => (n === 1 ? reject(CONTESTED) : n === 2 ? withdrawn({ approve: false, tests }) : APPROVE),
      },
    });
    t.a.reviewer.adapter.canDenyRead = async () => true;

    expect((await t.go(t.a)).status).toBe("done");

    expect(t.a.counts.verify).toBe(2);
    expect(t.a.prompts.verify![1]).toContain("ASKED-ASSERT");
    expect(t.file("test/slug.test.js")).toBe(stricter);
    expect(t.run().conflict).toBeUndefined();
  });

  // scenario: the-reviewer-reconsiders-a-reported-conflict-once/reviewer-insists
  it("stops for a person with the work kept, the line and the request", async () => {
    const t = await contested({ reconsider: insisted({ comments: OTHER }) });

    const outcome = await t.go(t.a);

    expect(outcome.status).toBe("stopped");
    expect(t.a.counts).toEqual({ verify: 1, code: 2, review: 2 });
    await expectStopped(t, CONTESTED);
    expect(t.conflictEvents().map((e) => e.data)).toEqual([{ answer: "insisted" }]);
    expect(t.trace()).not.toContain(LINE);
    expect(t.trace()).not.toContain("CONTESTED-REQUEST");
  });

  // scenario: the-reviewer-reconsiders-a-reported-conflict-once/reviewer-insists
  it("keeps the work uncommitted while waiting for a person when no evidence directory is given", async () => {
    const t = await contested({ reconsider: insisted() });
    const head = await sh(t.ws.path, ["rev-parse", "HEAD"]);

    const outcome = await runTask({ store: t.store, runId: t.runId, workspace: t.ws, plan: t.plan, task: t.plan.tasks[0]!, coder: t.a.coder, reviewer: t.a.reviewer, budgets: BudgetsSchema.parse({ maxRetriesPerTask: 4 }), log: t.log });

    expect(outcome.status).toBe("stopped");
    expect(t.run().state).toBe("awaiting_human");
    expect(t.file("slug.js")).toBe(GOOD_IMPL);
    expect(t.file("test/slug.test.js")).toBe(GOOD_TEST);
    const status = await sh(t.ws.path, ["status", "--porcelain", "--untracked-files=all"]);
    expect(status).toContain("slug.js");
    expect(status).toContain("test/slug.test.js");
    expect(await sh(t.ws.path, ["rev-parse", "HEAD"])).toBe(head);
  });

  // scenario: the-reviewer-reconsiders-a-reported-conflict-once/reply-cannot-be-used
  it.each(["fails", "changes a file", "does not say which", "insists while approving"])("stops as if insisted when the reconsider step %s", async (how) => {
    const replies: Record<string, string> = {
      fails: withdrawn(),
      "changes a file": withdrawn(),
      "does not say which": APPROVE,
      "insists while approving": insisted({ approve: true }),
    };
    const t = await contested({ reconsider: replies[how] });
    const inner = t.a.reviewer.adapter.run;
    t.a.reviewer.adapter.run = async (req) => {
      const result = await inner(req);
      if (!isReconsider(req.prompt)) return result;
      if (how === "changes a file") write(req.cwd, "slug.js", "// reviewer tampering\n");
      return how === "fails" ? { ...result, ok: false, exitCode: 1, error: "agent crashed" } : result;
    };

    expect((await t.go(t.a)).status).toBe("stopped");

    expect(t.a.counts).toEqual({ verify: 1, code: 2, review: 2 });
    await expectStopped(t, CONTESTED); // the comments the coder answered stand as the request
    expect(t.conflictEvents().map((e) => e.data)).toEqual([{ answer: "unusable" }]);
  });

  // scenario: the-reviewer-reconsiders-a-reported-conflict-once/reviewer-insists
  it.each([
    ["short", LINE, CONTESTED],
    [
      "longer than 500 characters",
      `Slugs stay ASCII ${"in every case and ".repeat(40)}LINE-END.`,
      `CONTESTED-REQUEST: transliterate accented letters ${"in every title and ".repeat(40)}REQUEST-END`,
    ],
  ])("shows a %s line and request in full, with the answering commands, in the stop message and in status", async (_size, line, request) => {
    const report = `I left the code as it is.\nCONFLICT: design.md, "${line}"`;
    const w = await world();
    w.script.approveReview = (call) => call !== 1;
    const base = w.env().adapters!;
    const adapters = {
      claude: {
        ...base.claude!,
        run: async (req: StepRequest) => {
          if (!isReconsider(req.prompt)) {
            const planned = await base.claude!.run(req);
            // The planner's design gains the long line; the short one is in it already.
            const design = join(changeDir(req.cwd, "add-slugify"), "design.md");
            if (req.role === "planner" && line !== LINE) writeFileSync(design, `${readFileSync(design, "utf8")}\n## Limits\n\n- ${line}\n`);
            return planned;
          }
          const result: StepResult = { ok: true, output: insisted({ request }), exitCode: 0, timedOut: false, sessionRef: { harness: "claude", sessionId: "reconsider" }, costUsd: 0.01, durationMs: 1, harnessVersion: "stub-1" };
          return result;
        },
      },
      codex: {
        ...base.codex!,
        run: async (req: StepRequest) => {
          // The step that answers the review changes nothing and reports.
          const result = req.prompt.includes("please rename things") ? undefined : await base.codex!.run(req);
          return result ?? { ok: true, output: report, exitCode: 0, timedOut: false, sessionRef: { harness: "codex" as const, sessionId: "report" }, costUsd: null, durationMs: 1, harnessVersion: "stub-1" };
        },
      },
    };

    expect(await main(["run", "add a slugify helper"], w.env({ adapters }))).toBe(0);
    const store = new RunStore(join(await factoryDir(w.repo), "runs"));
    const id = store.list().at(-1)!;
    expect(store.load(id)).toMatchObject({ state: "awaiting_human", conflict: { taskId: "1.1" } });
    expect(w.prs).toHaveLength(0);
    const stopMessage = w.stdout() + w.stderr();

    w.clearOutput();
    expect(await main(["status", id], w.env())).toBe(0);

    for (const shown of [stopMessage, w.stdout()]) {
      expect(shown).toContain(line);
      expect(shown).toContain(request);
      expect(shown).toContain(`approve ${id}`);
      expect(shown).toContain("--keep-design");
      expect(shown).toContain("--take-review");
    }
  });
});

describe("a report that comes with a commit", () => {
  // scenario: the-coder-can-report-a-conflict-with-the-design/code-changed-as-well
  // The commit leaves the uncommitted work as it was, so only the moved HEAD shows that the coder changed code.
  it.each([
    ["passes the pinned commands", "extra.js", true],
    ["fails the pinned commands", "broken.txt", false],
  ])("is ignored when the coder committed a source change that %s", async (_name, committed, passes) => {
    const t = await contested({ commands: [{ name: "test", command: "node --test" }, { name: "lint", command: "test ! -e broken.txt" }] });
    const inner = t.a.coder.adapter.run;
    let steps = 0;
    t.a.coder.adapter.run = async (req) => {
      const result = await inner(req);
      if (++steps === 2) {
        write(t.ws.path, committed, "// COMMITTED-EDIT\n");
        await sh(t.ws.path, ["add", committed]);
        await sh(t.ws.path, ["commit", "-qm", "coder commit", "--", committed]);
      } else if (steps > 2) {
        rmSync(join(t.ws.path, "broken.txt"), { force: true });
      }
      return result;
    };

    expect((await t.go(t.a)).status).toBe("done");

    expectIgnored(t);
    expect(t.gates("verification").includes(false)).toBe(!passes);
    expect(t.a.counts.code).toBe(passes ? 2 : 3);
    // The committed edit is part of what the ordinary review sees.
    expect(t.a.prompts.review).toHaveLength(2);
    if (passes) expect(t.a.prompts.review![1]).toContain("+// COMMITTED-EDIT");
  });

  // scenario: the-coder-can-report-a-conflict-with-the-design/code-changed-as-well
  it.each([
    ["detaching HEAD", ["checkout", "-q", "--detach"]],
    ["switching to another branch", ["checkout", "-q", "-b", "coder-elsewhere"]],
  ])("is ignored when the coder committed a source change after %s", async (_name, leave) => {
    // The pinned command notes each run that found the committed file.
    const seen = join(mkdtempSync(join(tmpdir(), "seen-")), "log");
    const t = await contested({ commands: [{ name: "test", command: `node --test && { test ! -e extra.js || echo seen >> '${seen}'; }` }] });
    const branch = await sh(t.ws.path, ["symbolic-ref", "HEAD"]);
    let committed = "";
    const inner = t.a.coder.adapter.run;
    let steps = 0;
    t.a.coder.adapter.run = async (req) => {
      const result = await inner(req);
      if (++steps === 2) {
        await sh(t.ws.path, leave);
        write(t.ws.path, "extra.js", "// COMMITTED-EDIT\n");
        await sh(t.ws.path, ["add", "extra.js"]);
        await sh(t.ws.path, ["commit", "-qm", "coder commit", "--", "extra.js"]);
        committed = await sh(t.ws.path, ["rev-parse", "HEAD"]);
      }
      return result;
    };

    expect((await t.go(t.a)).status).toBe("done");

    expectIgnored(t);
    expect(existsSync(seen)).toBe(true);
    expect(t.a.prompts.review).toHaveLength(2);
    expect(t.a.prompts.review![1]).toContain("+// COMMITTED-EDIT");
    // The task carries on, on its own branch; a branch the coder made is left where the coder put it.
    expect(await sh(t.ws.path, ["symbolic-ref", "HEAD"])).toBe(branch);
    if (leave.includes("-b")) expect(await sh(t.ws.path, ["rev-parse", "coder-elsewhere"])).toBe(committed);
  });
});

describe("conflict text and the trace", () => {
  // scenario: conflict-text-stays-out-of-the-run-trace/concern-repeats-the-line
  it("still counts a concern that quotes the line, without writing the line to the trace", async () => {
    const concern = `CONCERN-KEPT: the design says "${LINE}" and accents are lost`;
    const t = await contested({ reconsider: withdrawn({ concerns: [concern] }) });

    expect((await t.go(t.a)).status).toBe("done");

    expect(t.reconsiders()).toHaveLength(1);
    const done = t.events().find((e) => e.type === "task.done");
    expect(done?.data?.concerns).toContain("CONCERN-KEPT");
    expect(done?.data?.concerns).toContain("accents are lost");
    expect(t.trace()).not.toContain(LINE);
    expect(t.trace()).not.toContain("CONTESTED-REQUEST");
  });

  // scenario: conflict-text-stays-out-of-the-run-trace/concern-repeats-the-line
  it("keeps the line out of the trace when a later task's concern quotes it", async () => {
    const t = await contested();
    expect((await t.go(t.a)).status).toBe("done");
    expect(t.run().conflicts).toEqual([expect.objectContaining({ taskId: "1.1", line: LINE, ending: "withdrawn" })]);

    const concern = `LATER-CONCERN: the design says "${LINE}" and accents are lost`;
    const later = agents({
      verify: (_n, ws) => write(ws, "test/words.test.js", `// scenario: ${SCENARIOS}\nrequire("node:test")("words", () => require("../words.js"));\n`),
      code: (_n, ws) => write(ws, "words.js", "exports.truncateWords = (s) => s;\n"),
      review: () => JSON.stringify({ approve: true, comments: "", concerns: [concern] }),
    });
    const outcome = await runTask({ store: t.store, runId: t.runId, workspace: t.ws, plan: t.plan, task: t.plan.tasks[1]!, coder: later.coder, reviewer: later.reviewer, budgets: BudgetsSchema.parse({ maxRetriesPerTask: 2 }), log: t.log, evidenceDir: runFiles(t.store, t.runId).evidence });

    expect(outcome.status).toBe("done");
    expect(later.counts.review).toBe(1);
    const done = t.events().filter((e) => e.type === "task.done");
    expect(done).toHaveLength(2);
    expect(done[1]!.data?.concerns).toContain("LATER-CONCERN");
    expect(done[1]!.data?.concerns).toContain("accents are lost");
    expect(t.trace()).not.toContain(LINE);
  });
});

describe("a follow-up round", () => {
  // scenario: the-coder-can-report-a-conflict-with-the-design/follow-up-round
  it("ignores a CONFLICT line and reviews as usual", async () => {
    const w = await world();
    expect(await main(["run", "add a slugify helper"], w.env())).toBe(0);
    const store = new RunStore(join(await factoryDir(w.repo), "runs"));
    const id = store.list().at(-1)!;
    const run = store.load(id);
    expect(run).toMatchObject({ state: "done", pullRequestUrl: "https://example.test/pr/1" });
    const log = new EventLog(runFiles(store, id).events, id, { factory: "0.0.0" });

    const reviews: string[] = [];
    let coded = 0;
    const base = w.env();
    const done = (harness: "claude" | "codex", output: string): StepResult => ({ ok: true, output, exitCode: 0, timedOut: false, sessionRef: { harness, sessionId: `round${reviews.length}${coded}` }, costUsd: 0.01, durationMs: 1, harnessVersion: "stub-1" });
    const adapters = {
      claude: {
        ...base.adapters!.claude!,
        run: async (req: StepRequest) => {
          if (req.system.includes(coreLayer("reviewer.triage" as PromptKey))) {
            return done("claude", JSON.stringify({ comments: [{ id: "IC_one", decision: "fix", kind: "other", request: "Give f1 a descriptive local name.", explanation: "asked for" }] }));
          }
          reviews.push(req.prompt);
          return done("claude", reviews.length === 1 ? reject(CONTESTED) : APPROVE);
        },
      },
      codex: {
        ...base.adapters!.codex!,
        run: async (req: StepRequest) => {
          if (++coded > 1) return done("codex", REPORT);
          const lib = join(req.cwd, "lib.js");
          expect(existsSync(lib)).toBe(true);
          writeFileSync(lib, `${readFileSync(lib, "utf8")}// renamed\n`);
          return done("codex", "implemented");
        },
      },
    };
    const comment: PullRequestComment = { id: "IC_one", body: "please rename it", url: "https://example.test/pr/1#c", createdAt: "2026-01-01T00:00:00Z", author: { login: "someone", bot: false } };
    const prClient: PullRequestClient = { ...base.prClient!, facts: async () => ({ state: "open", mergeable: "mergeable", threads: [], reviews: [], comments: [comment] }) };

    startFollowUp(store, id, { maxRounds: 3, log });
    expect(await main(["resume", id], w.env({ adapters, prClient }))).toBe(0);

    const after = store.load(id);
    expect(after.state).toBe("done");
    expect(coded).toBe(2);
    expect(reviews).toHaveLength(2);
    expect(reviews.filter(isReconsider)).toEqual([]);
    expect(after.conflicts ?? []).toEqual([]);
    expect(after.conflict).toBeUndefined();
    const design = readFileSync(join(changeDir(after.workspace!.path, "add-slugify"), "design.md"), "utf8");
    expect(reportedLine(REPORT, design)).toBe(LINE); // the same reply would count in a plan task
  });
});
