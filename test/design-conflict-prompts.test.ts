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
import { main } from "../src/cli.js";
import { assemble } from "../src/prompts/assemble.js";
import { coreLayer, PROMPT_KEYS, type PromptKey } from "../src/prompts/core.js";
import { builtInPromptSet, loadPromptSet } from "../src/prompts/load.js";
import { world } from "./support/e2e.js";

const RECONSIDER = "reviewer.reconsider" as PromptKey;
const REPORT = 'CONFLICT: design.md, "<line>"';

/** A prompt set in which a project file replaces the role prompt of `key`. */
function replaced(key: string, body: string) {
  const projectDir = mkdtempSync(join(tmpdir(), "prompts-project-"));
  mkdirSync(projectDir, { recursive: true });
  writeFileSync(join(projectDir, `${key}.md`), `---\nmode: replace\n---\n${body}`);
  return loadPromptSet({ userDir: mkdtempSync(join(tmpdir(), "prompts-user-")), projectDir, allowReplace: true });
}

describe("the coder is told how to report a conflict", () => {
  // scenario: the-coder-is-told-how-to-report-a-conflict/plan-task
  it("gives the form of the report in the core layer of a plan task", () => {
    const core = assemble(builtInPromptSet(), "coder", { runInput: "" }).layers[0]!.text;
    expect(core).toContain(REPORT);
    expect(core).toMatch(/review comment/i);
    expect(core).toMatch(/contradicts/i);
    expect(core).toMatch(/whole line/i);
    expect(core).toMatch(/exactly/i);
    expect(core).toMatch(/leaves? the code (as it is|unchanged)|(change|edit|modify) no code|(do not|don't) (change|edit|modify|touch) (the |any )?code|without (changing|editing) (the |any )?code/i);
  });

  // scenario: the-coder-is-told-how-to-report-a-conflict/plan-task
  it("keeps the report in the core layer when a prompt file replaces the role prompt", () => {
    for (const harness of ["claude", "codex"] as const) {
      const built = assemble(replaced("coder", "Own coder. {{verification_commands}}"), "coder", { harness, runInput: "" });
      expect(built.layers[1]!.text).toContain("Own coder.");
      expect(built.layers[0]!.text).toContain(REPORT);
    }
  });

  // scenario: the-coder-is-told-how-to-report-a-conflict/follow-up-round
  it("leaves the report out of a follow-up round's system prompt, and only there", () => {
    // Without this the absence below would hold before the report exists at all.
    expect(coreLayer("coder")).toContain(REPORT);
    for (const testsFirst of [false, true]) {
      const system = assemble(builtInPromptSet(), "coder", { runInput: "", followUp: { testsFirst } }).system;
      expect(system, `testsFirst: ${testsFirst}`).not.toContain("CONFLICT");
    }
  });
});

describe("the reviewer has a reconsider phase", () => {
  // scenario: the-reviewer-has-a-reconsider-phase/reconsider-prompt
  it("names both answers and the reply's form in the core layer", () => {
    expect(PROMPT_KEYS).toContain(RECONSIDER);
    const core = assemble(builtInPromptSet(), RECONSIDER, { runInput: "" }).layers[0]!.text;
    expect(core).toContain('"approve": true|false');
    expect(core).toMatch(/"conflict"\s*:\s*"withdrawn"\s*\|\s*"insisted"/);
    expect(core).toMatch(/"request"\s*:\s*"<the contested change>"/);
    expect(core).toContain('"tests"');
    expect(core).toContain('"concerns"');
  });

  // scenario: the-reviewer-has-a-reconsider-phase/reconsider-prompt
  it("says when to withdraw, when to insist, and to keep other reasons apart", () => {
    const core = coreLayer(RECONSIDER);
    expect(core).toMatch(/withdraw[\s\S]{0,300}contradict|contradict[\s\S]{0,300}withdraw/i);
    expect(core).toMatch(/insist[\s\S]{0,200}(only (when|if)|cannot be accepted)|only[\s\S]{0,100}insist/i);
    expect(core).toMatch(/cannot be accepted without/i);
    expect(core).toMatch(/(other|else)[\s\S]{0,200}(apart|separate|not in "request")|(apart|separate)[\s\S]{0,200}(other|contested)/i);
  });

  // scenario: the-reviewer-has-a-reconsider-phase/reconsider-prompt
  it("keeps the review phase's reasons for rejecting", () => {
    const review = coreLayer("reviewer.review");
    const reconsider = coreLayer(RECONSIDER);
    for (const reason of [/reject ONLY when/i, /a defect or a security problem/, /does not name/, /departs from a design decision/, /accepted risks are binding/, /the scenario wins/, /Only the tester writes tests/]) {
      expect(review).toMatch(reason);
      expect(reconsider).toMatch(reason);
    }
  });

  // scenario: the-reviewer-has-a-reconsider-phase/reconsider-prompt
  it("keeps the core layer when a prompt file replaces the role prompt", () => {
    const built = assemble(replaced(RECONSIDER, "Own reconsider."), RECONSIDER, { runInput: "" });
    expect(built.layers[1]!.text).toContain("Own reconsider.");
    expect(built.layers[1]!.source).not.toBe("assets/prompts/reviewer.reconsider.md");
    expect(built.layers[0]!.text).toBe(assemble(builtInPromptSet(), RECONSIDER, { runInput: "" }).layers[0]!.text);
    expect(built.layers[0]!.text).toMatch(/"conflict"\s*:\s*"withdrawn"\s*\|\s*"insisted"/);
  });

  // scenario: the-reviewer-has-a-reconsider-phase/shown-to-a-person
  it("prints the assembled prompt for prompts show reviewer.reconsider", async () => {
    const w = await world();
    expect(await main(["prompts", "show", "reviewer.reconsider"], w.env())).toBe(0);
    const out = w.stdout();
    expect(out).toContain(coreLayer(RECONSIDER));
    expect(out).toContain("assets/prompts/reviewer.reconsider.md");
    const built = assemble(builtInPromptSet(), RECONSIDER, { runInput: "", mode: "headless" });
    expect(built.layers[1]!.text.trim()).not.toBe("");
    expect(out).toContain(built.layers[1]!.text);
  });
});
