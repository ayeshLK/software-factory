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

import { recordDecision, type ApprovalChannel, type ApprovalDecision } from "../approval/channel.js";
import { collectDiffFacts } from "../approval/ship-gate.js";
import { computeRisk, effectiveRisk } from "../approval/risk.js";
import type { RiskLevel } from "../schemas/plan.js";
import { OpenSpecPlanner } from "../planning/openspec.js";
import { EventLog } from "../trace/log.js";
import { runFiles } from "../trace/paths.js";
import { FACTORY_VERSION } from "../version.js";
import { commitIfDirty, createWorkspace, git, GitError } from "../workspace/git.js";
import { openPullRequest } from "../workspace/ship.js";
import type { DriveDeps } from "./drive.js";

const archiveApproval = {
  low: { action: "auto", needed: 0 },
  medium: { action: "human", needed: 1 },
  high: { action: "human_plus_reviewer", needed: 2 },
} satisfies Record<RiskLevel, { action: string; needed: number }>;

type ApprovalOutcome = { approved: true } | { approved: false; by: string; comment?: string };

/**
 * Ask the channel for `needed` different named people, one after another. An automated decision never counts,
 * and the same person cannot count twice. The first rejection ends it.
 */
async function collectArchiveApprovals(input: {
  channel: ApprovalChannel;
  log: EventLog;
  runId: string;
  needed: number;
  title: string;
  summary: string;
  risk: { level: string; reasons: string[] };
}): Promise<ApprovalOutcome> {
  const approvers: string[] = [];
  for (let i = 0, misses = 0; i < input.needed; ) {
    const request = { kind: "ship" as const, reviewerIndex: i };
    const decision = await input.channel.request({
      ...request, runId: input.runId, title: input.title, summary: input.summary,
      risk: input.risk, alreadyApprovedBy: [...approvers],
    });
    const by = decision.by.trim();
    if (decision.automated || !by) throw new Error("shipping needs a decision from a named person; an automated decision does not count");
    recordDecision(input.log, request, decision);
    if (!decision.approved) return { approved: false, by, comment: decision.comment };
    if (approvers.some((a) => a.toLowerCase() === by.toLowerCase())) {
      if (++misses >= 3) throw new Error(`a second, different reviewer is required; ${by} already approved`);
      continue; // the same person cannot count twice
    }
    approvers.push(by);
    i++;
  }
  return { approved: true };
}

/** The run cannot have its plan archived now, and the message says why. */
export class ArchivePlanError extends Error {}

export type ArchivePlanResult =
  | { status: "pr_opened"; url: string; risk: string; action: string }
  | { status: "no_remote"; message: string }
  | { status: "rejected"; by: string; comment?: string }
  | { status: "already_archived" }
  | { status: "nothing_to_archive" };

async function existsAt(repo: string, ref: string, path: string): Promise<boolean> {
  try {
    await git(repo, ["cat-file", "-e", `${ref}:${path}`]);
    return true;
  } catch (e) {
    if (e instanceof GitError) return false;
    throw e;
  }
}

async function archivedCopyAt(repo: string, ref: string, change: string): Promise<boolean> {
  const listing = await git(repo, ["ls-tree", "--name-only", ref, "openspec/changes/archive/"]).catch(() => "");
  return listing.split("\n").some((p) => new RegExp(`/(\\d{4}-\\d{2}-\\d{2}-)?${change.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`).test(p));
}

/**
 * Archive a run's plan after its pull request has merged: on a fresh branch from the fetched base, with a pull
 * request of its own that goes through the approval policy like any other. Never merges, and does not touch the
 * run's state: `done` still means the first pull request was opened.
 */
