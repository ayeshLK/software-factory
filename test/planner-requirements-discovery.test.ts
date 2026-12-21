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

import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { assemble } from "../src/prompts/assemble.js";
import { builtInPromptSet, loadPromptSet } from "../src/prompts/load.js";

const PLANNERS = ["planner.openspec", "planner.builtin"] as const;
const dir = () => mkdtempSync(join(tmpdir(), "reqdisc-"));
const NO_USER = dir();
const core = (key: (typeof PLANNERS)[number], mode: "interactive" | "headless", set = builtInPromptSet()) =>
  assemble(set, key, { runInput: "x", mode }).layers[0]!.text;
const projectFile = (name: string, text: string) => {
  const d = dir();
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, name), text);
  return d;
};

describe("requirements discovery in the interactive core", () => {
  // scenario: requirements-discovery-before-writing-the-plan/core-rules-in-the-interactive-prompt
  it("requires classification, a brief and explicit confirmation before writing under openspec/", () => {
    for (const key of PLANNERS) {
      const text = core(key, "interactive");
      expect(text, key).toMatch(/feature/i);
      expect(text, key).toMatch(/improvement/i);
      expect(text, key).toMatch(/bug fix/i);
      expect(text, key).toMatch(/classif/i);
      expect(text, key).toContain("Requirements Brief");
      expect(text, key).toMatch(/explicit(ly)? confirm/i);
      expect(text, key).toMatch(/(nothing|not write|never write|do not write)[^.]*openspec\//i);
      expect(text, key).toMatch(/read-only/i);
      expect(text, key).toContain("## Requirements Brief");
      expect(text, key).toContain("proposal.md");
    }
  });

  // scenario: requirements-discovery-before-writing-the-plan/core-rules-survive-role-overrides
  it("keeps the confirm-before-writing rule when a project file appends to or replaces the role layer", () => {
    for (const key of PLANNERS) {
      const baseline = core(key, "interactive");
      const appended = loadPromptSet({ userDir: NO_USER, projectDir: projectFile(`${key}.md`, "Be brief.") });
      const replaced = loadPromptSet({
        userDir: NO_USER,
        projectDir: projectFile(`${key}.md`, "---\nmode: replace\n---\nMy own planner."),
        allowReplace: true,
      });
      for (const set of [appended, replaced]) {
        const text = core(key, "interactive", set);
        expect(text, key).toBe(baseline);
        expect(text, key).toMatch(/explicit(ly)? confirm/i);
        expect(text, key).toContain("Requirements Brief");
      }
    }
  });
});

describe("headless planner prompt", () => {
  // scenario: requirements-discovery-before-writing-the-plan/headless-prompt-does-not-converse
  it("forbids questions, requires classification and a brief marked as assumed", () => {
    for (const key of PLANNERS) {
      const text = core(key, "headless");
      expect(text, key).toMatch(/(do not|never|must not|forbidden)[^.]*ask/i);
      expect(text, key).toMatch(/classif/i);
      expect(text, key).toMatch(/bug fix/i);
      expect(text, key).toContain("Requirements Brief");
      expect(text, key).toMatch(/assum/i);
      expect(text, key).not.toMatch(/explicit(ly)? confirm/i);
      expect(text, key).not.toContain("one focused question at a time");
    }
  });
});
