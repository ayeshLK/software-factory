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

import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { coverageProblems, coveredScenarios } from "../planning/coverage.js";
import { parsePlanDir } from "../planning/format.js";
import { changeDir } from "../planning/planner.js";
import { runCommand } from "../platform/index.js";
import type { RunStore } from "../run/store.js";
import type { Run, Workspace } from "../schemas/run.js";
import type { EventLog } from "../trace/log.js";
import { approvePlan } from "../verify/approval.js";
import { recordDecision, type ApprovalChannel, type ApprovalDecision } from "./channel.js";
import type { PinnedCommand } from "../schemas/run.js";

export class PlanGateError extends Error {}

const DRAFT = "plan-draft";
const APPROVED = "plan-approved";
const EDITS = "plan-edits.diff";

/** Keep what the planner wrote, before any human touches it. Done once; later calls leave the first draft alone. */
export function snapshotPlanDraft(runDir: string, planChangeDir: string): void {
  const draft = join(runDir, DRAFT);
  if (existsSync(draft)) return;
  mkdirSync(runDir, { recursive: true });
  cpSync(planChangeDir, draft, { recursive: true });
}

export interface PlanEdits {
  changed: boolean;
  /** Unified diff from the planner's draft to the approved plan. Empty when unchanged. */
  diff: string;
  files: string[];
}

/** Store the difference between the planner's draft and the plan the human approved. */
export async function recordPlanEdits(runDir: string, planChangeDir: string): Promise<PlanEdits> {
  const draft = join(runDir, DRAFT);
  if (!existsSync(draft)) throw new PlanGateError(`no draft snapshot in ${runDir}`);
  const approved = join(runDir, APPROVED);
  rmSync(approved, { recursive: true, force: true });
  cpSync(planChangeDir, approved, { recursive: true });
  const r = await runCommand("git", ["diff", "--no-index", "--no-color", "--", DRAFT, APPROVED], { cwd: runDir });
  if (r.code !== 0 && r.code !== 1) throw new PlanGateError(`could not diff the plan: ${r.stderr.trim()}`); // 1 means "differences found"
  const diff = r.stdout.replaceAll(`a/${DRAFT}/`, "a/").replaceAll(`b/${APPROVED}/`, "b/");
  writeFileSync(join(runDir, EDITS), diff);
  const names = await runCommand("git", ["diff", "--no-index", "--name-only", "--", DRAFT, APPROVED], { cwd: runDir });
  const files = [...new Set(names.stdout.split("\n").filter(Boolean).map((n) => n.replace(new RegExp(`^(${DRAFT}|${APPROVED})/`), "")))].sort();
  return { changed: diff.length > 0, diff, files };
}

export function summarizePlan(runPlan: ReturnType<typeof parsePlanDir>["plan"] & object): string {
  const scenarios = runPlan.requirements.reduce((n, r) => n + r.scenarios.length, 0);
  return [
    `Title: ${runPlan.title ?? `none (${runPlan.titleProblem})`}`,
    `Plan: ${runPlan.name}`,
    runPlan.purpose,
    "",
    ...(runPlan.brief === undefined ? [] : ["Requirements Brief:", runPlan.brief, ""]),
    `Declared risk: ${runPlan.risk}`,
    `${runPlan.requirements.length} requirement(s), ${scenarios} scenario(s)`,
    "Tasks:",
    ...runPlan.tasks.flatMap((t) => [
      `  ${t.id}  ${t.description}${t.dependsOn.length ? `  (after ${t.dependsOn.join(", ")})` : "  (independent)"}${t.verifyOnly ? "  [verify-only: no tests, judged by the pinned commands]" : ""}`,
      ...t.coderNotes.map((note) => `    [coder] ${note}`),
      ...t.testerNotes.map((note) => `    [tester] ${note}`),
      ...coveredScenarios(runPlan, t).map((id) => `    Covers ${id}`),
      ...t.interface.map((entry) => `    Interface ${entry.path} exports ${entry.exports.join(", ")}`),
    ]),
    ...(runPlan.setupCommand ? ["Setup the factory will run once in the worktree before the first task:", `  ${runPlan.setupCommand.name}: ${runPlan.setupCommand.command}`] : []),
    ...(runPlan.redCheckCommand ? ["Command the red check will run for each new test file, in place of the commands below:", `  ${runPlan.redCheckCommand.name}: ${runPlan.redCheckCommand.command}`] : []),
    "Verification commands the factory will run (and trust only by exit status):",
    ...runPlan.verificationCommands.map((c) => `  ${c.name}: ${c.command}`),
    ...(runPlan.assumptions.length ? ["Assumptions:", ...runPlan.assumptions.map((a) => `  - ${a}`)] : []),
  ].join("\n");
}

