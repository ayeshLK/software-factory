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
import { assemble } from "../src/prompts/assemble.js";
import { builtInPromptSet } from "../src/prompts/load.js";

const KEYS = ["planner.builtin", "planner.openspec"] as const;

function roleLayer(key: (typeof KEYS)[number]): string {
  const a = assemble(builtInPromptSet(), key, { runInput: "x", mode: "interactive" });
  return a.layers.find((l) => l.name === "role")!.text;
}

describe("elicitation guidance for the planner", () => {
  for (const key of KEYS) {
    describe(key, () => {
      // scenario: elicitation-guidance-for-the-planner/elicitation-guidance-in-the-role-prompts
      it("names the bug-fix questions", () => {
        const t = roleLayer(key);
        expect(t).toMatch(/reproduc/i);
        expect(t).toMatch(/expected/i);
        expect(t).toMatch(/actual/i);
        expect(t).toMatch(/regression/i);
      });

      // scenario: elicitation-guidance-for-the-planner/elicitation-guidance-in-the-role-prompts
      it("names the feature questions", () => {
        const t = roleLayer(key);
        expect(t).toMatch(/who (it|this|the feature) is for/i);
        expect(t).toMatch(/outcome/i);
        expect(t).toMatch(/non-goals?/i);
      });

      // scenario: elicitation-guidance-for-the-planner/elicitation-guidance-in-the-role-prompts
      it("names the improvement questions", () => {
        const t = roleLayer(key);
        expect(t).toMatch(/current pain/i);
        expect(t).toMatch(/measured/i);
      });

      // scenario: elicitation-guidance-for-the-planner/elicitation-guidance-in-the-role-prompts
      it("names the general techniques", () => {
        const t = roleLayer(key);
        expect(t).toMatch(/play(ing)? back/i);
        expect(t).toMatch(/recommended default/i);
        expect(t).toMatch(/edge cases/i);
        expect(t).toMatch(/failure modes/i);
        expect(t).toMatch(/problem behind/i);
        expect(t).toMatch(/suggestions?/i);
        expect(t).toMatch(/accept or decline|accept or reject|decline/i);
      });
    });
  }
});
