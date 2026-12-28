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

// The planners are told to write a `## Title` section, in the core layer, in either mode.

import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { assemble } from "../src/prompts/assemble.js";
import { builtInPromptSet, loadPromptSet } from "../src/prompts/load.js";

const PLANNERS = ["planner.openspec", "planner.builtin"] as const;
const NO_USER = mkdtempSync(join(tmpdir(), "title-prompt-user-"));

/** A project prompt directory holding one file, so a test can try to replace or append to a planner's role. */
function projectFile(name: string, text: string): string {
  const dir = mkdtempSync(join(tmpdir(), "title-prompt-"));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), text);
  return dir;
}

describe("planners are told to write a title", () => {
  // scenario: planners-are-told-to-write-a-title/title-guidance-in-the-core-layer
  it("describes the ## Title section, its size limits and its style in the core layer, in both modes", () => {
    for (const role of PLANNERS) {
      for (const mode of ["interactive", "headless"] as const) {
        const core = assemble(builtInPromptSet(), role, { runInput: "", mode }).layers[0]!.text;
        const at = `${role}/${mode}`;
        expect(core, at).toContain("## Title");
        expect(core, at).toContain("4 to 8 words");
        expect(core, at).toContain("60 characters");
        expect(core, at).toMatch(/outcome/i);
        expect(core, at).toMatch(/verb/i);
        expect(core, at).toMatch(/sentence case/i);
        expect(core, at).toMatch(/full stop/i);
        expect(core, at).toMatch(/file paths?/i);
        expect(core, at).toMatch(/run ids?/i);
      }
    }
  });

  // scenario: planners-are-told-to-write-a-title/title-guidance-in-the-core-layer
  it("keeps the title guidance when a project file appends to or replaces a planner's role, in both modes", () => {
    for (const role of PLANNERS) {
      for (const mode of ["interactive", "headless"] as const) {
        const at = `${role}/${mode}`;
        const core = (set: ReturnType<typeof builtInPromptSet>) => assemble(set, role, { runInput: "", mode }).layers[0]!.text;
        const baseline = core(builtInPromptSet());
        const appended = loadPromptSet({ userDir: NO_USER, projectDir: projectFile(`${role}.md`, "Be brief.") });
        const replaced = loadPromptSet({
          userDir: NO_USER,
          projectDir: projectFile(`${role}.md`, "---\nmode: replace\n---\nMy own planner, with no title rule."),
          allowReplace: true,
        });
        for (const set of [appended, replaced]) {
          const text = core(set);
          expect(text, at).toBe(baseline);
          expect(text, at).toContain("## Title");
          expect(text, at).toContain("4 to 8 words");
          expect(text, at).toContain("60 characters");
        }
      }
    }
  });
});
