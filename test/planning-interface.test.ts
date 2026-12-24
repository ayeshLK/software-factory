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
import { planContext } from "../src/pipeline/prompts.js";
import { parsePlanDir } from "../src/planning/format.js";
import { coreLayer } from "../src/prompts/core.js";

const OPENSPEC = "test/fixtures/plans/openspec-style/add-slugify";

/** The fixture plan with its task lines replaced. */
function parse(...lines: string[]) {
  const dir = join(mkdtempSync(join(tmpdir(), "plan-")), "change");
  cpSync(OPENSPEC, dir, { recursive: true });
  writeFileSync(join(dir, "tasks.md"), `# Tasks\n\n${lines.join("\n")}\n`);
  return parsePlanDir(dir);
}

describe("task interfaces", () => {
  // scenario: tasks-can-declare-an-interface/interface-marker
  it("records the path and exports of an interface marker", () => {
    const { plan, problems } = parse("- [ ] 1 Add slug (interface: src/slug.ts exports slugify, truncate)");
    expect(problems).toEqual([]);
    expect(plan!.tasks[0]!.interface).toEqual([{ path: "src/slug.ts", exports: ["slugify", "truncate"] }]);
    expect(plan!.tasks[0]!.description).toBe("Add slug");
  });

  // scenario: tasks-can-declare-an-interface/two-files
  it("records two files separated by a semicolon, in order", () => {
    const { plan } = parse("- [ ] 1 Add both (interface: src/a.ts exports a; src/b.ts exports b, c)");
    expect(plan!.tasks[0]!.interface).toEqual([{ path: "src/a.ts", exports: ["a"] }, { path: "src/b.ts", exports: ["b", "c"] }]);
  });

  // scenario: tasks-can-declare-an-interface/marker-with-other-markers
  it("reads an interface marker with depends and covers markers in any order", () => {
    const covers = "(covers: slugify-text/punctuation-and-case)";
    const { plan, problems } = parse(
      "- [ ] 1 First",
      `- [ ] 2 Second (interface: src/a.ts exports a) ${covers} (depends: 1)`,
      `- [ ] 3 Third (depends: 1) (interface: src/b.ts exports b) ${covers}`,
    );
    expect(problems).toEqual([]);
    for (const i of [1, 2]) {
      expect(plan!.tasks[i]!.covers).toEqual(["slugify-text/punctuation-and-case"]);
      expect(plan!.tasks[i]!.dependsOn).toEqual(["1"]);
    }
    expect(plan!.tasks.slice(1).map((t) => t.interface[0]!.path)).toEqual(["src/a.ts", "src/b.ts"]);
    expect(plan!.tasks.slice(1).map((t) => t.description)).toEqual(["Second", "Third"]);
  });

  // scenario: tasks-can-declare-an-interface/no-marker
  it("records no interface for a task without a marker", () => {
    expect(parse("- [ ] 1 Plain task").plan!.tasks[0]!.interface).toEqual([]);
  });

  // scenario: tasks-can-declare-an-interface/malformed-marker
  it.each([
    ["an entry without a path", "(interface: exports slugify)"],
    ["an entry without an export", "(interface: src/slug.ts exports)"],
    ["an entry that is only a path", "(interface: src/slug.ts)"],
    ["an empty marker", "(interface:)"],
  ])("rejects %s and names the task", (_name, marker) => {
    const { plan, problems } = parse(`- [ ] 1.1 Add slug ${marker}`);
    expect(plan).toBeUndefined();
    expect(problems.join("\n")).toMatch(/task 1\.1 has an unreadable interface entry/);
  });

  // scenario: tasks-can-declare-an-interface/malformed-marker
  it("rejects an interface marker on a verification-only task", () => {
    const { plan, problems } = parse("- [ ] 1.1 Run the checks (verify-only) (interface: src/a.ts exports a)");
    expect(plan).toBeUndefined();
    expect(problems.join("\n")).toMatch(/verification-only task 1\.1 must remove its \(interface: \.\.\.\) marker/);
  });

  it("shows a task's interface at the plan gate and in the role input", () => {
    const { plan } = parse("- [ ] 1 Add slug (interface: src/slug.ts exports slugify) (covers: slugify-text)");
    expect(summarizePlan(plan!)).toContain("Interface src/slug.ts exports slugify");
    expect(planContext(plan!, plan!.tasks[0]!)).toContain("INTERFACE (use exactly these paths and names):\n  src/slug.ts exports slugify");
    expect(planContext(plan!, parse("- [ ] 1 Plain").plan!.tasks[0]!)).not.toContain("INTERFACE");
  });

  // scenario: planners-are-told-when-to-declare-an-interface/interface-guidance-in-the-core-layer
  it("tells both planners about the marker in the core layer", () => {
    for (const role of ["planner.openspec", "planner.builtin"] as const) {
      expect(coreLayer(role)).toContain("(interface: <path> exports <name>");
      expect(coreLayer(role)).toContain("a task without the marker is built one step after another");
    }
  });
});
