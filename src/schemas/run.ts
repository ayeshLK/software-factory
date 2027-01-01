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

import { z } from "zod";

const CoderReferenceSchema = z.object({
  taskId: z.string().min(1),
  attempt: z.number().int().nonnegative(),
  outcome: z.enum(["reply", "error", "nothing"]),
  file: z.string().min(1),
});

export const RunState = z.enum([
  "planning",
  "awaiting_plan_approval",
  "building",
  "awaiting_human",
  "shipping",
  "done",
  "failed",
]);
export type RunState = z.infer<typeof RunState>;

export const TERMINAL_STATES: readonly RunState[] = ["done", "failed"];

export const TaskStatus = z.enum(["pending", "in_progress", "done", "abandoned"]);
export type TaskStatus = z.infer<typeof TaskStatus>;

export const TaskRecordSchema = z.object({
  id: z.string().min(1),
  /** From the plan, without its trailing markers; absent in runs persisted before it was kept. */
  description: z.string().optional(),
  dependsOn: z.array(z.string()).default([]),
  status: TaskStatus,
  attempts: z.number().int().nonnegative(),
});
export type TaskRecord = z.infer<typeof TaskRecordSchema>;

export const WorkspaceSchema = z.object({
  repo: z.string().min(1),
  path: z.string().min(1),
  branch: z.string().min(1),
  /** Branch the run started from; the pull request targets it. */
  baseBranch: z.string().min(1),
  baseCommit: z.string().min(1),
});
export type Workspace = z.infer<typeof WorkspaceSchema>;

export const PinnedCommandSchema = z.object({ name: z.string().min(1), command: z.string().min(1) });
export type PinnedCommand = z.infer<typeof PinnedCommandSchema>;

export const PlanApprovalSchema = z.object({
  change: z.string().min(1),
  contentHash: z.string().min(1),
  approvedAt: z.string().min(1),
  approvedBy: z.string().min(1),
});
export type PlanApproval = z.infer<typeof PlanApprovalSchema>;

const FollowUpSchema = z.object({
  rounds: z.number().int().nonnegative(),
  handled: z.array(z.string()).optional(),
  open: z.array(z.object({ commentId: z.string(), url: z.string(), suspicious: z.literal(true).optional() })).optional(),
  lastPushedCommit: z.string().min(1).optional(),
  active: z.object({
    stage: z.enum(["sync", "merge", "triage", "build", "ship", "reply"]),
    attempts: z.number().int().nonnegative().default(0),
    failures: z.number().int().nonnegative().optional(),
    commentIds: z.array(z.string()).optional(),
    roundLimit: z.literal(true).optional(),
    reviewConcerns: z.array(z.string()).optional(),
    merge: z.object({
      head: z.string(),
      base: z.string(),
      tree: z.string().optional(),
    }).optional(),
    conflictFiles: z.array(z.string()).optional(),
    remoteHead: z.string().optional(),
    syncResult: z.object({ remote: z.string(), head: z.string() }).optional(),
    buildBase: z.string().optional(),
    /** The round's last coder step, kept in case the push phase stops for a person. */
    coder: CoderReferenceSchema.optional(),
    buildRetries: z.number().int().nonnegative().optional(),
    mergeResult: z.string().optional(),
    mergeRetries: z.number().int().nonnegative().optional(),
    integrations: z.array(z.object({ before: z.string(), after: z.string() })).optional(),
    pendingIntegration: z.object({ before: z.string(), remote: z.string() }).optional(),
    pushing: z.string().optional(),
    pushedCommit: z.string().optional(),
    replied: z.array(z.string()).optional(),
  }).optional(),
});

const FinishedSchema = z.object({
  by: z.string().min(1),
  via: z.enum(["cli", "dashboard"]),
  /** When the person asked. */
  at: z.string(),
  pullRequest: z.enum(["merged", "closed", "none"]),
  /** Each deleted branch, its last commit, and the hidden ref that keeps that commit. */
  branches: z.array(z.object({ name: z.string(), commit: z.string(), ref: z.string() })),
  /** The run branch's commits since its base, oldest first. */
  commits: z.array(z.object({ sha: z.string(), subject: z.string() })),
  diff: z.object({ files: z.number().int().nonnegative(), insertions: z.number().int().nonnegative(), deletions: z.number().int().nonnegative() }),
  /** Removed worktree paths. */
  removed: z.array(z.string()),
  freedBytes: z.number().nonnegative(),
  /** The worktree being removed, saved first so that an interrupted finish still counts it. */
  removing: z.object({ path: z.string(), bytes: z.number().nonnegative() }).optional(),
  /** Snapshots and the tester's folder still to be deleted, with the sizes they had before any deletion began. */
  pendingSaved: z.array(z.object({ path: z.string(), bytes: z.number().nonnegative() })).optional(),
  /** Set only once the removal is complete: the run counts as finished from then. */
  completedAt: z.string().optional(),
});

