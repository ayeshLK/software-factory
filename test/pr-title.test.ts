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
import { checkTitle } from "../scripts/check-pr-title.js";

describe("pull request title check", () => {
  it.each([
    "feat: add resume",
    "fix(cli): handle a closed terminal",
    "feat(planner)!: change the plan format",
    "docs: explain the release steps",
    "chore(deps-dev): bump vitest from 5.1.2 to 5.2.0",
    "chore(master): release 0.1.0",
    "ci(deps): bump the actions group with 3 updates",
    "revert: undo the retry change",
  ])("accepts %s", (t) => expect(checkTitle(t)).toBeNull());

  it.each([
    ["Add resume", "no type"],
    ["feature: add resume", "unknown type"],
    ["feat add resume", "missing colon"],
    ["feat:add resume", "no space after the colon"],
    ["feat: ", "empty description"],
    ["feat(): add resume", "empty scope"],
    ["feat(Bad Scope): add resume", "invalid scope"],
    ["Feat: add resume", "uppercase type"],
    [" feat: add resume", "leading space"],
    ["", "empty title"],
    ["Merge pull request #3 from x/y", "merge title"],
    ["feat: a\nsecond line", "multi-line"],
    [`feat: ${"x".repeat(100)}`, "too long"],
  ])("rejects %j (%s)", (t) => expect(checkTitle(t)).not.toBeNull());

  it("names what is wrong and shows the expected shape", () => {
    expect(checkTitle("Add resume")).toMatch(/feat\(cli\): add resume/);
    expect(checkTitle(`feat: ${"x".repeat(100)}`)).toMatch(/characters/);
  });
});
