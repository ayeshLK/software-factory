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

import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { summarizePlan } from "../src/approval/plan-gate.js";
import { planContext } from "../src/pipeline/prompts.js";
import { coreLayer } from "../src/prompts/core.js";
import { parsePlanDir, planContentHash, slug } from "../src/planning/format.js";
import { changedTaskStates, markTaskDone, parseTasks, readTasks, taskStates } from "../src/planning/tasks.js";
import { assertConformsToPlanContract } from "./support/conformance.js";

const OPENSPEC = "test/fixtures/plans/openspec-style/add-slugify";
const BUILTIN = "test/fixtures/plans/builtin-style/add-greeter";

function copy(src: string, name = "change"): string {
  const dir = join(mkdtempSync(join(tmpdir(), "plan-")), name);
  cpSync(src, dir, { recursive: true });
  return dir;
}
function edit(dir: string, file: string, fn: (text: string) => string): void {
  writeFileSync(join(dir, file), fn(readFileSync(join(dir, file), "utf8")));
}

describe("plan parsing", () => {
  it("reads an OpenSpec-style plan into the contract, with derived ids", () => {
    const { plan, problems } = parsePlanDir(OPENSPEC);
    expect(problems).toEqual([]);
    expect(plan).toMatchObject({ name: "add-slugify", risk: "low" });
    expect(plan!.requirements.map((r) => r.id)).toEqual(["slugify-text", "truncate-by-words"]); // REMOVED section ignored
    expect(plan!.requirements[0]!.scenarios.map((s) => s.id)).toEqual(["slugify-text/punctuation-and-case", "slugify-text/surrounding-separators"]);
    expect(plan!.requirements[1]!.scenarios[0]).toMatchObject({ when: "the text \"one two three four\"; truncate_words is called with a limit of 2", then: "it returns \"one two...\"" });
    expect(plan!.verificationCommands).toEqual([{ name: "test", command: "python3 -m pytest -q" }, { name: "lint", command: "python3 -m compileall -q ." }]);
    expect(plan!.assumptions).toEqual(["Python 3 with pytest available.", "Slugs are ASCII only."]);
  });

  it("reads a built-in-style plan with no delta headers", () => {
    const { plan } = parsePlanDir(BUILTIN);
    expect(plan).toMatchObject({ name: "add-greeter", risk: "medium" });
    expect(plan!.tasks.map((t) => t.id)).toEqual(["1", "2"]);
  });

  it("names the requirement that has no scenario", () => {
    const dir = copy(OPENSPEC);
    edit(dir, "specs/text-utils/spec.md", (t) => t.replace(/#### Scenario: Invalid limit[\s\S]*?(?=## REMOVED)/, "").replace(/#### Scenario: Text longer than the limit[\s\S]*?(?=\n#### Scenario: Invalid|\n## REMOVED)/, ""));
    const { plan, problems } = parsePlanDir(dir);
    expect(plan).toBeUndefined();
    expect(problems.join("\n")).toContain('requirement "Truncate by words"');
    expect(problems.join("\n")).toContain("has no scenario");
  });

  it("names a scenario that is missing its THEN step", () => {
    const dir = copy(OPENSPEC);
    edit(dir, "specs/text-utils/spec.md", (t) => t.replace('- **THEN** it returns "hi"\n', ""));
    expect(parsePlanDir(dir).problems.join("\n")).toContain('scenario "Surrounding separators" of requirement "Slugify text": missing THEN');
  });

  it("names a missing risk and missing verification commands", () => {
    const noRisk = copy(OPENSPEC);
    edit(noRisk, "design.md", (t) => t.replace(/## Risk[\s\S]*?(?=## Verification)/, ""));
    expect(parsePlanDir(noRisk).problems.join("\n")).toContain("missing '## Risk'");
    const noVerify = copy(OPENSPEC);
    edit(noVerify, "design.md", (t) => t.replace(/## Verification[\s\S]*?(?=## Assumptions)/, ""));
    expect(parsePlanDir(noVerify).problems.join("\n")).toContain("missing '## Verification'");
  });

  it("reports a missing purpose, missing tasks and duplicate requirement names", () => {
    const dir = copy(OPENSPEC);
    edit(dir, "proposal.md", (t) => t.replace(/## Why[\s\S]*?(?=## What)/, ""));
    edit(dir, "tasks.md", () => "# Tasks\n");
    const problems = parsePlanDir(dir).problems.join("\n");
    expect(problems).toContain("'## Why'");
    expect(problems).toContain("no tasks found");
    const dup = copy(OPENSPEC);
    edit(dup, "specs/text-utils/spec.md", (t) => t.replace("Truncate by words", "Slugify text"));
    expect(parsePlanDir(dup).problems.join("\n")).toContain("duplicate requirements id: slugify-text");
  });

  it("slugs names predictably", () => {
    expect(slug("Slugify  text!")).toBe("slugify-text");
    expect(slug("  --A/B--")).toBe("a-b");
  });
});

describe("tasks", () => {
  it("depends on the previous task by default, and honors explicit dependencies", () => {
    const tasks = readTasks(join(OPENSPEC, "tasks.md"));
    expect(tasks.map((t) => [t.id, t.dependsOn])).toEqual([["1.1", []], ["1.2", []], ["1.3", ["1.1", "1.2"]]]);
    expect(tasks[1]!.description).toBe("Implement truncate_words and verify its scenarios pass in pytest");
    expect(parseTasks("- [ ] 1 a\n- [ ] 2 b\n").map((t) => t.dependsOn)).toEqual([[], ["1"]]);
  });

  it("reads the (verify-only) marker, with or without a depends marker, and leaves other tasks ordinary", () => {
    const tasks = parseTasks([
      "- [ ] 1 Add the thing and verify it with a test",
      "- [ ] 2 Run the project's checks (verify-only)",
      "- [ ] 3 Check the docs build (depends: none) (verify-only)",
      "- [ ] 4 Check the links (verify-only) (depends: 1, 2)",
    ].join("\n"));
    expect(tasks.map((t) => [t.id, t.verifyOnly])).toEqual([["1", false], ["2", true], ["3", true], ["4", true]]);
    expect(tasks.map((t) => t.description)).toEqual(["Add the thing and verify it with a test", "Run the project's checks", "Check the docs build", "Check the links"]);
    expect(tasks.map((t) => t.dependsOn)).toEqual([[], ["1"], [], ["1", "2"]]);
  });

  it("carries verify-only into the plan, marks it at the plan gate, and tells planners when to use it", () => {
    const dir = copy(OPENSPEC);
    edit(dir, "tasks.md", (t) => `${t.trimEnd()}\n- [ ] 1.4 Confirm the project's checks pass (verify-only)\n`);
    const { plan, problems } = parsePlanDir(dir);
    expect(problems).toEqual([]);
    expect(plan!.tasks.map((t) => t.verifyOnly)).toEqual([false, false, false, true]);
    const lines = summarizePlan(plan!).split("\n");
    expect(lines.find((l) => l.includes("1.4"))).toContain("[verify-only");
    expect(lines.find((l) => l.includes("1.1"))).not.toContain("verify-only");
    for (const role of ["planner.openspec", "planner.builtin"] as const) {
      expect(coreLayer(role)).toContain("(verify-only)");
      expect(coreLayer(role)).toContain("Do not add a final task that only runs the project's checks");
    }
  });

  // scenario: planning/plan-removes-a-requirement, planning/plan-removes-nothing, planning/roles-see-what-is-removed
  it("keeps the requirements a plan removes, and shows them to the roles only when there are some", () => {
    const withRemoved = parsePlanDir(OPENSPEC).plan!;
    expect(withRemoved.removed).toEqual([{ name: "Legacy slug helper", reason: "Replaced by slugify." }]);
    const context = planContext(withRemoved, withRemoved.tasks[0]!);
    expect(context).toContain("REQUIREMENTS THIS PLAN REMOVES");
    expect(context).toContain("- Legacy slug helper: Replaced by slugify.");
    expect(context.indexOf("REQUIREMENTS THIS PLAN REMOVES")).toBeGreaterThan(context.indexOf("REQUIREMENTS AND SCENARIOS"));
    const none = parsePlanDir(BUILTIN).plan!;
    expect(none.removed).toEqual([]);
    expect(planContext(none, none.tasks[0]!)).not.toContain("REMOVES");
  });

  it("lets only the factory tick a task, and refuses a task that is not pending", () => {
    const dir = copy(OPENSPEC);
    const file = join(dir, "tasks.md");
    markTaskDone(file, "1.1");
    expect(taskStates(file).get("1.1")).toBe(true);
    expect(() => markTaskDone(file, "1.1")).toThrow(/not pending/);
    expect(() => markTaskDone(file, "9.9")).toThrow(/not found/);
  });

  it("detects a checkbox changed by an agent step", () => {
    const dir = copy(OPENSPEC);
    const file = join(dir, "tasks.md");
    const before = taskStates(file);
    edit(dir, "tasks.md", (t) => t.replace("- [ ] 1.2", "- [x] 1.2")); // an agent marks its own homework
    expect(changedTaskStates(before, taskStates(file))).toEqual(["1.2"]);
    expect(changedTaskStates(before, before)).toEqual([]);
  });

  it("keeps the content hash stable when the factory ticks tasks, and changes it for any other edit", () => {
    const dir = copy(OPENSPEC);
    const h = planContentHash(dir);
    markTaskDone(join(dir, "tasks.md"), "1.1");
    expect(planContentHash(dir)).toBe(h);
    edit(dir, "design.md", (t) => t.replace("low - ", "high - "));
    expect(planContentHash(dir)).not.toBe(h);
  });
});

describe("planner conformance", () => {
  it("accepts a plan in the OpenSpec planner's style", () => assertConformsToPlanContract(OPENSPEC));
  it("accepts a plan in the built-in planner's style", () => assertConformsToPlanContract(BUILTIN));
});
