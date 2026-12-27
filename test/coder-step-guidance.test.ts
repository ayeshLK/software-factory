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

// The coder's core prompt layer states the step time limit (budgets.maxStepMs) and the test scope.
// The built-in coder role prompt no longer tells the coder to run the verification commands itself,
// and a replacement prompt file cannot remove the core guidance.

import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { main } from "../src/cli.js";
import type { StepRequest } from "../src/harness/types.js";
import { assemble } from "../src/prompts/assemble.js";
import { builtInPromptSet, loadPromptSet } from "../src/prompts/load.js";
import { showPrompt } from "../src/prompts/show.js";
import { CONFIG, world } from "./support/e2e.js";
import { agents, APPROVE, GOOD_IMPL, GOOD_TEST, setup, write } from "./support/pipeline.js";

const LIMIT = 1200000; // 20 minutes
const limited = { ...CONFIG, budgets: { ...CONFIG.budgets, maxStepMs: LIMIT } };

const dir = () => mkdtempSync(join(tmpdir(), "coder-guidance-"));
function files(base: string, entries: Record<string, string>): string {
  for (const [name, text] of Object.entries(entries)) {
    mkdirSync(join(base, name, ".."), { recursive: true });
    writeFileSync(join(base, name), text);
  }
  return base;
}

/** The same input with `stepLimitMs` added, as the build loop and `prompts show` pass it. */
const withLimit = <T extends object>(input: T, stepLimitMs: number): T => ({ ...input, stepLimitMs }) as T;

describe("the coder is told its time limit", () => {
  // scenario: the-coder-is-told-its-time-limit/limit-in-whole-minutes
  it("states a whole-minute limit in the core layer of a coder step run through runTask", async () => {
    const t = await setup({ maxStepMs: LIMIT });
    const a = agents({ verify: (_n, ws) => write(ws, "test/slugify.test.js", GOOD_TEST), code: (_n, ws) => write(ws, "slug.js", GOOD_IMPL), review: () => APPROVE });
    const systems: string[] = [];
    const coder = {
      ...a.coder,
      adapter: {
        ...a.coder.adapter,
        run: (req: StepRequest) => {
          systems.push(req.system ?? "");
          return a.coder.adapter.run(req);
        },
      },
    };
    await t.go({ ...a, coder });
    expect(systems.length).toBeGreaterThan(0);
    expect(systems[0]).toContain("This step may take at most 20 minutes");
  });

  // scenario: the-coder-is-told-its-time-limit/limit-not-in-whole-minutes
  it("states a limit that is not a whole number of minutes in seconds", () => {
    const built = assemble(builtInPromptSet(), "coder", withLimit({ runInput: "" }, 90000));
    expect(built.layers[0]!.text).toContain("This step may take at most 90 seconds");
  });

  // regression: a limit that is not a whole number of seconds is rounded down to whole seconds, and at least one second
  it("rounds a limit that is not a whole number of seconds down, and shows at least one second", () => {
    const ninety = assemble(builtInPromptSet(), "coder", withLimit({ runInput: "" }, 90500));
    expect(ninety.layers[0]!.text).toContain("This step may take at most 90 seconds");
    expect(ninety.layers[0]!.text).not.toMatch(/at most 90\.5|at most 90500|at most 90 seconds\.\d/);
    expect(showPrompt(builtInPromptSet(), "coder", withLimit({}, 90500))).toContain("This step may take at most 90 seconds");

    const one = assemble(builtInPromptSet(), "coder", withLimit({ runInput: "" }, 1));
    expect(one.layers[0]!.text).toMatch(/This step may take at most 1 second(?!s)/);
    expect(one.layers[0]!.text).not.toContain("at most 0 seconds");
  });

  // scenario: the-coder-is-told-its-time-limit/follow-up-coder-step
  it("states the limit in the core layer of a follow-up coder step", () => {
    for (const extra of [{ followUp: { testsFirst: false } }, { followUp: { testsFirst: true } }] as const) {
      const built = assemble(builtInPromptSet(), "coder", withLimit({ runInput: "", ...extra }, LIMIT) as never);
      expect(built.layers[0]!.text).toContain("This step may take at most 20 minutes");
    }
  });

  // scenario: the-coder-is-told-its-time-limit/prompt-inspection
  it("shows the limit with prompts show coder in a project that sets it", async () => {
    const w = await world({ config: limited });
    expect(await main(["prompts", "show", "coder"], w.env())).toBe(0);
    expect(w.stdout()).toContain("This step may take at most 20 minutes");
  });

  // scenario: the-coder-is-told-its-time-limit/prompt-inspection
  it("shows the limit with showPrompt when given the configured step limit", () => {
    expect(showPrompt(builtInPromptSet(), "coder", withLimit({}, LIMIT))).toContain("This step may take at most 20 minutes");
  });
});

describe("the coder runs only the tests for its change", () => {
  // scenario: the-coder-runs-only-the-tests-for-its-change/test-scope-in-the-built-in-prompts
  it("tells the coder to run only its own tests, for a task and for a follow-up, and leaves the verification commands to the factory", () => {
    const inputs = [{ runInput: "" }, { runInput: "", followUp: { testsFirst: false } }] as const;
    for (const input of inputs) {
      const built = assemble(builtInPromptSet(), "coder", input as never);
      const core = built.layers[0]!.text;
      const role = built.layers[1]!.text;
      expect(core).toContain("Run only the tests for your change");
      expect(core).toContain("Do not run the full test suite");
      // The role layer keeps naming the commands, but must not ask the coder to run them itself.
      expect(role).toContain("(<verification_commands>)");
      expect(role).not.toMatch(/\bverification commands\b[^.]*\byourself\b|\byourself\b[^.]*\bverification commands\b/i);
      expect(role).not.toMatch(/Stop when they pass/);
    }
  });

  // scenario: the-coder-runs-only-the-tests-for-its-change/prompt-file-cannot-remove-the-guidance
  it("keeps the limit and the test scope in the core layer when a prompt file replaces the coder prompt", () => {
    const project = files(dir(), { "coder.md": "---\nmode: replace\n---\nOwn coder. {{verification_commands}}" });
    const set = loadPromptSet({ userDir: dir(), projectDir: project, allowReplace: true });
    const built = assemble(set, "coder", withLimit({ runInput: "" }, LIMIT));
    expect(built.layers[1]!.text).toContain("Own coder.");
    expect(built.layers[0]!.text).toContain("This step may take at most 20 minutes");
    expect(built.layers[0]!.text).toContain("Run only the tests for your change");
    expect(built.layers[0]!.text).toContain("Do not run the full test suite");
  });
});