export type PlanGateResult =
  | { approved: true; run: Run; edits: PlanEdits; decision: ApprovalDecision }
  | { approved: false; run: Run; decision: ApprovalDecision };

/**
 * The plan gate. A named human must approve every plan before any code is written, whatever the approval policy
 * says: the policy table never applies here. The planner's draft is kept, the human may edit the plan files first,
 * and the difference between the draft and what was approved is stored with the run.
 */
export async function planGate(input: {
  store: RunStore;
  runId: string;
  workspace: Workspace;
  change: string;
  channel: ApprovalChannel;
  log: EventLog;
  /** Things the human should know before approving, such as custom prompts in use. */
  notes?: string[];
  /** Settings the project configuration sets less strictly than the user's. Shown, and recorded in the trace. */
  loosened?: string[];
  /** Commands the human pins, overriding the planner's proposal. */
  commands?: PinnedCommand[];
}): Promise<PlanGateResult> {
  const { store, runId, workspace, change, channel, log } = input;
  const run = store.load(runId);
  if (run.state !== "awaiting_plan_approval") throw new PlanGateError(`run ${runId} is ${run.state}, not awaiting plan approval`);
  const dir = changeDir(workspace.path, change);
  snapshotPlanDraft(store.dir(runId), dir);
  const shown = parsePlanDir(dir);
  if (!shown.plan) throw new PlanGateError(`the plan is not valid:\n${shown.problems.join("\n")}`);
  const coverage = coverageProblems(shown.plan);
  if (coverage.length > 0) throw new PlanGateError(`the plan is not valid:\n${coverage.join("\n")}`);

  const loosened = input.loosened ?? [];
  if (loosened.length) log.append({ type: "config.loosened", data: { count: loosened.length, settings: loosened.join("; ") } });
  const request = { kind: "plan" as const, reviewerIndex: 0 };
  const decision = await channel.request({
    ...request, runId, title: `Approve the plan for run ${runId}`,
    summary: [
      summarizePlan(shown.plan),
      ...(input.notes?.length ? ["", "Custom prompts in use:", ...input.notes.map((n) => `  - ${n}`)] : []),
      ...(loosened.length ? ["", "This project's configuration is less strict than yours:", ...loosened.map((n) => `  - ${n}`)] : []),
    ].join("\n"), alreadyApprovedBy: [],
    // Read again when called, as the person may have edited the files while the prompt waited.
    titleNeeded: () => {
      const { plan } = parsePlanDir(dir);
      return plan !== undefined && coverageProblems(plan).length === 0 && plan.title === undefined;
    },
  });
  if (decision.automated || !decision.by.trim()) {
    throw new PlanGateError("the plan gate needs a decision from a named person; an automated decision does not count");
  }
  recordDecision(log, request, decision);
  if (!decision.approved) return { approved: false, run: store.move(runId, "planning"), decision };

  // The human may have edited the files while deciding: record what changed against the planner's draft.
  const edits = await recordPlanEdits(store.dir(runId), dir);
  if (edits.changed) log.append({ type: "plan.edited", data: { files: edits.files.join(", "), by: decision.by } });
  const approved = await approvePlan(store, runId, workspace, change, { approvedBy: decision.by, commands: input.commands, title: decision.title });
  return { approved: true, run: approved, edits, decision };
}
