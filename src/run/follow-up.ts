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

import { relative } from "node:path";
import { changeDir } from "../planning/planner.js";
import { runCommand } from "../platform/index.js";
import type { Run, Workspace } from "../schemas/run.js";
import type { EventLog } from "../trace/log.js";
import { git, GitError } from "../workspace/git.js";
import { workedMs } from "./budgets.js";
import { lockRun } from "./lock.js";
import { transition } from "./state.js";
import type { RunStore } from "./store.js";

export async function fetchFollowUpHead({ path, branch }: Workspace, signal?: AbortSignal): Promise<string> {
  await git(path, ["fetch", "--no-tags", "--refmap=", "origin", `refs/heads/${branch}`], signal);
  return git(path, ["rev-parse", "FETCH_HEAD"]);
}

export async function isAncestor(path: string, ancestor: string, commit: string): Promise<boolean> {
  const result = await runCommand("git", ["merge-base", "--is-ancestor", ancestor, commit], { cwd: path });
  if (result.code === 0 || result.code === 1) return result.code === 0;
  throw new GitError("could not check the history of the remote branch");
}

export async function checkFollowUpHead(run: Run, { path }: Workspace, remoteHead: string): Promise<string | undefined> {
  const lastPushed = run.followUp?.lastPushedCommit;
  if (!lastPushed) return "follow-up has no record of the last pushed commit";
  if (!run.approval) return "follow-up has no record of the approved plan";

  if (!await isAncestor(path, lastPushed, remoteHead)) return "the remote branch was rewritten and no longer contains the last pushed commit";

  const planPath = relative(path, changeDir(path, run.approval.change));
  if (await git(path, ["--literal-pathspecs", "diff", "--name-only", lastPushed, remoteHead, "--", planPath])) {
    return "commits on the remote branch changed the approved plan";
  }
}

/** Integrate a fetched pull request head locally. Return a reason if a person must intervene. */
export async function mergeFollowUpHead({ path }: Workspace, remoteHead: string, signal?: AbortSignal): Promise<string | undefined> {
  const mergeInProgress = async () => (await runCommand("git", ["rev-parse", "--verify", "-q", "MERGE_HEAD"], { cwd: path })).code === 0;
  if (await git(path, ["status", "--porcelain"]) || await mergeInProgress()) {
    return "the follow-up worktree is not clean";
  }
  try {
    await git(path, ["merge", "--ff", "--no-edit", "--no-autostash", remoteHead], signal);
  } catch (error) {
    if (!(await mergeInProgress())) throw error;
    await git(path, ["merge", "--abort"]);
    signal?.throwIfAborted();
    return "could not merge the remote branch into the follow-up branch";
  }
}

interface StartFollowUpOptions {
  maxRounds: number;
  log: EventLog;
  now?: Date;
  commentIds?: string[];
}

export function startFollowUp(store: RunStore, runId: string, options: StartFollowUpOptions): Run {
  const lock = lockRun(store, runId);
  try {
    return startFollowUpLocked(store, runId, options);
  } finally {
    lock.release();
  }
}

/** Start a round while the caller holds the run lock. */
export function startFollowUpLocked(
  store: RunStore, runId: string, { maxRounds, log, now = new Date(), commentIds }: StartFollowUpOptions,
): Run {
  const run = store.load(runId);
  // Any finish record counts: an interrupted finish may already have removed the worktree.
  if (run.finished) throw new Error(`run ${runId} is finished; no follow-up round can be started`);
  if (run.state !== "done" || !run.pullRequestUrl) {
    throw new Error(`run ${runId} must be done with a pull request to start a follow-up round`);
  }
  const rounds = run.followUp?.rounds ?? 0;
  const limited = rounds >= maxRounds;
  const stoppedAt = new Date(run.updatedAt);

  // Only follow-up can reopen a done run. Time between rounds does not count as work.
  const reopened: Run = {
    ...run,
    state: "building",
    reason: undefined,
    resumeTo: undefined,
    waitedMs: run.waitedMs + Math.max(0, now.getTime() - stoppedAt.getTime()),
    waitingSince: undefined,
    callsBaseline: run.calls,
    workedBaselineMs: workedMs(run, stoppedAt),
    followUp: {
      ...run.followUp,
      rounds: limited ? rounds : rounds + 1,
      active: { stage: "sync", attempts: 0, commentIds, ...(limited ? { roundLimit: true } : {}) },
    },
  };

  if (limited) {
    return store.save(transition(reopened, "awaiting_human", now, {
      reason: `follow-up round limit reached (${maxRounds})`,
      resumeTo: "building",
    }));
  }

  const started = store.save(reopened);
  log.append({ type: "follow-up.start", data: { round: rounds + 1 } });
  return started;
}

/** End an active round when the host has closed its pull request. */
export function finishClosedFollowUp(run: Run, now: Date): Run {
  const { waitingSince } = run;
  return {
    ...run,
    state: "done",
    reason: undefined,
    resumeTo: undefined,
    waitingSince: undefined,
    waitedMs: run.waitedMs + (waitingSince ? Math.max(0, now.getTime() - Date.parse(waitingSince)) : 0),
    followUp: { ...run.followUp!, active: undefined },
  };
}

/** Continue a waiting round with fresh budgets, renewing the round allowance only when it was spent. */
export function approveFollowUp(run: Run, now: Date): Run {
  const followUp = run.followUp;
  if (run.state !== "awaiting_human" || !run.resumeTo || !followUp?.active) {
    throw new Error(`run ${run.id} has no follow-up round waiting for approval`);
  }
  return {
    ...transition(run, run.resumeTo, now),
    callsBaseline: run.calls,
    workedBaselineMs: workedMs(run, now),
    followUp: {
      ...followUp,
      rounds: followUp.active.roundLimit ? 1 : followUp.rounds,
      active: {
        ...followUp.active,
        attempts: 0,
        testsReturned: undefined,
        roundLimit: undefined,
        failures: undefined,
        ...(followUp.active.stage === "merge" ? { merge: undefined, conflictFiles: undefined } : {}),
      },
    },
  };
}