export async function archivePlan(deps: DriveDeps, runId: string): Promise<ArchivePlanResult> {
  const { store, config, repo } = deps;
  const out = deps.out ?? (() => {});
  const clock = deps.clock ?? (() => new Date());
  const run = store.load(runId);
  if (run.state !== "done") throw new ArchivePlanError(`run ${runId} is ${run.state}; only a done run's plan can be archived`);
  if (!run.pullRequestUrl) throw new ArchivePlanError(`run ${runId} has no pull request (the repository had no remote), so there is no merge to wait for`);
  if (!run.change || !run.workspace) throw new ArchivePlanError(`run ${runId} has no recorded plan or workspace`);
  const { change, workspace } = run;

  if ((run.plannerKind ?? "builtin") === "builtin") {
    out("nothing to archive: the built-in planner keeps the plan as a record");
    return { status: "nothing_to_archive" };
  }

  const pr = await deps.prClient.state(run.pullRequestUrl, repo);
  if (pr.state === "unreadable") throw new ArchivePlanError(`cannot tell whether ${run.pullRequestUrl} is merged: ${pr.reason}`);
  if (pr.state === "open") throw new ArchivePlanError(`the pull request is still open (${run.pullRequestUrl}); merge it first, then run archive-plan again`);
  if (pr.state === "closed") throw new ArchivePlanError(`the pull request was closed without merging (${run.pullRequestUrl}); there is nothing to archive`);

  const base = workspace.baseBranch;
  await git(repo, ["fetch", "-q", "origin", base]);
  const ref = `origin/${base}`;
  if (!(await existsAt(repo, ref, `openspec/changes/${change}`))) {
    if (await archivedCopyAt(repo, ref, change)) {
      out(`the plan ${change} is already archived on ${ref}`);
      return { status: "already_archived" };
    }
    throw new ArchivePlanError(`the plan ${change} is not on ${ref}, so there is nothing to archive; was the pull request merged into ${base}?`);
  }

  let ws;
  try {
    ws = await createWorkspace(repo, `${runId}-archive`, { baseBranch: base, fromRemote: true });
  } catch (e) {
    if (e instanceof GitError) throw new ArchivePlanError(`could not create the archive branch factory/${runId}-archive (an earlier attempt may have left it behind): ${e.message}`);
    throw e;
  }
  // Until the branch is pushed nothing has left this machine, so a refusal or a failure removes the branch and
  // worktree again and leaves nothing behind to trip a retry.
  const discard = async (): Promise<void> => {
    await git(repo, ["worktree", "remove", "--force", ws.path]).catch(() => "");
    await git(repo, ["branch", "-D", ws.branch]).catch(() => "");
  };
  const log = new EventLog(runFiles(store, runId).events, runId, { factory: FACTORY_VERSION }, clock);
  let effective: ReturnType<typeof effectiveRisk>;
  let action: string;
  try {
    out(`archiving ${change} on ${ws.branch}, from ${ref}`);
    const fin = await new OpenSpecPlanner(deps.openspecBin).finalize(ws.path, change);
    if (!fin.ok) throw new ArchivePlanError(`could not archive the plan: ${fin.message}`);
    if (!(await commitIfDirty(ws, `archive plan ${change}`))) throw new ArchivePlanError(`archiving ${change} changed nothing on ${ws.branch}`);

    const computed = computeRisk({ ...(await collectDiffFacts(ws)), retries: 0, reviewerConcerns: 0 }, config.risk);
    effective = effectiveRisk("low", computed);
    const approval = archiveApproval[effective.level];
    action = approval.action;
    log.append({ type: "archive.risk", data: { computed: computed.level, effective: effective.level, action, reasons: effective.reasons.map((r) => r.why).join(" | ") } });

    if (approval.needed === 0) {
      const decision: ApprovalDecision = { approved: true, by: "policy", at: clock().toISOString(), automated: true };
      recordDecision(log, { kind: "ship", reviewerIndex: 0 }, decision);
    } else {
      const asked = await collectArchiveApprovals({
        channel: deps.channel, log, runId, needed: approval.needed,
        title: `Open the plan-archive pull request for run ${runId}?`,
        summary: [`Archive the approved plan ${change} on ${ws.branch}, into ${base}.`, "This moves the plan into the archive and merges its delta specs into the main specs."].join("\n"),
        risk: { level: effective.level, reasons: effective.reasons.map((r) => r.why) },
      });
      if (!asked.approved) {
        log.append({ type: "archive.rejected", ok: false, data: { by: asked.by, comment: asked.comment ?? null } });
        await discard();
        return { status: "rejected", by: asked.by, comment: asked.comment };
      }
    }
  } catch (e) {
    await discard();
    throw e;
  }

  const result = await openPullRequest(
    ws,
    {
      title: `docs(openspec): archive ${change}`,
      body: [`Archives the plan \`${change}\` now that ${run.pullRequestUrl} has merged: the plan moves into the archive and its delta specs are merged into the main specs.`, "", `Effective risk: ${effective.level}.`, "", "_Opened by software-factory._"].join("\n"),
    },
    deps.prClient,
  );
  if (result.status === "no_remote") return { status: "no_remote", message: result.message };
  log.append({ type: "archive.pr", ok: true, data: { url: result.url, change } });
  return { status: "pr_opened", url: result.url, risk: effective.level, action };
}
