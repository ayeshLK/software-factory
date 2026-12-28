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
import { parsePlanDir } from "../src/planning/format.js";

/** The fixture plan with its task lines replaced. */
function parse(...lines: string[]) {
  const dir = join(mkdtempSync(join(tmpdir(), "plan-")), "change");
  cpSync("test/fixtures/plans/openspec-style/add-slugify", dir, { recursive: true });
  writeFileSync(join(dir, "tasks.md"), `# Tasks\n\n${lines.join("\n")}\n`);
  return parsePlanDir(dir);
}

describe("task ids", () => {
  // scenario: a-task-id-holds-no-path-separator/slash, a-task-id-holds-no-path-separator/backslash
  it.each(["api/1", "api\\1"])("rejects the id %s and names the task", (id) => {
    const { plan, problems } = parse(`- [ ] ${id} Add the endpoint`);
    expect(plan).toBeUndefined();
    expect(problems.join("\n")).toContain(`task ${id} has a "/" or "\\" in its id`);
  });

  // scenario: a-task-id-holds-no-path-separator/scenario-ids
  it("still accepts scenario ids, which use a slash", () => {
    const { plan, problems } = parse("- [ ] 1.1 Add slugify (covers: slugify-text/punctuation-and-case)");
    expect(problems).toEqual([]);
    expect(plan!.tasks[0]!.covers).toEqual(["slugify-text/punctuation-and-case"]);
  });
});