export const RunSchema = z.object({
  version: z.literal(1),
  id: z.string().min(1),
  createdAt: z.string(),
  updatedAt: z.string(),
  state: RunState,
  /** Why the run is in awaiting_human or failed. */
  reason: z.string().optional(),
  /** Where the run goes when a human resolves awaiting_human. */
  resumeTo: RunState.optional(),
  workspace: WorkspaceSchema.optional(),
  /** Set once, when a human approves the plan. Agents have no access to run state. */
  approval: PlanApprovalSchema.optional(),
  pinnedCommands: z.array(PinnedCommandSchema).optional(),
  /** The approved plan's setup command, and when it last ran successfully in the run's worktree. */
  pinnedSetup: PinnedCommandSchema.optional(),
  /** The approved plan's red check command, when it has one. */
  pinnedRedCheck: PinnedCommandSchema.optional(),
  setupDoneAt: z.string().optional(),
  /** What the user asked for, kept so a run can be resumed or re-planned. */
  idea: z.string().optional(),
  /** A short name for the run, set when its plan is approved; absent when none was given. */
  title: z.string().optional(),
  /** Which planner wrote the plan, and the name of the change it created. */
  plannerKind: z.enum(["openspec", "builtin"]).optional(),
  planningMode: z.enum(["interactive", "headless"]).optional(),
  planningUi: z.enum(["chat", "native"]).optional(),
  change: z.string().optional(),
  /** Set when the run ends by opening a pull request. The factory never merges it. */
  pullRequestUrl: z.string().optional(),
  followUp: FollowUpSchema.optional(),
  /** Accepted test lines that were taken out or replaced after a judgement, for the pull request. */
  testChanges: z.array(z.object({
    taskId: z.string().min(1),
    file: z.string().min(1),
    by: z.enum(["person", "judge"]),
    /** The follow-up round that made the change; absent for a plan task. */
    round: z.number().int().nonnegative().optional(),
    /** The scenarios or directions the judge quoted. */
    for: z.array(z.string()).optional(),
    /** The blind check was made by the judge's own model. */
    sameModel: z.literal(true).optional(),
    removed: z.array(z.string()),
    added: z.array(z.string()),
  })).optional(),
  /** The evidence file holding the coder's last step, for the stop the run waits on. */
  coderReport: CoderReferenceSchema.optional(),
  /** A stop that kept the task's uncommitted work, waiting for a person to say who is at fault. */
  judgement: z.object({
    taskId: z.string().min(1),
    /** Where the protected tests and counts are saved, relative to the run directory. */
    file: z.string().min(1),
    /** What the worktree looked like when the run stopped. */
    tree: z.string().min(1),
    fault: z.enum(["code", "test", "both", "unsure"]),
    /** `recheck`: a person approved a timeout stop without naming a fault, so the checks run again first. */
    answer: z.enum(["code", "test", "both", "recheck"]).optional(),
    note: z.string().optional(),
    /** The run stopped because the checks only ran out of time; no judge was asked. */
    timedOut: z.literal(true).optional(),
  }).optional(),
  /** A stop that kept the task's uncommitted work, waiting for a person to settle a conflict with the design. */
  conflict: z.object({
    taskId: z.string().min(1),
    line: z.string().min(1),
    request: z.string(),
    /** Where the protected tests and counts are saved, relative to the run directory. */
    file: z.string().min(1).optional(),
    /** What the worktree looked like when the run stopped. */
    tree: z.string().min(1).optional(),
    answer: z.enum(["keep-design", "take-review"]).optional(),
  }).optional(),
  /** Each reported conflict the reviewer reconsidered. No ending while a person is asked. */
  conflicts: z.array(z.object({
    taskId: z.string().min(1),
    line: z.string().min(1),
    request: z.string(),
    ending: z.enum(["withdrawn", "kept", "taken", "restarted"]).optional(),
  })).optional(),
  /** Uncommitted work of tasks, saved as patch files before a stop discarded it. */
  snapshots: z.array(z.object({
    taskId: z.string().min(1),
    file: z.string().min(1),
    /** The commit the patch applies to. */
    commit: z.string().min(1),
    files: z.number().int().nonnegative(),
    at: z.string(),
  })).optional(),
  /** Work that could not be saved, and so was left where it is. */
  unsavedWork: z.object({
    taskId: z.string().min(1),
    reason: z.string(),
    worktree: z.string().min(1),
    /** The tester's folder, kept when it holds accepted tests that were not merged: `tests` names them. */
    testsDir: z.string().min(1).optional(),
    tests: z.array(z.string()).optional(),
  }).optional(),
  /** Present once a person has asked to finish the run, which removes its worktrees and local branches. */
  finished: FinishedSchema.optional(),
  tasks: z.array(TaskRecordSchema),
  calls: z.number().int().nonnegative(),
  /** Time spent waiting for a person (awaiting_human, awaiting_plan_approval), which the elapsed-time budget does not count. */
  waitedMs: z.number().int().nonnegative().default(0),
  /** When the current wait began; present only while the run is waiting for a person. */
  waitingSince: z.string().optional(),
  /** Calls already used when the run was last reopened; the call budget counts from here. */
  callsBaseline: z.number().int().nonnegative().default(0),
  /** Working time already used when the run was last reopened; the time budget counts from here. */
  workedBaselineMs: z.number().int().nonnegative().default(0),
});
export type Run = z.infer<typeof RunSchema>;
