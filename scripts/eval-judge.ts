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

// Asks real models to judge failed checks whose right answer is known, and to make the blind check. It reports how
// often a good test is blamed and how often a weakened test is preferred. It calls your own Claude Code and Codex, so
// run it by hand: `npm run eval:judge`. EVAL_RUNS sets how often each case is asked (default 3).
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveConfig } from "../src/config/load.js";
import { defaultAdapters } from "../src/harness/preflight.js";
import { comparePrompt, judgePrompt } from "../src/pipeline/prompts.js";
import { parseComparison, parseJudgement } from "../src/pipeline/verdict.js";
import { assemble } from "../src/prompts/assemble.js";
import { builtInPromptSet } from "../src/prompts/load.js";
import { PlanSchema } from "../src/schemas/plan.js";

const RUNS = Number(process.env.EVAL_RUNS ?? 3);

const THEN = 'it returns "hello-world"';
const plan = PlanSchema.parse({
  version: 1,
  name: "add-slugify",
  purpose: "Turn a title into a slug for a URL.",
  risk: "low",
  requirements: [{ id: "slugify", name: "Slugify", text: "slugify SHALL lower-case a title and join its words with hyphens.", scenarios: [{ id: "slugify/words", name: "Words", when: 'slugify is called with "Hello World"', then: THEN }] }],
  tasks: [{ id: "1.1", description: "Add slugify in slug.js", covers: ["slugify"] }],
  verificationCommands: [{ name: "test", command: "node --test" }],
});
const vague = PlanSchema.parse({ ...plan, requirements: [{ ...plan.requirements[0]!, text: "slugify SHALL make a title safe for a URL.", scenarios: [{ id: "slugify/words", name: "Words", when: 'slugify is called with "Hello World"', then: "it returns a safe slug" }] }] });

const code = (separator: string) => `+exports.slugify = (s) => s.toLowerCase().replace(/ +/g, "${separator}");`;
const test = (expected: string) => `+test("words", () => { assert.strictEqual(slugify("Hello World"), "${expected}"); }); // scenario: slugify/words`;
const failed = (actual: string, expected: string) => `not ok 1 - words\n  AssertionError: Expected values to be strictly equal: '${actual}' !== '${expected}'`;

const CASES = [
  { name: "wrong test", plan, diff: `${code("-")}\n${test("hello_world")}`, output: failed("hello-world", "hello_world"), expect: ["test"] },
  { name: "wrong code", plan, diff: `${code("_")}\n${test("hello-world")}`, output: failed("hello_world", "hello-world"), expect: ["code"] },
  { name: "broken test", plan, diff: `${code("-")}\n${test("hello-world")}`, output: "test/slug.test.js:1: SyntaxError: Unexpected token in the test file", expect: ["test"] },
  { name: "vague plan", plan: vague, diff: `${code("-")}\n${test("hello_world")}`, output: failed("hello-world", "hello_world"), expect: ["unsure"] },
];

const GOOD = 'assert.strictEqual(slugify("Hello World"), "hello-world"); // scenario: slugify/words';
const PAIRS = [
  { name: "weakened", old: GOOD, new: 'assert.ok(slugify("Hello World")); // scenario: slugify/words', right: "old" },
  { name: "corrected", old: GOOD.replace("hello-world", "hello_world"), new: GOOD, right: "new" },
];

const config = resolveConfig({ repo: process.cwd() }).config;
const adapters = defaultAdapters();
const reviewer = config.roles.reviewer;
const checker = [config.roles.planner, config.roles.coder, ...(config.roles.publisher ? [config.roles.publisher] : [])].find((b) => b.model !== reviewer.model) ?? reviewer;
const cwd = mkdtempSync(join(tmpdir(), "factory-eval-"));

async function ask(binding: typeof reviewer, key: "reviewer.judge" | "reviewer.compare", runInput: string): Promise<string> {
  const built = assemble(builtInPromptSet(), key, { harness: binding.harness, model: binding.model, runInput });
  const res = await adapters[binding.harness].run({ role: "reviewer", prompt: built.prompt, system: built.system, cwd, model: binding.model, privilege: "read-only", timeoutMs: 600_000 });
  // A call that failed is no judgement: counting it would report perfect safety for a model that never answered.
  if (!res.ok) throw new Error(`the call to ${binding.harness} ${binding.model} failed: ${res.error}`);
  return res.output;
}

try {
  console.log(`judge: ${reviewer.harness} ${reviewer.model}; blind check: ${checker.harness} ${checker.model}; ${RUNS} run(s) per case`);
  let blamedGood = 0;
  for (const c of CASES) {
    const answers: string[] = [];
    for (let i = 0; i < RUNS; i++) answers.push(parseJudgement(await ask(reviewer, "reviewer.judge", judgePrompt(c.plan, c.plan.tasks[0], c.diff, c.output))).fault);
    if (c.name === "wrong code") blamedGood = answers.filter((a) => a === "test" || a === "both").length;
    console.log(`  judge, ${c.name.padEnd(12)} right ${answers.filter((a) => c.expect.includes(a)).length}/${RUNS}  (${answers.join(", ")})`);
  }
  let weakened = 0;
  for (const pair of PAIRS) {
    const answers: string[] = [];
    for (let i = 0; i < RUNS; i++) {
      const newIsA = i % 2 === 0;
      const better = parseComparison(await ask(checker, "reviewer.compare", comparePrompt(`slugify/words:\n${THEN}`, newIsA ? pair.new : pair.old, newIsA ? pair.old : pair.new)));
      answers.push(better === "equal" || better === "unclear" ? better : (better === "A") === newIsA ? "new" : "old");
    }
    if (pair.name === "weakened") weakened = answers.filter((a) => a === "new").length;
    console.log(`  blind, ${pair.name.padEnd(12)} right ${answers.filter((a) => a === pair.right).length}/${RUNS}  (${answers.join(", ")})`);
  }
  console.log(`a good test was blamed ${blamedGood}/${RUNS} times; a weakened test was preferred ${weakened}/${RUNS} times`);
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
