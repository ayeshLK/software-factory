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
import { basename, join } from "node:path";
import type { DriveDeps } from "../orchestrator/drive.js";
import { evaluateBudgets } from "../run/budgets.js";
import { discardRetainedCoderStep } from "../run/coder-report.js";
import { checkFollowUpHead, fetchFollowUpHead, isAncestor, mergeFollowUpHead } from "../run/follow-up.js";
import { transition } from "../run/state.js";
import type { Plan } from "../schemas/plan.js";
import type { Run, Workspace } from "../schemas/run.js";
import type { EventLog } from "../trace/log.js";
import { runFiles } from "../trace/paths.js";
import { checkPlanImmutable } from "../verify/approval.js";
import { runCommands, timedOutText } from "../verify/commands.js";
import { failureFeedback } from "../verify/evaluate.js";
import { checkFinalTraceability } from "../verify/traceability.js";
import { changedTests, PullRequestReadError } from "../workspace/ship.js";
import { replyMarker } from "../run/comments.js";
import { git } from "../workspace/git.js";
import { computeRisk, maxRisk } from "./risk.js";
import { collectDiffFacts } from "./ship-gate.js";

type Round = NonNullable<NonNullable<Run["followUp"]>["active"]>;

async function roundRisk(ws: Workspace, round: Round, head: string, config: DriveDeps["config"]["risk"]) {
  let baseCommit = round.buildBase;
  if (!baseCommit) throw new Error("follow-up has no record of its build baseline");

  const changes = [];
  const sync = round.syncResult;
  if (sync && sync.remote !== sync.head) changes.push(await collectDiffFacts({ ...ws, baseCommit: sync.remote }, sync.head));
  // Compare the round's work in segments, skipping the commits brought in from the pull request.
  for (const { before, after } of [...(round.integrations ?? []), { before: head, after: head }]) {
    if (before !== baseCommit) changes.push(await collectDiffFacts({ ...ws, baseCommit }, before));
    baseCommit = after;
  }
  const conflicts = round.conflictFiles ?? [];
  if (round.mergeResult && conflicts.length) changes.push(await collectDiffFacts(ws, round.mergeResult, conflicts));

  return computeRisk({
    changedPaths: [...new Set([...conflicts, ...changes.flatMap((diff) => diff.changedPaths)])],
    diffLines: changes.reduce((total, diff) => total + diff.diffLines, 0),
    retries: (round.mergeRetries ?? 0) + (round.buildRetries ?? 0),
    reviewerConcerns: round.reviewConcerns?.length ?? 0,
  }, config);
}

