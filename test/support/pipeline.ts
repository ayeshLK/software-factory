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

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { HarnessAdapter, StepRequest, StepResult } from "../../src/harness/types.js";
import { parsePlanDir } from "../../src/planning/format.js";
import { changeDir } from "../../src/planning/planner.js";
import { runTask, type TaskOutcome } from "../../src/pipeline/task.js";
import { BudgetsSchema } from "../../src/schemas/config.js";
import { EventLog } from "../../src/trace/log.js";
import { runFiles } from "../../src/trace/paths.js";
import { approvePlan } from "../../src/verify/approval.js";
import { planFixture } from "./workspace.js";

export const SCEN = "slugify-text/punctuation-and-case, slugify-text/surrounding-separators";
export const GOOD_TEST = `// scenario: ${SCEN}
const test = require("node:test");
const assert = require("node:assert");
test("slugify", () => {
  const { slugify } = require("../slug.js");
  assert.strictEqual(slugify("Hello, World!"), "hello-world");
  assert.strictEqual(slugify("  --Hi--  "), "hi");
});
`;
export const TRIVIAL_TEST = `// scenario: ${SCEN}\nconst test = require("node:test");\ntest("slugify", () => {});\n`;
export const GOOD_IMPL = `exports.slugify = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");\n`;
export const BAD_IMPL = `exports.slugify = (s) => s.toLowerCase();\n`;
export const APPROVE = JSON.stringify({ approve: true, comments: "", concerns: ["touches nothing risky"] });

export type Fn = (n: number, ws: string, req: StepRequest) => string | void;
export interface Scripts { verify?: Fn; code?: Fn; review?: Fn; supersede?: Fn; judge?: Fn; failStep?: "verify" | "code" | "review" }

/** What a judge says when a test does not script it: the usual case. */
export const CODE_AT_FAULT = JSON.stringify({ fault: "code", note: "", why: "the code does not meet the plan" });

export function write(ws: string, rel: string, text: string): void {
  mkdirSync(join(ws, rel, ".."), { recursive: true });
  writeFileSync(join(ws, rel), text);
}

export function agents(s: Scripts) {
  const resumes: Record<string, (string | undefined)[]> = { verify: [], code: [], review: [] };
  const counts = { verify: 0, code: 0, review: 0 };
  const supersede = { count: 0, prompts: [] as string[] };
  const prompts: Record<string, string[]> = { verify: [], code: [], review: [] };
  const judge = { count: 0, prompts: [] as string[] };
  const mk = (name: "claude" | "codex"): HarnessAdapter => ({
    name,
    version: async () => "stub",
    run: async (req): Promise<StepResult> => {
      if (req.prompt.startsWith("PHASE: SUPERSEDE")) { // a reviewer decision about existing tests, counted apart from the three main phases
        supersede.count++;
        supersede.prompts.push(req.prompt);
        const out = s.supersede?.(supersede.count, req.cwd, req) ?? "";
        return { ok: true, output: out, exitCode: 0, timedOut: false, sessionRef: { harness: name, sessionId: `supersede${supersede.count}` }, costUsd: 0.01, durationMs: 1, harnessVersion: "stub" };
      }
      if (req.prompt.startsWith("PHASE: JUDGE")) { // a judgement of failed checks, counted apart too
        judge.count++;
        judge.prompts.push(req.prompt);
        const out = s.judge?.(judge.count, req.cwd, req) || CODE_AT_FAULT;
        return { ok: true, output: out, exitCode: 0, timedOut: false, sessionRef: { harness: name, sessionId: `judge${judge.count}` }, costUsd: 0.01, durationMs: 1, harnessVersion: "stub" };
      }
      const phase = req.prompt.startsWith("PHASE: VERIFY") ? "verify" : req.prompt.startsWith("PHASE: CODE") ? "code" : "review";
      counts[phase]++;
      resumes[phase]!.push(req.resumeSessionId);
      prompts[phase]!.push(req.prompt);
      const fn = s[phase];
      const out = fn?.(counts[phase], req.cwd, req) ?? "";
      const failed = s.failStep === phase;
      return { ok: !failed, output: out, exitCode: failed ? 1 : 0, timedOut: false, error: failed ? "agent crashed" : undefined, sessionRef: { harness: name, sessionId: `${phase}${counts[phase]}` }, costUsd: 0.01, durationMs: 1, harnessVersion: "stub" };
    },
  });
  return { coder: { adapter: mk("codex"), model: "gpt-6.2-sol" }, reviewer: { adapter: mk("claude"), model: "sonnet" }, counts, prompts, resumes, supersede, judge };
}

export async function setup(budgets: Record<string, number> = {}, retrySession?: Partial<Record<"coder" | "reviewer", "fresh" | "resume">>, commands = [{ name: "test", command: "node --test" }]) {
  const f = await planFixture();
  await approvePlan(f.store, f.runId, f.ws, f.change, { approvedBy: "ayesh", commands });
  const plan = parsePlanDir(changeDir(f.ws.path, f.change)).plan!;
  const log = new EventLog(runFiles(f.store, f.runId).events, f.runId, { factory: "0.0.0" });
  const go = (a: ReturnType<typeof agents>): Promise<TaskOutcome> =>
    runTask({ store: f.store, runId: f.runId, workspace: f.ws, plan, task: plan.tasks[0]!, coder: a.coder, reviewer: a.reviewer, budgets: BudgetsSchema.parse({ maxRetriesPerTask: 2, ...budgets }), log, retrySession, evidenceDir: runFiles(f.store, f.runId).evidence });
  return { ...f, plan, log, go, events: () => log.read(), gates: (name: string) => log.read().filter((e) => e.gate === name).map((e) => e.ok) };
}

