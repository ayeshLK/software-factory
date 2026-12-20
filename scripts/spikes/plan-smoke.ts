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

import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ClaudeAdapter } from "../../src/harness/claude.js";
import { CodexAdapter } from "../../src/harness/codex.js";
import { BuiltinPlanner } from "../../src/planning/builtin.js";
import { runPlanning } from "../../src/planning/run.js";
import { runCommand } from "../../src/platform/index.js";

// Manual check of the built-in planner against a real harness (task 6.3).
//   npx tsx scripts/spikes/plan-smoke.ts "<idea>"                 headless, Claude Sonnet
//   npx tsx scripts/spikes/plan-smoke.ts "<idea>" --interactive   a live conversation (needs a terminal)
// Env: SMOKE_HARNESS=claude|codex, SMOKE_MODEL, SMOKE_BUDGET_USD
const idea = process.argv[2] ?? "I want a small TypeScript module with slugify(text) and truncateWords(text, n) helpers";
const interactive = process.argv.includes("--interactive");

const ws = realpathSync(mkdtempSync(join(tmpdir(), "plan-smoke-")));
const git = (...a: string[]) => runCommand("git", a, { cwd: ws });
await git("init", "-q", "-b", "main");
await git("config", "user.email", "t@example.com");
await git("config", "user.name", "Test");
mkdirSync(join(ws, "src"));
writeFileSync(join(ws, "package.json"), JSON.stringify({ name: "demo", type: "module", scripts: { test: "vitest run", lint: "eslint .", typecheck: "tsc --noEmit" } }, null, 2));
writeFileSync(join(ws, "src/index.ts"), "export {};\n");
await git("add", "-A");
await git("commit", "-qm", "init");

const harness = process.env.SMOKE_HARNESS ?? "claude";
const adapter = harness === "codex" ? new CodexAdapter() : new ClaudeAdapter();
const model = process.env.SMOKE_MODEL ?? (harness === "codex" ? "gpt-6.2-sol" : "sonnet");
console.log(`planning in ${ws} with ${harness}/${model} (${interactive ? "interactive" : "headless"})`);
const r = await runPlanning({
  idea, workspace: ws, planner: new BuiltinPlanner(), adapter, model,
  mode: interactive ? "interactive" : "headless",
  maxBudgetUsd: Number(process.env.SMOKE_BUDGET_USD ?? "1.5"),
});
if (r.ok) {
  console.log(`OK after ${r.attempts} attempt(s): change ${r.change}`);
  console.log(JSON.stringify({ risk: r.plan.risk, verification: r.plan.verificationCommands, assumptions: r.plan.assumptions,
    requirements: r.plan.requirements.map((q) => `${q.id} (${q.scenarios.length} scenarios)`), tasks: r.plan.tasks.map((t) => `${t.id}${t.dependsOn.length ? " <- " + t.dependsOn.join(",") : ""}: ${t.description.slice(0, 70)}`) }, null, 2));
} else {
  console.log(`FAILED (${r.reason}) after ${r.attempts} attempt(s):\n- ${r.problems.join("\n- ")}`);
}
console.log("workspace:", ws);
process.exitCode = r.ok ? 0 : 1;
