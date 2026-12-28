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

// A plan's optional title: how the plan reader takes it from `## Title`, and how the plan gate shows it.

import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { summarizePlan } from "../src/approval/plan-gate.js";
import { parsePlanDir } from "../src/planning/format.js";
import { MAX_TITLE, usableTitle } from "../src/planning/title.js";

const OPENSPEC = "test/fixtures/plans/openspec-style/add-slugify";
// One line of exactly 100 characters, the last of them an emoji (one character, two UTF-16 units).
const AT_LIMIT = "a".repeat(99) + "😀";

/** A copy of the fixture plan whose `## Title` section holds `title`; `undefined` leaves out the section. */
function planWithTitle(title: string | undefined): string {
  const dir = join(mkdtempSync(join(tmpdir(), "plan-title-")), "add-slugify");
  cpSync(OPENSPEC, dir, { recursive: true });
  if (title !== undefined) {
    const file = join(dir, "proposal.md");
    writeFileSync(file, readFileSync(file, "utf8").replace("## Why", `## Title\n\n${title}\n\n## Why`));
  }
  return dir;
}

describe("the title helper", () => {
  it("has a limit of 100 characters", () => {
    expect(MAX_TITLE).toBe(100);
    expect(usableTitle(AT_LIMIT)).toEqual({ title: AT_LIMIT });
    expect(usableTitle("a".repeat(MAX_TITLE + 1))).toMatchObject({ problem: expect.stringContaining("101 characters") });
  });
});

describe("a plan can carry a title", () => {
  // scenario: a-plan-can-carry-a-title/usable-title
  it("carries a usable title exactly as written, from the section between blank lines", () => {
    const { plan, problems } = parsePlanDir(planWithTitle("Remove temporary folders left by tests"));
    expect(problems).toEqual([]);
    expect(plan).toMatchObject({ title: "Remove temporary folders left by tests" });
    expect(usableTitle("Remove temporary folders left by tests")).toEqual({ title: "Remove temporary folders left by tests" });
  });

  // scenario: a-plan-can-carry-a-title/title-at-the-limit
  it("carries a title of exactly 100 characters, emoji included, whole", () => {
    expect([...AT_LIMIT]).toHaveLength(100);
    const { plan, problems } = parsePlanDir(planWithTitle(AT_LIMIT));
    expect(problems).toEqual([]);
    expect(plan).toMatchObject({ title: AT_LIMIT });
  });

  // scenario: a-plan-can-carry-a-title/control-characters-in-the-title
  it("carries the title's text without a terminal colour sequence", () => {
    const { plan, problems } = parsePlanDir(planWithTitle("\u001b[31mFix the build\u001b[0m"));
    expect(problems).toEqual([]);
    expect(plan).toMatchObject({ title: "Fix the build" });
    expect(usableTitle("\u001b[31mFix the build\u001b[0m")).toEqual({ title: "Fix the build" });
  });

  // scenario: a-plan-can-carry-a-title/style-rules-are-not-checked
  it("carries a title with a full stop and two words as written, because style is not checked", () => {
    const { plan, problems } = parsePlanDir(planWithTitle("Fix CI."));
    expect(problems).toEqual([]);
    expect(plan).toMatchObject({ title: "Fix CI." });
  });
});

describe("an unusable title does not fail the plan", () => {
  // scenario: an-unusable-title-does-not-fail-the-plan/no-title
  it("validates an otherwise valid plan with no title section, or an empty one, and carries no title", () => {
    for (const dir of [planWithTitle(undefined), planWithTitle("")]) {
      const { plan, problems } = parsePlanDir(dir);
      expect(problems).toEqual([]);
      expect(plan).toMatchObject({ name: "add-slugify" });
      expect(plan).not.toHaveProperty("title");
    }
  });

  // scenario: an-unusable-title-does-not-fail-the-plan/title-too-long
  it("validates a plan whose title has 101 characters, carries no title, and does not cut it", () => {
    const { plan, problems } = parsePlanDir(planWithTitle("a".repeat(101)));
    expect(problems).toEqual([]);
    expect(plan).toMatchObject({ name: "add-slugify" });
    expect(plan).not.toHaveProperty("title");
  });

  // scenario: an-unusable-title-does-not-fail-the-plan/title-of-two-lines
  it("validates a plan whose title section has two lines, and carries no title", () => {
    const { plan, problems } = parsePlanDir(planWithTitle("Add a slugify helper\nand a test"));
    expect(problems).toEqual([]);
    expect(plan).not.toHaveProperty("title");
  });
});

describe("the title is visible at the plan gate", () => {
  const firstLine = (title: string | undefined) => {
    const { plan } = parsePlanDir(planWithTitle(title));
    return summarizePlan(plan!).split("\n")[0];
  };

  // scenario: the-title-is-visible-at-the-plan-gate/title-shown
  it("opens the summary with the plan's title", () => {
    expect(firstLine("Add a slugify helper")).toBe("Title: Add a slugify helper");
  });

  // scenario: the-title-is-visible-at-the-plan-gate/missing-title-explained
  it("says the plan has no title when it has none", () => {
    expect(firstLine(undefined)).toBe("Title: none (the plan has no title)");
  });

  // scenario: the-title-is-visible-at-the-plan-gate/long-title-explained
  it("says why a title of 101 characters is not used", () => {
    expect(firstLine("a".repeat(101))).toBe("Title: none (the title has 101 characters; the limit is 100)");
  });

  // scenario: the-title-is-visible-at-the-plan-gate/two-lines-explained
  it("says why a title of two lines is not used", () => {
    expect(firstLine("Add a slugify helper\nand a test")).toBe("Title: none (the title has more than one line)");
  });
});

describe("title cleanup removes tabs and rejects line and paragraph separators", () => {
  it("removes embedded tabs before measuring, so 101 characters with one tab is a usable title of 100", () => {
    const raw = `${"a".repeat(60)}\t${"b".repeat(40)}`;
    const cleaned = "a".repeat(60) + "b".repeat(40);
    expect([...raw]).toHaveLength(101);
    expect(usableTitle(raw)).toEqual({ title: cleaned });
    const { plan, problems } = parsePlanDir(planWithTitle(raw));
    expect(problems).toEqual([]);
    expect(plan).toMatchObject({ title: cleaned });
  });

  it("carries no title for a section that holds only tabs and spaces", () => {
    const { plan, problems } = parsePlanDir(planWithTitle("\t \t"));
    expect(problems).toEqual([]);
    expect(plan).not.toHaveProperty("title");
  });

  for (const [separator, name] of [["\u2028", "line separator (U+2028)"], ["\u2029", "paragraph separator (U+2029)"]] as const) {
    it(`does not use a title with an embedded ${name}, and validates the plan without it`, () => {
      const title = `Add a slugify${separator}helper`;
      expect(usableTitle(title)).not.toHaveProperty("title");
      expect(usableTitle(title)).toMatchObject({ problem: expect.any(String) });
      const { plan, problems } = parsePlanDir(planWithTitle(title));
      expect(problems).toEqual([]);
      expect(plan).not.toHaveProperty("title");
      expect(summarizePlan(plan!).split("\n")[0]).toMatch(/^Title: none \(/);
    });
  }
});
