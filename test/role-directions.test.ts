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

import { cpSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { summarizePlan } from "../src/approval/plan-gate.js";
import { codePrompt, reviewPrompt, supersedePrompt, verifyPrompt } from "../src/pipeline/prompts.js";
import { parsePlanDir } from "../src/planning/format.js";
import { markTaskDone } from "../src/planning/tasks.js";
import { coreLayer } from "../src/prompts/core.js";
import { readAsset } from "../src/platform/assets.js";

const OPENSPEC = "test/fixtures/plans/openspec-style/add-slugify";
const CODER = "Read the limit once (where the step starts).";
const TESTER = "Assert the process receives SIGKILL.";

/** The fixture plan with its task lines replaced. */
function parse(...lines: string[]) {
  const dir = join(mkdtempSync(join(tmpdir(), "plan-")), "change");
  cpSync(OPENSPEC, dir, { recursive: true });
  writeFileSync(join(dir, "tasks.md"), `# Tasks\n\n${lines.join("\n")}\n`);
  return { dir, ...parsePlanDir(dir) };
}
const directed = () => parse("- [ ] 1 Add slug (covers: slugify-text)", `  - [coder] ${CODER}`, `  - [tester] ${TESTER}`, "- [ ] 2 Next");

describe("directions for one role", () => {
  // scenario: tasks-can-carry-directions-for-one-role/directions-recorded-by-role
  it("records each direction under its role and leaves the description alone", () => {
    const { plan, problems } = directed();
    expect(problems).toEqual([]);
    expect(plan!.tasks[0]).toMatchObject({ description: "Add slug", coderNotes: [CODER], testerNotes: [TESTER] });
    expect(plan!.tasks[1]).toMatchObject({ coderNotes: [], testerNotes: [] });
  });

  it("keeps the directions when the factory ticks the task", () => {
    const { dir } = directed();
    markTaskDone(join(dir, "tasks.md"), "1");
    expect(parsePlanDir(dir).plan!.tasks[0]!.testerNotes).toEqual([TESTER]);
  });

  // scenario: tasks-can-carry-directions-for-one-role/unknown-tag
  it("rejects an unknown tag, naming the task and the line", () => {
    const { plan, problems } = parse("- [ ] 1.1 Add slug", "  - [reviewer] be kind");
    expect(plan).toBeUndefined();
    expect(problems.join("\n")).toMatch(/task 1\.1: line 4 has the unknown tag \[reviewer\]/);
  });

  // scenario: tasks-can-carry-directions-for-one-role/direction-that-would-be-lost
  it.each([
    ["is not indented", ["- [coder] do it"]],
    ["is before the first task", []],
    ["follows a new heading, before that section's first task", ["", "## More", "", "  - [coder] do it", "- [ ] 2 Next"]],
    ["wraps with an indent", ["  - [coder] do it", "    and also this"]],
    ["wraps without an indent", ["  - [coder] do it", "and also this"]],
    ["continues after a blank line", ["  - [coder] do it", "", "    and also this"]],
    ["has a nested item", ["  - [coder] do it", "    - and this"]],
    ["is empty", ["  - [tester]"]],
  ])("rejects a tagged line that %s", (name, lines) => {
    const { plan, problems } = lines.length ? parse("- [ ] 1 Add slug", ...lines) : parse("  - [coder] early", "- [ ] 1 Add slug");
    expect(plan, name).toBeUndefined();
    expect(problems.join("\n")).toMatch(/task 1: line \d+/);
  });

  // scenario: tasks-can-carry-directions-for-one-role/ordinary-sub-items
  it("reads untagged sub-items, checkboxes and links as before", () => {
    const { plan, problems } = parse("- [ ] 1 Add slug", "  - [ ] a step", "  - [x] done step", "  - [docs](http://x) link", "  - [coder] do it", "  - plain note", "", "## More", "- [ ] 2 Next");
    expect(problems).toEqual([]);
    expect(plan!.tasks[0]!.coderNotes).toEqual(["do it"]);
  });

  it("reads a bracketed word with a link definition as a link", () => {
    const { plan, problems } = parse("- [ ] 1 Add slug", "  - [docs] for context", "", "[docs]: https://example.test");
    expect(problems).toEqual([]);
    expect(plan!.tasks[0]!.coderNotes).toEqual([]);
  });

  it("reads a definition whose address is on the next line, and a sibling indented one space further", () => {
    const linked = parse("- [ ] 1 Add slug", "  - [docs] for context", "", "[docs]:", "  https://example.test");
    expect(linked.problems).toEqual([]);
    const { plan, problems } = parse("- [ ] 1 Add slug", "  - [coder] one", "   - [tester] two");
    expect(problems).toEqual([]);
    expect(plan!.tasks[0]).toMatchObject({ coderNotes: ["one"], testerNotes: ["two"] });
  });

  // scenario: tasks-can-carry-directions-for-one-role/verification-only-task
  it.each(["coder", "tester"])("rejects a [%s] line on a verification-only task", (role) => {
    const { plan, problems } = parse("- [ ] 1 Run the checks (verify-only)", `  - [${role}] do it`);
    expect(plan).toBeUndefined();
    expect(problems.join("\n")).toMatch(/verification-only task 1 must remove its \[coder\] and \[tester\] lines/);
  });

  // scenario: role-directions-are-visible-at-the-plan-gate/shown-for-approval
  it("shows each direction under its task at the plan gate", () => {
    const summary = summarizePlan(directed().plan!);
    expect(summary).toContain(`[coder] ${CODER}`);
    expect(summary).toContain(`[tester] ${TESTER}`);
  });
});

describe("each agent's input", () => {
  const plan = () => directed().plan!;
  const task = () => plan().tasks[0]!;

  // scenario: each-agent-is-given-only-its-own-role-s-directions/coder-and-tester-inputs
  it("gives the coder and the tester only their own directions", () => {
    const coder = codePrompt(plan(), task(), [], [{ name: "test", command: "t" }]);
    expect(coder).toContain(CODER);
    expect(coder).not.toContain(TESTER);
    for (const input of [verifyPrompt(plan(), task()), supersedePrompt(plan(), task(), ["test/a.js"])]) {
      expect(input).toContain(TESTER);
      expect(input).not.toContain(CODER);
    }
  });

  // scenario: each-agent-is-given-only-its-own-role-s-directions/review-comment-quotes-a-direction
  it("does not pass a quoted tester direction on to the coder", () => {
    const retry = codePrompt(plan(), task(), ["test/a.js"], [], `Not met: "${TESTER}" Also rename it.`);
    expect(retry).not.toContain(TESTER);
    expect(retry).toContain("Also rename it.");
  });

  // scenario: each-agent-is-given-only-its-own-role-s-directions/reviewer-input
  it("gives the reviewer both, labelled", () => {
    const input = reviewPrompt(plan(), task(), "DIFF-TEXT");
    expect(input).toMatch(new RegExp(`DIRECTIONS FOR THE CODER:\\n- ${CODER.replace(/[().]/g, "\\$&")}`));
    expect(input).toMatch(/DIRECTIONS FOR THE TESTER \(its tests must meet each\):\n- Assert the process/);
  });

  // scenario: the-reviewer-is-given-the-plan-s-design/design-in-the-review-input
  it("gives the design to the reviewer and to no one else", () => {
    const design = "## Risk";
    expect(reviewPrompt(plan(), task(), "")).toContain("DESIGN (the plan's design.md):");
    expect(reviewPrompt(plan(), task(), "")).toContain(design);
    for (const input of [codePrompt(plan(), task(), [], []), verifyPrompt(plan(), task())]) expect(input).not.toContain("DESIGN (");
  });
});

describe("core guidance", () => {
  // scenario: planners-are-told-how-to-direct-each-role/guidance-in-the-core-layer
  it("tells both planners how to direct each role", () => {
    for (const key of ["planner.openspec", "planner.builtin"] as const) {
      const core = coreLayer(key);
      expect(core).toContain("- [coder] ...");
      expect(core).toContain("never on a tagged line");
      expect(core).toContain("Write a scenario for every visible behavior your design decides");
    }
  });

  // scenario: the-tester-meets-and-accounts-for-its-directions/tester-told-to-account-for-its-directions
  it("makes the tester's directions binding and asks for the list", () => {
    const core = coreLayer("tester.verify");
    expect(core).toContain("as binding as a scenario");
    expect(core).toContain("the test file and line");
    expect(readAsset("prompts/tester.verify.md")).not.toContain("from its scenarios only");
  });

  // scenario: the-design-binds-the-reviewer/design-guidance-in-the-core-layer, the-reviewer-reports-every-finding-at-once/one-complete-reply
  it("binds the reviewer to the design and asks for every finding at once", () => {
    const core = coreLayer("reviewer.review");
    expect(core).toContain("accepted risks are binding");
    expect(core).toContain("the scenario wins");
    expect(core).toContain("every reason you have to reject in this one reply, most serious first");
  });
});
