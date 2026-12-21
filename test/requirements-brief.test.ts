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
import { parsePlanDir } from "../src/planning/format.js";

const OPENSPEC = "test/fixtures/plans/openspec-style/add-slugify";
const BRIEF_TEXT = "Type: feature. For API clients. Outcome: stable slugs. Non-goals: unicode transliteration.";

function copy(src: string): string {
  const dir = join(mkdtempSync(join(tmpdir(), "plan-")), "change");
  cpSync(src, dir, { recursive: true });
  return dir;
}
function withBrief(): string {
  const dir = copy(OPENSPEC);
  const file = join(dir, "proposal.md");
  const text = readFileSync(file, "utf8").replace("## What Changes", `## Requirements Brief\n\n${BRIEF_TEXT}\n\n## What Changes`);
  writeFileSync(file, text);
  return dir;
}

describe("requirements brief", () => {
  it("scenario: requirements-brief-in-the-plan/plan-with-a-brief", () => {
    const { plan, problems } = parsePlanDir(withBrief());
    expect(problems).toEqual([]);
    expect(plan!.brief).toContain(BRIEF_TEXT);
    const summary = summarizePlan(plan!);
    expect(summary).toContain("Requirements Brief");
    expect(summary).toContain(BRIEF_TEXT);
    // shown after the purpose and before the requirements count
    expect(summary.indexOf(plan!.purpose)).toBeLessThan(summary.indexOf(BRIEF_TEXT));
    expect(summary.indexOf(BRIEF_TEXT)).toBeLessThan(summary.indexOf("requirement(s)"));
  });

  it("scenario: requirements-brief-in-the-plan/plan-without-a-brief", () => {
    const { plan, problems } = parsePlanDir(copy(OPENSPEC));
    expect(problems).toEqual([]);
    expect(plan).toBeDefined();
    expect(plan!.brief).toBeUndefined();
    expect(summarizePlan(plan!)).not.toContain("Requirements Brief");
    // the section is recognised when present, and its absence changes nothing else
    const briefed = parsePlanDir(withBrief()).plan!;
    expect(briefed.brief).toBeDefined();
    expect(briefed.requirements).toEqual(plan!.requirements);
    expect(briefed.purpose).toBe(plan!.purpose);
  });
});
