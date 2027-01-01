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

// The planners are told, in the core layer, what a plan for destructive work must settle.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { assemble } from "../src/prompts/assemble.js";
import { PROMPT_KEYS } from "../src/prompts/core.js";
import { builtInPromptSet, loadPromptSet } from "../src/prompts/load.js";

const PLANNERS = ["planner.openspec", "planner.builtin"] as const;
const MODES = ["interactive", "headless"] as const;
type Planner = (typeof PLANNERS)[number];
type Mode = (typeof MODES)[number];

const made: string[] = [];
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/** A temporary prompt directory, holding one file when a name is given. */
function promptDir(name?: string, text = ""): string {
  const dir = mkdtempSync(join(tmpdir(), "destructive-prompt-"));
  made.push(dir);
  if (name) writeFileSync(join(dir, name), text);
  return dir;
}

const coreOf = (role: Planner, mode: Mode, set = builtInPromptSet()) => assemble(set, role, { runInput: "", mode }).layers[0]!.text;

/** The sentences of a prompt, so that a check can require several key terms to be said together. */
const sentences = (text: string) =>
  text
    .split(/\n(?=\s*(?:[-*#]|\d+\.|\n))/)
    .flatMap((block) => block.replace(/\s+/g, " ").split(/(?<=[.!?])\s+/));

/** Passes when one sentence of the text matches every term. */
function expectSentence(text: string, terms: RegExp[], at: string) {
  const found = sentences(text).some((s) => terms.every((term) => term.test(s)));
  expect(found, `${at}: no sentence matches ${terms.join(" and ")}`).toBe(true);
}

const eachPlanner = (check: (core: string, at: string) => void, modes: readonly Mode[] = MODES) => {
  for (const role of PLANNERS) {
    for (const mode of modes) check(coreOf(role, mode), `${role}/${mode}`);
  }
};

/** The key terms of the whole rule. */
function expectWholeRule(core: string, at: string) {
  expectSentence(core, [/delet/i, /overwrit/i, /work or data/i], at);
  expectSentence(core, [/location/i, /\bowns\b/i, /never/i, /name/i], at);
  expectSentence(core, [/recover/i, /cannot/i], at);
  expectSentence(core, [/scenario/i, /left alone/i], at);
  expectSentence(core, [/scenario/i, /uncertain/i, /refused/i, /nothing changes/i], at);
  expectSentence(core, [/tracked source/i], at);
  expectSentence(core, [/add none/i], at);
}

describe("planners are told to settle what a destructive change may remove", () => {
  // scenario: planners-are-told-to-settle-what-a-destructive-change-may-remove/identified-by-location-and-owner
  it("says to state exactly what may be removed, identified by location and owner, never by name alone", () => {
    eachPlanner((core, at) => {
      expectSentence(core, [/delet/i, /overwrit/i, /work or data/i], at);
      expectSentence(core, [/exactly/i, /removed or replaced/i, /location/i, /who or what owns/i, /never/i, /name alone|by its name|name only/i], at);
    });
  });

  // scenario: planners-are-told-to-settle-what-a-destructive-change-may-remove/what-must-be-left-alone
  it("asks for a scenario for what must be left alone", () => {
    eachPlanner((core, at) => expectSentence(core, [/scenario/i, /must be left alone/i], at));
  });

  // scenario: planners-are-told-to-settle-what-a-destructive-change-may-remove/uncertain-identification-is-refused
  it("asks for a scenario where uncertain identification is refused and nothing changes", () => {
    eachPlanner((core, at) => expectSentence(core, [/scenario/i, /identification/i, /uncertain/i, /refused/i, /nothing changes/i], at));
  });

  // scenario: planners-are-told-to-settle-what-a-destructive-change-may-remove/recovery
  it("asks how a person can recover, or a plain statement that they cannot", () => {
    eachPlanner((core, at) => expectSentence(core, [/person/i, /recover/i, /removed or replaced/i, /plainly/i, /cannot/i], at));
  });

  // scenario: planners-are-told-to-settle-what-a-destructive-change-may-remove/replacing-prompt-file
  it("keeps the whole rule unchanged when a project or user prompt file replaces or adds to the role", () => {
    for (const role of PLANNERS) {
      for (const mode of MODES) {
        const baseline = coreOf(role, mode);
        expectWholeRule(baseline, `${role}/${mode}`);
        for (const from of ["project", "user"] as const) {
          for (const kind of ["replace", "append"] as const) {
            const at = `${role}/${mode}/${from}/${kind}`;
            const body = "OWN PLANNER TEXT, with no rule.";
            const dir = promptDir(`${role}.md`, kind === "replace" ? `---\nmode: replace\n---\n${body}` : body);
            const set = loadPromptSet({
              userDir: from === "user" ? dir : promptDir(),
              projectDir: from === "project" ? dir : promptDir(),
              allowReplace: true,
            });
            const built = assemble(set, role, { runInput: "", mode });
            expect(built.layers.slice(1).map((l) => l.text).join("\n"), at).toContain(body);
            expect(built.layers[0]!.text, at).toBe(baseline);
          }
        }
      }
    }
  });
});

describe("the rule for destructive changes is limited to them", () => {
  // scenario: the-rule-for-destructive-changes-is-limited-to-them/nothing-deleted-or-overwritten
  it("says to add none of the items, and not mention them, when nothing is deleted or overwritten", () => {
    eachPlanner((core, at) =>
      expectSentence(core, [/deletes and overwrites nothing|nothing (is )?(deleted|removed)/i, /add none/i, /(do not|don't|nor) mention/i], at),
    );
  });

  // scenario: the-rule-for-destructive-changes-is-limited-to-them/the-project-s-own-source
  it("covers what runs, not edits to the project's own tracked source", () => {
    eachPlanner((core, at) => expectSentence(core, [/when it runs/i, /\bnot\b/i, /edits/i, /own tracked source/i], at));
  });

  // scenario: the-rule-for-destructive-changes-is-limited-to-them/other-roles
  it("is in the planners' core layer and in no other role's", () => {
    // Without this the absence below would hold before the rule exists at all.
    eachPlanner(expectWholeRule);
    const others = PROMPT_KEYS.filter((key) => !key.startsWith("planner."));
    for (const role of ["coder", "tester.verify", "reviewer.review", "publisher"]) expect(others).toContain(role);
    for (const role of others) {
      for (const mode of MODES) {
        const core = assemble(builtInPromptSet(), role, { runInput: "", mode }).layers[0]!.text;
        expect(core, `${role}/${mode}`).not.toMatch(/who or what owns|narrowest|what must be left alone|identification is uncertain/i);
      }
    }
  });
});

describe("planners are told what to do when a removal cannot be settled", () => {
  /** Sentences about removing work or data. */
  const aboutRemoval = (core: string) => sentences(core).filter((s) => /delet|overwrit|removed|\bowns\b|narrowest/i.test(s));

  // scenario: planners-are-told-what-to-do-when-a-removal-cannot-be-settled/interactive-planning
  it("tells an interactive planner to ask the user before the brief, not to choose the narrowest set", () => {
    eachPlanner(
      (core, at) => {
        expectSentence(core, [/cannot tell/i, /removed or replaced/i, /who or what owns/i, /ask the user/i, /before presenting the brief/i], at);
        expect(core, at).not.toMatch(/narrowest/i);
      },
      ["interactive"],
    );
  });

  // scenario: planners-are-told-what-to-do-when-a-removal-cannot-be-settled/headless-planning
  it("tells a headless planner to choose the narrowest certain set and record it, not to ask", () => {
    eachPlanner(
      (core, at) => {
        expectSentence(
          core,
          [/cannot tell/i, /who or what owns/i, /narrowest/i, /certain/i, /everything else left alone/i, /record/i, /## Assumptions/],
          at,
        );
        for (const sentence of aboutRemoval(core)) expect(sentence, at).not.toMatch(/ask the user/i);
      },
      ["headless"],
    );
  });
});
