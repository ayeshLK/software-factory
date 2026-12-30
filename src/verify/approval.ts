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

import { existsSync } from "node:fs";
import { coverageProblems } from "../planning/coverage.js";
import { parsePlanDir, planContentHash } from "../planning/format.js";
import { changeDir } from "../planning/planner.js";
import { usableTitle } from "../planning/title.js";
import type { RunStore } from "../run/store.js";
import type { PinnedCommand, Run, Workspace } from "../schemas/run.js";
import { git } from "../workspace/git.js";

export class ApprovalError extends Error {}

/**
 * Record a human's approval of the plan: pin the verification commands the human approved (their edits win over
 * the planner's proposal), hash the plan content, commit the plan, and move the run to building. After this the
 * commands live only in run state and the plan is frozen.
 */
export async function approvePlan(
  store: RunStore,
  runId: string,
  workspace: Workspace,
  change: string,
  options: { approvedBy: string; commands?: PinnedCommand[]; now?: Date; title?: string },
): Promise<Run> {
  const run = store.load(runId);
  if (run.state !== "awaiting_plan_approval") throw new ApprovalError(`run ${runId} is ${run.state}, not awaiting plan approval`);
  if (!options.approvedBy.trim()) throw new ApprovalError("a plan is approved by a named person");
  const dir = changeDir(workspace.path, change);
  const { plan, problems } = parsePlanDir(dir);
  if (!plan) throw new ApprovalError(`the plan is not valid:\n${problems.join("\n")}`);
  const coverage = coverageProblems(plan);
  if (coverage.length > 0) throw new ApprovalError(`the plan is not valid:\n${coverage.join("\n")}`);
  const commands = options.commands ?? plan.verificationCommands;
  if (commands.length === 0) throw new ApprovalError("at least one verification command must be pinned");

  await git(workspace.path, ["add", "-A", "--", "openspec"]);
  await git(workspace.path, ["commit", "--allow-empty", "-q", "-m", `plan: ${plan.name}`]);
  // The person may have reworded tasks at the plan gate, so the descriptions follow the approved plan.
  const descriptions = new Map(plan.tasks.map((t) => [t.id, t.description]));
  // One write: an interrupted approval leaves no title or approval behind.
  return store.move(runId, "building", undefined, {
    // The plan's own title wins; a typed one comes from a replaceable channel, so it is judged again.
    title: plan.title ?? usableTitle(options.title).title,
    tasks: run.tasks.map((t) => ({ ...t, description: descriptions.get(t.id) ?? t.description })),
    pinnedCommands: commands,
    ...(plan.setupCommand ? { pinnedSetup: plan.setupCommand } : {}),
    ...(plan.redCheckCommand ? { pinnedRedCheck: plan.redCheckCommand } : {}),
    approval: { change, contentHash: planContentHash(dir), approvedAt: (options.now ?? new Date()).toISOString(), approvedBy: options.approvedBy },
  });
}

export interface ImmutabilityCheck {
  ok: boolean;
  expected: string;
  actual: string;
}

/** After every agent step: is the approved plan still byte-identical (checkbox state aside)? */
export function checkPlanImmutable(run: Run, workspacePath: string): ImmutabilityCheck {
  if (!run.approval) throw new ApprovalError(`run ${run.id} has no approved plan`);
  const dir = changeDir(workspacePath, run.approval.change);
  const actual = existsSync(dir) ? planContentHash(dir) : "<missing>";
  return { ok: actual === run.approval.contentHash, expected: run.approval.contentHash, actual };
}

/** Discard an agent's changes to the approved plan by restoring it from the last commit. */
export async function restoreApprovedPlan(run: Run, workspace: Workspace): Promise<void> {
  const path = `openspec/changes/${run.approval!.change}`;
  await git(workspace.path, ["checkout", "HEAD", "--", path]);
  await git(workspace.path, ["clean", "-fdq", "--", path]);
}