/** Keep the output of failed checks in a new file of the run's evidence, and return its reference. */
function saveCheckOutput(dir: string, output: string): string {
  mkdirSync(dir, { recursive: true });
  for (let n = 1; ; n++) {
    const path = join(dir, `follow-up-final-verification-${n}.txt`);
    try {
      writeFileSync(path, output, { flag: "wx" });
      return `evidence/${basename(path)}`;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
}

/** Verify and push a follow-up to its existing pull request. Nobody is asked: a person merges the pull request. */
export async function pushFollowUp(
  { store, config, prClient, signal }: DriveDeps,
  initial: Run,
  ws: Workspace,
  loadPlan: () => Plan,
  log: EventLog,
  clock: () => Date,
): Promise<Run | undefined> {
  let run = initial;
  let round = run.followUp!.active!;
  const url = run.pullRequestUrl!;
  const cwd = ws.path;
  const pinned = run.pinnedCommands;
  if (!pinned?.length) throw new Error(`run ${run.id} has no pinned verification commands`);

  const checkpoint = (fields: Partial<Round>, lastPushedCommit = run.followUp!.lastPushedCommit) => {
    round = { ...round, ...fields };
    run = store.save({ ...run, followUp: { ...run.followUp!, lastPushedCommit, active: round } });
  };
  const wait = (reason: string, budget = false) => {
    if (budget) {
      run = discardRetainedCoderStep(store, run);
      round = { ...round, coder: undefined };
    }
    const stopped = transition(run, "awaiting_human", clock(), { reason, resumeTo: "shipping" });
    return store.save({ ...stopped, coderReport: round.coder });
  };
  const finishPush = (commit: string) => {
    checkpoint({ stage: "reply", pushing: undefined, pushedCommit: commit }, commit);
    log.append({ type: "follow-up.push", data: { round: run.followUp!.rounds, commit } });
  };

  /** The pull request's description is already written, so changes to accepted tests are posted on it. */
  const showChangedTests = async (commit: string) => {
    const changes = run.testChanges?.filter((c) => c.taskId === "follow-up" && c.round === run.followUp!.rounds) ?? [];
    if (changes.length === 0) return;
    const marker = replyMarker(`tests-${commit}`);
    const facts = await prClient.facts(url, ws.repo);
    if (facts.state === "unreadable") throw new PullRequestReadError(facts.reason);
    const posted = facts.state === "open" && facts.comments.some((c) => c.author.login.toLowerCase() === facts.viewerLogin?.toLowerCase() && c.body.includes(marker));
    if (!posted) await prClient.reply(url, { kind: "conversation" }, `${changedTests(changes).join("\n")}\n${marker}`, ws.repo);
  };

  for (;;) {
    const breach = evaluateBudgets(run, config.budgets, clock());
    if (breach) return wait(breach.message, true);

    const remote = await fetchFollowUpHead(ws, signal);
    const remoteProblem = await checkFollowUpHead(run, ws, remote);
    if (remoteProblem) return wait(remoteProblem);
    const priorRemote = round.pendingIntegration?.remote ?? round.remoteHead;
    if (priorRemote && !await isAncestor(cwd, priorRemote, remote)) {
      return wait("the pull request branch was rewritten during the round");
    }
    if (round.pushing && await isAncestor(cwd, round.pushing, remote)) {
      await showChangedTests(round.pushing);
      finishPush(round.pushing);
      return;
    }

    const head = await git(cwd, ["rev-parse", "HEAD"]);
    if (!checkPlanImmutable(run, cwd).ok) return wait("the approved plan changed before the follow-up push");
    if (round.pendingIntegration || !await isAncestor(cwd, remote, head)) {
      const pending = round.pendingIntegration ?? { before: head, remote };
      checkpoint({ pendingIntegration: pending });
      const problem = await mergeFollowUpHead(ws, pending.remote, signal);
      if (problem) {
        // Keep the observed head for rewrite detection, but retry integration against a fresh fetch.
        checkpoint({ remoteHead: pending.remote, pendingIntegration: undefined });
        return wait(problem);
      }
      const after = await git(cwd, ["rev-parse", "HEAD"]);
      checkpoint({
        remoteHead: pending.remote,
        integrations: [...(round.integrations ?? []), { before: pending.before, after }],
        pendingIntegration: undefined,
      });
      continue;
    }
    if (head === remote) {
      checkpoint({ stage: "reply" });
      return;
    }
    checkpoint({ remoteHead: remote });
    if (await git(cwd, ["status", "--porcelain"])) return wait("the follow-up worktree must be clean before final checks");

    const plan = loadPlan();
    const results = await runCommands(cwd, pinned, { timeoutMs: config.budgets.maxCommandMs, signal });
    const failing = results.filter((r) => !r.ok).map((r) => r.name);
    const green = { ok: failing.length === 0, output: results.map((r) => r.output).join("\n") };
    const trace = await checkFinalTraceability(plan, cwd, { planDir: "openspec" }, green, ws.baseCommit, round.syncResult?.remote);
    const evidenceRef = green.ok ? undefined : saveCheckOutput(runFiles(store, run.id).evidence, failureFeedback(results));
    log.append({ type: "gate", gate: "final-verification", ok: green.ok, evidenceRef, data: { failing: failing.join(", ") } });
    log.append({ type: "gate", gate: "final-traceability", ok: trace.ok });
    if (await fetchFollowUpHead(ws, signal) !== remote) continue;
    if (!green.ok || !trace.ok) {
      const commands = evidenceRef ? [`${results.filter((r) => !r.ok).map((r) => r.timedOut ? timedOutText(r) : r.name).join("; ")} (details in ${evidenceRef})`] : [];
      return wait(`final checks failed: ${[...commands, ...trace.problems].join("; ")}`);
    }

    const state = await prClient.state(url, ws.repo);
    if (state.state === "unreadable") throw new PullRequestReadError(state.reason);
    if (state.state !== "open") {
      checkpoint({ stage: "reply" });
      return;
    }

    const risk = await roundRisk(ws, round, head, config.risk);
    const changedAssertions = run.testChanges?.some((c) => c.taskId === "follow-up" && c.round === run.followUp!.rounds);
    if (changedAssertions) risk.level = maxRisk(risk.level, "medium");
    const reasons = [...risk.reasons.map(({ why }) => why), ...(changedAssertions ? ["accepted test assertions were changed after a judgement"] : [])];
    log.append({ type: "risk", data: { computed: risk.level, effective: risk.level, reasons: reasons.join(" | ") } });

    if (await fetchFollowUpHead(ws, signal) !== remote) continue;
    if (await git(cwd, ["rev-parse", "HEAD"]) !== head || await git(cwd, ["status", "--porcelain"])) {
      return wait("the follow-up worktree changed after verification");
    }
    const exhausted = evaluateBudgets(run, config.budgets, clock());
    if (exhausted) return wait(exhausted.message, true);
    checkpoint({ pushing: head });
    try {
      await git(cwd, ["push", "--no-force", "--no-follow-tags", "origin", `${head}:refs/heads/${ws.branch}`], signal);
    } catch (error) {
      // A concurrent non-fast-forward update can win between the fetch and the push.
      if (await fetchFollowUpHead(ws, signal) !== remote) continue;
      throw error;
    }
    await showChangedTests(head);
    finishPush(head);
    return;
  }
}
