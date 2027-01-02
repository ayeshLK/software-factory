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

import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { planGate } from "../approval/plan-gate.js";
import { pushFollowUp } from "../approval/follow-up-push.js";
import { shipGate } from "../approval/ship-gate.js";
import { NoPromptError, type ApprovalChannel } from "../approval/channel.js";
import type { HarnessAdapter } from "../harness/types.js";
import { parallelBuildReport, preflight, type AdapterSet } from "../harness/preflight.js";
import { recordSessionExistence } from "../harness/session.js";
import { mergeFollowUpBase } from "../pipeline/base-merge.js";
import { buildFollowUp } from "../pipeline/follow-up.js";
import { freezeTests, type AcceptedTests } from "../pipeline/parallel.js";
import { treeHash } from "../pipeline/judgement.js";
import type { WorkItemInput } from "../pipeline/loop.js";
import { runTask } from "../pipeline/task.js";
import { BuiltinPlanner } from "../planning/builtin.js";
import type { ChatIO } from "../planning/chat.js";
import { OpenSpecPlanner } from "../planning/openspec.js";
import { type Planner, type PlanningMode } from "../planning/planner.js";
import { runPlanning } from "../planning/run.js";
import { selectPlanner, type PlannerChoice } from "../planning/select.js";
import { loadPromptSet, type PromptSet } from "../prompts/load.js";
import { evaluateBudgets, stopOnBreach } from "../run/budgets.js";
import { selectComments } from "../run/comments.js";
import { approveFollowUp, checkFollowUpHead, fetchFollowUpHead, finishClosedFollowUp, mergeFollowUpHead, startFollowUpLocked } from "../run/follow-up.js";
import { replyToFollowUp } from "../run/follow-up-replies.js";
import { loadFollowUpRequests, roundHasNoCoder, saveTriage, triageComments } from "../run/triage.js";
import { discardRetainedCoderStep, showRunState } from "../run/coder-report.js";
import { lockRun } from "../run/lock.js";
import { transition } from "../run/state.js";
import { allDone, blockedTasks, eligibleTasks } from "../run/tasks.js";
import { TerminalRunError, type RunStore } from "../run/store.js";
import { publisherBinding, testerBinding, type Config } from "../schemas/config.js";
import type { Plan } from "../schemas/plan.js";
import type { Run } from "../schemas/run.js";
import { EventLog } from "../trace/log.js";
import { runFiles } from "../trace/paths.js";
import { checkPlanImmutable } from "../verify/approval.js";
import { FACTORY_VERSION } from "../version.js";
import { enrolRun, isEnrolled, removeEnrolment, watcherRunning } from "../watch/registry.js";
import { BASE_FETCH_TIMEOUT_MS, branchFingerprint, createWorkspace, discardUncommitted, git, removeSetAside, reuseWorkspace, stashInterrupted, type BaseResolution } from "../workspace/git.js";
import { removeTree } from "../workspace/export.js";
import { refuseStagedIgnored, saveFailure, saveSnapshot, type Snapshot } from "../workspace/snapshot.js";
import { resumeInWorkspace } from "../workspace/resume.js";
import { needsSetup, runSetup } from "../workspace/setup.js";
import { PullRequestReadError, type PullRequestClient, type PullRequestComment } from "../workspace/ship.js";

export interface DriveDeps {
  /** The repository root the run works on. Configuration and project prompts are read from here, never from the run's branch. */
  repo: string;
  home: string;
  store: RunStore;
  config: Config;
  adapters: AdapterSet;
  channel: ApprovalChannel;
  prClient: PullRequestClient;
  /** Progress lines for the person at the terminal. */
  out?: (line: string) => void;
  terminal?: boolean;
  openPlanningChat?: () => ChatIO & { close(): void };
  clock?: () => Date;
  signal?: AbortSignal;
  /** A directory of user prompt files; the per-user default when unset. */
  userPromptDir?: string;
  /** Settings the project configuration sets less strictly than the user's, shown at the plan gate. */
  loosened?: string[];
  openspecBin?: string;
  /** The environment whose secret values are removed from kept text. Defaults to the current one. */
  env?: NodeJS.ProcessEnv;
}

export interface StartOptions {
  mode?: PlanningMode;
  planningUi?: Config["planning"]["ui"];
  planner?: PlannerChoice;
  baseBranch?: string;
  /** Make one tiny call per role binding before starting, to catch an unusable model early. */
  probe?: boolean;
}

export class StartError extends Error {}
export class ApprovalRefusedError extends Error {}

const stamp = (d: Date) => d.toISOString().replace(/[-:T]/g, "").slice(0, 14);

function makePlanner(kind: "openspec" | "builtin", prompts: PromptSet, bin?: string): Planner {
  return kind === "openspec" ? new OpenSpecPlanner(bin, prompts) : new BuiltinPlanner(prompts);
}

/** Say what the run starts from when that is not simply the tip of the remote branch, and record it in the trace. */
function recordBase(deps: DriveDeps, runId: string, base: BaseResolution & { branch: string }): void {
  const { branch, leftOut, reason } = base;
  if (leftOut > 0) {
    const [commits, are] = leftOut === 1 ? ["commit", "is"] : ["commits", "are"];
    deps.out?.(`${leftOut} local ${commits} on ${branch} ${are} not on origin/${branch} and ${are} not in this run`);
  }
  if (reason === "unreachable") {
    deps.out?.(`could not reach origin (the fetch failed or took longer than ${BASE_FETCH_TIMEOUT_MS / 1000} seconds): starting from the local ${branch} at ${base.commit.slice(0, 7)}, which may be behind`);
  } else if (reason === "missing") {
    deps.out?.(`origin has no branch ${branch}: starting from the local ${branch} at ${base.commit.slice(0, 7)}`);
  }
  const log = new EventLog(runFiles(deps.store, runId).events, runId, { factory: FACTORY_VERSION }, deps.clock);
  log.append({ type: "run.base", data: { source: base.source, commit: base.commit, leftOut, ...(reason ? { reason } : {}) } });
}

/** Create a run and drive it until it finishes or needs a person. */
export async function startRun(deps: DriveDeps, idea: string, options: StartOptions = {}): Promise<Run> {
  const { store, config } = deps;
  const problems = await preflight(config, { adapters: deps.adapters, probe: options.probe, cwd: deps.repo });
  if (problems.length > 0) throw new StartError(`cannot start:\n${problems.map((p) => `  - ${p.role} (${p.harness} ${p.model}): ${p.reason}`).join("\n")}`);
  if (options.probe) deps.out?.(await parallelBuildReport(config, deps.adapters));
  const now = (deps.clock ?? (() => new Date()))();
  const runId = `${stamp(now)}-${Math.random().toString(16).slice(2, 6)}`;
  // Load prompts first: a bad prompt file stops the run before anything is created.
  loadPrompts(deps);
  store.create(runId, []);
  const lock = lockRun(store, runId);
  try {
    const bases: (BaseResolution & { branch: string })[] = [];
    const ws = await createWorkspace(deps.repo, runId, {
      baseBranch: options.baseBranch ?? config.baseBranch, fetchBase: true, onBase: (b) => bases.push(b),
    });
    store.setWorkspace(runId, ws);
    for (const base of bases) recordBase(deps, runId, base);
    store.patch(runId, {
      idea, planningMode: options.mode ?? config.planning.mode,
      planningUi: options.planningUi ?? config.planning.ui,
    });
    const kind = (await selectPlanner(deps.repo, { override: options.planner, openspecBin: deps.openspecBin })).name;
    store.patch(runId, { plannerKind: kind });
    deps.out?.(`run ${runId}: branch ${ws.branch} from ${ws.baseBranch}, ${kind} planner`);
    return await driveLocked(deps, runId);
  } finally {
    lock.release();
  }
}

function loadPrompts(deps: DriveDeps): PromptSet {
  return loadPromptSet({
    projectDir: join(deps.repo, deps.config.risk.promptDir),
    userDir: deps.userPromptDir,
    allowReplace: deps.config.prompts.allowReplace,
  });
}

const FEEDBACK = "plan-feedback.txt";

function redactionOf({ config, env }: DriveDeps) {
  return { patterns: config.trace.redactPatterns, envNames: config.trace.redactEnv, env };
}

/**
 * Advance a run from its persisted state until it is done, failed, or waiting for a person.
 * Safe to call again after any interruption: everything it needs is on disk.
 */
export async function drive(deps: DriveDeps, runId: string): Promise<Run> {
  const lock = lockRun(deps.store, runId);
  try {
    return await driveLocked(deps, runId);
  } finally {
    lock.release();
  }
}

/** Check an enrolled run and drive any eligible round under the same lock. */
export async function checkWatchedRun(deps: DriveDeps, runId: string): Promise<"keep" | "remove"> {
  const { store, repo, config: { followUp }, prClient, signal } = deps;
  const clock = deps.clock ?? (() => new Date());
  const lock = lockRun(store, runId);
  try {
    if (!isEnrolled(deps.home, repo, runId)) return "remove";
    let run = store.load(runId);
    const url = run.pullRequestUrl;
    if (!url) return "remove";
    const checkComments = run.state === "done" && followUp.enabled;
    const facts = checkComments ? await prClient.facts(url, repo) : undefined;
    const pull = facts ?? await prClient.state(url, repo);
    signal?.throwIfAborted();
    if (pull.state === "unreadable") throw new PullRequestReadError(pull.reason);
    if (pull.state !== "open") {
      if (run.followUp?.active) store.save(finishClosedFollowUp(run, clock()));
      return "remove";
    }
    if (!followUp.enabled) return "keep";

    const log = new EventLog(runFiles(store, runId).events, runId, { factory: FACTORY_VERSION }, clock);
    if (facts?.state === "open") {
      const skipped: Pick<PullRequestComment, "id" | "author" | "url" | "createdAt">[] = [];
      const comments = await selectComments(facts, {
        handled: run.followUp?.handled ?? [],
        self: facts.viewerLogin ?? "",
        accept: followUp.comments,
        permission: (login) => prClient.permission(url, login, repo),
        onSkipped: (comment) => skipped.push(comment),
      });
      const now = clock();
      const cutoff = now.getTime() - followUp.settleMinutes * 60_000;
      const reported = skipped.filter(({ createdAt }) => Date.parse(createdAt) <= cutoff);
      if (reported.length) {
        // Saved before any warning or round. Saving moves updatedAt, so the idle time up to now is counted here.
        run = store.save({
          ...run,
          waitedMs: run.waitedMs + Math.max(0, now.getTime() - Date.parse(run.updatedAt)),
          followUp: {
            ...run.followUp,
            rounds: run.followUp?.rounds ?? 0,
            handled: [...(run.followUp?.handled ?? []), ...reported.map(({ id }) => id)],
            open: [...(run.followUp?.open ?? []), ...reported.map(({ id, url }) => ({ commentId: id, url, suspicious: true as const }))],
          },
        });
        for (const { author: { login }, url } of reported) {
          deps.out?.(`warning: skipped a comment by ${login ? `@${login}` : "an unknown account"}: it may contain hidden text`);
          deps.out?.(`  ${url}`);
        }
      }
      const settled = comments.every(({ createdAt }) => Date.parse(createdAt) <= cutoff);
      const commentIds = settled ? comments.slice(0, 20).map(({ id }) => id) : [];
      if (!commentIds.length && facts.mergeable !== "conflicting") return "keep";
      signal?.throwIfAborted();
      run = startFollowUpLocked(store, runId, {
        maxRounds: followUp.maxRounds, now, log, commentIds,
      });
    }

    if (!run.followUp?.active || (run.state !== "building" && run.state !== "shipping")) return "keep";
    try {
      await driveLocked(deps, runId);
    } catch (error) {
      if (signal?.aborted || error instanceof PullRequestReadError) throw error;
      const latest = store.load(runId);
      const active = latest.followUp?.active;
      if (active && (latest.state === "building" || latest.state === "shipping")) {
        const failures = (active.failures ?? 0) + 1;
        const updated = { ...latest, followUp: { ...latest.followUp!, active: { ...active, failures } } };
        if (failures >= 3) {
          const message = error instanceof Error ? error.message : String(error);
          const stopped = transition(updated, "awaiting_human", clock(), {
            reason: `follow-up failed three times: ${message}`, resumeTo: latest.state,
          });
          store.save({ ...stopped, coderReport: active.stage === "ship" ? active.coder : undefined });
          log.append({ type: "follow-up.waiting", data: { stage: active.stage } });
        } else store.save(updated);
      }
      throw error;
    } finally {
      // The round was not waiting when it was driven, so a wait found now is a new stop, reported this once.
      const latest = store.load(runId);
      if (latest.state === "awaiting_human") showRunState(store, latest, deps.out ?? (() => {}), "software-factory ");
    }
    return "keep";
  } finally {
    lock.release();
  }
}

async function driveLocked(deps: DriveDeps, runId: string): Promise<Run> {
  const { store, config } = deps;
  const out = deps.out ?? (() => {});
  const clock = deps.clock ?? (() => new Date());
  const files = runFiles(store, runId);
  const log = new EventLog(files.events, runId, { factory: FACTORY_VERSION }, clock);
  const prompts = loadPrompts(deps);
  const ws = await reuseWorkspace(requireWorkspace(store.load(runId)));
  const binding = (role: "planner" | "coder" | "tester" | "reviewer") => {
    const { harness, model } = role === "tester" ? testerBinding(config.roles) : config.roles[role];
    return { adapter: deps.adapters[harness], model };
  };

  for (;;) {
    deps.signal?.throwIfAborted();
    const run = store.load(runId);
    if (run.followUp?.active && (run.state === "building" || run.state === "shipping")) {
      const stopped = await advanceRound(deps, run, requireWorkspace(run), prompts, log, clock);
      if (stopped) return stopped;
      continue;
    }
    switch (run.state) {
      case "planning": {
        const planner = makePlanner(run.plannerKind ?? "builtin", prompts, deps.openspecBin);
        const feedbackFile = join(files.dir, FEEDBACK);
        const feedback = existsSync(feedbackFile) ? readFileSync(feedbackFile, "utf8") : undefined;
        const b = binding("planner");
        const requested = run.planningMode ?? "headless";
        const mode = deps.terminal ? requested : "headless";
        if (requested !== mode) {
          log.append({ type: "plan.mode", data: { requested, used: mode, reason: "no-terminal" } });
          store.patch(runId, { planningMode: mode });
          out("Planning is headless because no terminal is attached.");
        }
        out(`planning with ${b.adapter.name} ${b.model} (${mode})...`);
        const ui = run.planningUi ?? config.planning.ui;
        const chatIO = mode === "interactive" && ui === "chat" ? deps.openPlanningChat?.() : undefined;
        const res = await runPlanning({
          idea: run.idea ?? "", workspace: ws.path, planner, adapter: b.adapter, model: b.model, mode, ui, chatIO, feedback, log,
        }).finally(() => {
          chatIO?.close();
        });
        if (!res.ok) {
          store.move(runId, "awaiting_human", { reason: `planning failed (${res.reason}): ${res.problems.join("; ").slice(0, 600)}`, resumeTo: "planning" });
          out(`planning did not produce a valid plan:\n${res.problems.map((p) => `  - ${p}`).join("\n")}`);
          return store.load(runId);
        }
        rmSync(feedbackFile, { force: true });
        store.patch(runId, { change: res.change });
        store.setTasks(runId, res.plan.tasks.map((t) => ({ id: t.id, description: t.description, dependsOn: t.dependsOn })));
        store.move(runId, "awaiting_plan_approval");
        break;
      }

      case "awaiting_plan_approval": {
        const r = await planGate({
          store, runId, workspace: ws, change: run.change!, channel: deps.channel, log, notes: prompts.describeCustomizations(), loosened: deps.loosened,
        }).catch((error: unknown) => {
          if (!(error instanceof NoPromptError)) throw error;
          out(`Answer the plan approval in a terminal with \`software-factory resume ${runId}\`.`);
        });
        if (!r) return run;
        if (!r.approved) {
          // Keep the human's reason for the next planning attempt, and start it from a clean plan directory.
          writeFileSync(join(files.dir, FEEDBACK), `The plan was rejected by ${r.decision.by}${r.decision.comment ? `: ${r.decision.comment}` : "."}`);
          await discardUncommitted(ws);
          rmSync(files.planDraft, { recursive: true, force: true });
          out(`plan rejected. Run \`resume ${runId}\` to plan again with your feedback.`);
          return store.load(runId);
        }
        out(`plan approved by ${r.decision.by}${r.edits.changed ? ` (edited: ${r.edits.files.join(", ")})` : ""}`);
        break;
      }

      case "building": {
        const planner = makePlanner(run.plannerKind ?? "builtin", prompts, deps.openspecBin);
        const plan = planner.load(ws.path, run.change!);
        if (allDone(run)) {
          const stop = await shipNow(deps, runId, plan, ws, log, prompts);
          if (stop) return stop;
          break;
        }
        if (needsSetup(run)) {
          const pinnedSetup = run.pinnedSetup!;
          out(`setup ${pinnedSetup.name}: ${pinnedSetup.command}`);
          const setup = await runSetup(ws, pinnedSetup, { evidenceDir: files.evidence, timeoutMs: config.budgets.maxCommandMs });
          log.append({ type: "gate", gate: "setup", ok: setup.ok, evidenceRef: setup.evidenceRef });
          if (!setup.ok) {
            store.move(runId, "awaiting_human", { reason: `${setup.reason}${setup.evidenceRef ? ` (details in ${setup.evidenceRef})` : ""}`, resumeTo: "building" });
            return store.load(runId);
          }
          store.save({ ...store.load(runId), setupDoneAt: clock().toISOString() });
        }
        const next = eligibleTasks(run)[0];
        if (!next) {
          const stuck = blockedTasks(run).map((t) => t.id);
          store.move(runId, "awaiting_human", { reason: `no task can run${stuck.length ? `; blocked: ${stuck.join(", ")}` : ""}`, resumeTo: "building" });
          return store.load(runId);
        }
        const task = plan.tasks.find((t) => t.id === next.id)!;
        out(`task ${task.id}: ${task.description}`);
        const outcome = await runTask({
          store, runId, workspace: ws, plan, task, coder: binding("coder"), tester: binding("tester"), reviewer: binding("reviewer"), checker: blindChecker(binding, ownPublisher(config, deps.adapters)), budgets: config.budgets, log, retrySession: config.retrySession,
          prompts, evidenceDir: files.evidence, clock, redaction: redactionOf(deps),
        });
        if (outcome.status === "done") out(`  done in ${outcome.attempts} attempt(s)`);
        else {
          out(outcome.status === "escalated" ? `  needs a person: ${outcome.reason}` : `  stopped: ${outcome.reason}`);
          return finish(deps, runId, log);
        }
        break;
      }

      case "shipping": {
        const planner = makePlanner(run.plannerKind ?? "builtin", prompts, deps.openspecBin);
        const stop = await shipNow(deps, runId, planner.load(ws.path, run.change!), ws, log, prompts);
        if (stop) return stop;
        break;
      }

      case "awaiting_human":
        return run;

      case "done":
      case "failed":
        return finish(deps, runId, log);
    }
  }
}

const NEXT_ROUND_STAGE = {
  sync: "merge",
  merge: "triage",
  triage: "build",
  build: "ship",
} as const;

/** Checkpoint each stage before advancing to the next one. */
async function advanceRound(deps: DriveDeps, run: Run, ws: NonNullable<Run["workspace"]>, prompts: PromptSet, log: EventLog, clock: () => Date): Promise<Run | undefined> {
  const { store, config } = deps;
  const followUp = run.followUp!;
  const active = followUp.active!;
  if (active.stage === "reply") return replyToFollowUp(deps, run, log, clock);
  const plan = () => makePlanner(run.plannerKind ?? "builtin", prompts, deps.openspecBin).load(ws.path, run.approval!.change);
  const agent = (role: "planner" | "coder" | "tester" | "reviewer") => {
    const { harness, model } = role === "tester" ? testerBinding(config.roles) : config.roles[role];
    return { adapter: deps.adapters[harness], model };
  };
  const workItem: WorkItemInput = {
    store, runId: run.id, workspace: ws, coder: agent("coder"), tester: agent("tester"), reviewer: agent("reviewer"), checker: blindChecker(agent, ownPublisher(config, deps.adapters)),
    budgets: config.budgets, log, retrySession: config.retrySession, prompts, evidenceDir: runFiles(store, run.id).evidence,
    clock, signal: deps.signal, redaction: redactionOf(deps),
  };
  const now = clock();
  const breach = evaluateBudgets(run, config.budgets, now);
  if (breach) {
    const stopped = store.save(stopOnBreach(discardRetainedCoderStep(store, run), breach, now));
    log.append({ type: "follow-up.waiting", data: { budget: breach.kind } });
    return stopped;
  }
  if (active.stage === "ship") return pushFollowUp(deps, run, ws, plan, log, clock);
  if (active.stage === "sync") {
    const remoteHead = await fetchFollowUpHead(ws, deps.signal);
    const reason = await checkFollowUpHead(run, ws, remoteHead) ?? await mergeFollowUpHead(ws, remoteHead, deps.signal);
    if (reason) {
      const stopped = store.save(transition(run, "awaiting_human", clock(), { reason, resumeTo: "building" }));
      log.append({ type: "follow-up.waiting", data: { stage: "sync" } });
      return stopped;
    }
    const syncResult = { remote: remoteHead, head: await git(ws.path, ["rev-parse", "HEAD"]) };
    store.save({ ...run, followUp: { ...followUp, active: { ...active, remoteHead, syncResult } } });
  }
  if (active.stage === "merge" && config.followUp.enabled) {
    const facts = active.merge ? undefined : await deps.prClient.facts(run.pullRequestUrl!, deps.repo);
    if (facts?.state === "unreadable") throw new PullRequestReadError(facts.reason);
    if (active.merge || (facts?.state === "open" && facts.mergeable === "conflicting")) {
      await mergeFollowUpBase(workItem, plan);
      const latest = store.load(run.id);
      return latest.state === "awaiting_human" ? latest : undefined;
    }
  }
  if (active.stage === "triage") {
    const url = run.pullRequestUrl!;
    const facts = config.followUp.enabled ? await deps.prClient.facts(url, deps.repo) : { state: "closed" as const };
    if (facts.state === "unreadable") throw new PullRequestReadError(facts.reason);
    const ids = active.commentIds && new Set(active.commentIds);
    const comments = facts.state === "open" ? (await selectComments(facts, {
      handled: followUp.handled ?? [],
      self: facts.viewerLogin ?? "",
      accept: config.followUp.comments,
      permission: (login) => deps.prClient.permission(url, login, deps.repo),
    })).filter(({ id }) => !ids || ids.has(id)).slice(0, 20) : [];

    if (comments.length) {
      if (!checkPlanImmutable(run, ws.path).ok) {
        return store.save(transition(run, "awaiting_human", clock(), { reason: "the approved plan changed before comment triage", resumeTo: "building" }));
      }
      const { harness, model } = config.roles.reviewer;
      const result = await triageComments({
        store, run, workspace: ws, plan: plan(), comments, agent: { adapter: deps.adapters[harness], model },
        prompts, budgets: config.budgets, clock, log, signal: deps.signal,
      });
      if ("stopped" in result) return result.stopped;
      const { decisions } = result;
      saveTriage(store, run.id, comments, decisions);
      const urls = new Map(comments.map(({ id, url }) => [id, url]));
      const open = decisions.flatMap((decision) => {
        const suspicious = decision.decision === "decline" && decision.reason === "suspicious";
        if (decision.decision !== "person" && !suspicious) return [];
        return [{ commentId: decision.id, url: urls.get(decision.id)!, ...(suspicious ? { suspicious: true as const } : {}) }];
      });
      const handled = decisions.filter(({ decision }) => decision !== "fix").map(({ id }) => id);
      store.save({
        ...store.load(run.id),
        followUp: {
          ...followUp,
          handled: [...(followUp.handled ?? []), ...handled],
          open: [...(followUp.open ?? []), ...open],
          active: { ...active, stage: "build" },
        },
      });
      const counts = { fix: 0, decline: 0, person: 0, none: 0 };
      for (const { decision } of decisions) counts[decision]++;
      log.append({ type: "follow-up.filter", data: { round: followUp.rounds, ...counts } });
      return;
    }
    saveTriage(store, run.id, [], []);
    log.append({ type: "follow-up.filter", data: { round: followUp.rounds, fix: 0, decline: 0, person: 0, none: 0 } });
  }
  if (active.stage === "build") {
    if (!active.buildBase) {
      const buildBase = await git(ws.path, ["rev-parse", "HEAD"]);
      store.save({ ...run, followUp: { ...followUp, active: { ...active, buildBase } } });
    }
    const requests = loadFollowUpRequests(store, run.id);
    if (requests.length) {
      if (!checkPlanImmutable(run, ws.path).ok) {
        return store.save(transition(run, "awaiting_human", clock(), { reason: "the approved plan changed before the follow-up build", resumeTo: "building" }));
      }
      // Re-enter the shared loop from a clean baseline so an interrupted implementation cannot invalidate the red check.
      // Work a person has just answered about is carried on, not set aside.
      if (!store.load(run.id).judgement?.answer) await stashInterrupted(ws, `follow-up of ${run.id}`);
      const outcome = await buildFollowUp(workItem, plan(), requests);
      if (outcome.status !== "done") return store.load(run.id);
    }
  }
  const stage = NEXT_ROUND_STAGE[active.stage];
  // The build loop may have recorded calls and attempts.
  const latest = store.load(run.id);
  const next = stage === "ship" ? transition(latest, "shipping", clock()) : latest;
  store.save({ ...next, followUp: { ...latest.followUp!, active: { ...latest.followUp!.active!, stage } } });
}

function requireWorkspace(run: Run): NonNullable<Run["workspace"]> {
  if (!run.workspace) throw new Error(`run ${run.id} has no workspace`);
  return run.workspace;
}

/** Record whether the sessions this run referenced still exist, once, when the run has ended. */
function finish(deps: DriveDeps, runId: string, log: EventLog): Run {
  const run = deps.store.load(runId);
  if ((run.state === "done" || run.state === "failed") && !log.read().some((e) => e.type === "session.check")) {
    const refs = new Map<string, { taskId?: string; ref: NonNullable<ReturnType<EventLog["read"]>[number]["sessionRef"]> }>();
    for (const e of log.read()) if (e.sessionRef) refs.set(`${e.sessionRef.harness}/${e.sessionRef.sessionId}`, { taskId: e.taskId, ref: e.sessionRef });
    recordSessionExistence(log, [...refs.values()]);
  }
  return run;
}

const BLOCKED_HINT = "Fix the problems on the run's branch and commit them, then approve; or approve without a change to run the checks again (useful after upgrading the factory or repairing the environment); or reject the run.";

export interface HumanDecider {
  by: string;
  via: "cli" | "dashboard";
}

function recordHumanDecision(store: RunStore, runId: string, decider: HumanDecider, approved: boolean, now: Date): void {
  const log = new EventLog(runFiles(store, runId).events, runId, { factory: FACTORY_VERSION }, () => now);
  log.append({
    type: "approval",
    gate: "human",
    role: "approver",
    ok: approved,
    data: { by: decider.by, via: decider.via, at: now.toISOString(), automated: false },
  });
}

/** The publisher's harness and model: its own binding, or the reviewer's. */
function publisherAgent(deps: DriveDeps): { adapter: HarnessAdapter; model: string } {
  const b = publisherBinding(deps.config.roles);
  return { adapter: deps.adapters[b.harness], model: b.model };
}

async function shipNow(deps: DriveDeps, runId: string, plan: Plan, ws: NonNullable<Run["workspace"]>, log: EventLog, prompts: PromptSet): Promise<Run | undefined> {
  const result = await shipGate({
    store: deps.store, runId, workspace: ws, plan, riskConfig: deps.config.risk, log,
    client: deps.prClient, publisher: { agent: publisherAgent(deps), budgets: deps.config.budgets, titlePattern: deps.config.pullRequest.titlePattern, prompts }, evidenceDir: runFiles(deps.store, runId).evidence, verifyTimeoutMs: deps.config.budgets.maxCommandMs, clock: deps.clock,
  });
  const out = deps.out ?? (() => {});
  switch (result.status) {
    case "pr_opened":
      out(`pull request opened (${result.risk} risk): ${result.url}${result.note ? `\n${result.note}` : ""}\nThe factory does not merge it; review and merge it yourself.`);
      if (deps.config.followUp.enabled) {
        try {
          enrolRun(deps.home, deps.repo, runId);
          if (!watcherRunning(deps.home)) out("Run `software-factory watch` to start watching for follow-up work.");
        } catch (error) {
          out(`Could not set up follow-up watching for run ${runId}: ${(error as Error).message}`);
        }
      }
      return finish(deps, runId, log);
    case "stopped":
      out(`${result.reason}; nothing was shipped`);
      return finish(deps, runId, log);
    case "no_remote":
      out(`${result.message}`);
      return finish(deps, runId, log);
    case "blocked": {
      const advice = result.unclaimed.length > 0 ? [
        "Commit a test for each unclaimed scenario on the run's branch, then approve the run.",
        "Add these claims to the tests using your test language's comment syntax.",
        ...result.unclaimed.map((id) => `  // scenario: ${id}`),
      ] : [];
      out([
        "the final checks failed, so nothing was shipped:",
        ...result.problems.map((p) => `  - ${p}`),
        ...advice,
        BLOCKED_HINT,
      ].join("\n"));
      return deps.store.load(runId);
    }
  }
}

/** A model other than the reviewer's, the planner's first; the reviewer's own when every role uses it. */
function blindChecker<A extends { model: string }>(binding: (role: "planner" | "coder" | "tester" | "reviewer") => A, publisher?: A): A {
  const reviewer = binding("reviewer");
  return [...(["planner", "coder", "tester"] as const).map(binding), ...(publisher ? [publisher] : [])].find((b) => b.model !== reviewer.model) ?? reviewer;
}

/** The publisher's own binding, when one is configured: one more model the blind check may use. */
function ownPublisher(config: DriveDeps["config"], adapters: DriveDeps["adapters"]) {
  const bound = config.roles.publisher;
  return bound ? { adapter: adapters[bound.harness], model: bound.model } : undefined;
}

/** The run's reported conflicts, with the one a person was asked about ended as said. */
function endOpenConflict(run: Run, ending: "kept" | "taken" | "restarted"): Run["conflicts"] {
  return run.conflicts?.map((c) => (c.ending ? c : { ...c, ending }));
}

/** A person's answer to "who is at fault". */
export interface FaultAnswer {
  fault: "code" | "test" | "both";
  note?: string;
}

/** A person's answer to a conflict between a review and the design. */
export interface ConflictAnswer {
  conflict: "keep-design" | "take-review";
}

/**
 * Save the work an approval is about to set aside, with the accepted tests a failed save left in the tester's folder,
 * as a snapshot of the task that starts again. Refuses the approval when it cannot be saved. `traceSaved` logs the
 * snapshot, and is for the caller to call once the decision is recorded.
 */
async function saveSetAside({ store, out, clock = () => new Date() }: Pick<DriveDeps, "store" | "out" | "clock">, run: Run, ws: NonNullable<Run["workspace"]>): Promise<{ run: Run; traceSaved?: () => void }> {
  const taskId = (run.tasks.find((t) => t.status === "in_progress") ?? run.tasks.find((t) => t.status !== "done"))!.id;
  // Opened for each event: the decision is logged in between, and a log opened earlier would repeat its number.
  const log = () => new EventLog(runFiles(store, run.id).events, run.id, { factory: FACTORY_VERSION }, clock);
  const { testsDir, tests = [] } = run.unsavedWork ?? {};
  let made: Snapshot | undefined;
  try {
    await refuseStagedIgnored(ws);
    let accepted: AcceptedTests | undefined;
    // Only a folder that is gone is skipped: one that cannot be reached throws here, and the approval is refused.
    if (testsDir && statSync(testsDir, { throwIfNoEntry: false })) accepted = freezeTests(testsDir, tests);
    else if (testsDir) out?.(`the tester's folder ${testsDir} is gone, so its accepted tests are not saved`);
    made = await saveSnapshot(ws, run.id, taskId, accepted);
  } catch (error) {
    log().append({ type: "snapshot", ok: false, taskId });
    throw new ApprovalRefusedError(`run ${run.id} was not approved, because the uncommitted work of task ${taskId} could not be saved: ${saveFailure(error)}. It is still in the worktree ${ws.path}`);
  }
  if (!made) return { run };
  const { files } = made;
  out?.(`the uncommitted work of task ${taskId} was saved in ${made.file}; \`software-factory status ${run.id}\` shows how to get it back. Commit fixes on the run's branch to keep them in the run`);
  return {
    run: store.save({ ...run, snapshots: [...(run.snapshots ?? []).filter((s) => s.file !== made.file), { taskId, ...made, at: clock().toISOString() }] }),
    traceSaved: () => void log().append({ type: "snapshot", ok: true, taskId, data: { files } }),
  };
}

/**
 * A person has looked at a run that stopped for them and wants it to go on. Tasks that ran out of retries get a
 * fresh allowance, because the decision to continue is theirs. The caller holds the driver lock.
 */
export async function approveRun(deps: Pick<DriveDeps, "store" | "out" | "clock">, runId: string, decider: HumanDecider, answer?: FaultAnswer | ConflictAnswer): Promise<Run> {
  const { store } = deps;
  let run = store.load(runId);
  const waiting = run.state === "awaiting_human" && run.resumeTo;
  // An answer that does not fit says so, whatever state the run is in.
  if (answer && "conflict" in answer && !run.conflict) {
    throw new ApprovalRefusedError(`run ${runId} did not stop on a conflict with the design; ${waiting ? `approve it without --${answer.conflict}` : `it is ${run.state} and nothing is waiting for a person`}`);
  }
  if (!waiting) throw new ApprovalRefusedError(`run ${runId} is ${run.state}; nothing is waiting for a person`);
  if (answer && "conflict" in answer) {
    const { conflict } = run;
    if (!conflict || !run.workspace) throw new ApprovalRefusedError(`run ${runId} did not stop on a conflict with the design; approve it without --${answer.conflict}`);
    if ((await treeHash(run.workspace.path)) !== conflict.tree) {
      throw new ApprovalRefusedError(`the worktree of run ${runId} changed while it waited, so the answer was not taken; restore it, or approve without --${answer.conflict} to start the task again`);
    }
    const clock = deps.clock ?? (() => new Date());
    // First, before the answer is traced or saved: if the decision cannot be recorded, the conflict stays open for another try.
    recordHumanDecision(store, runId, decider, true, clock());
    new EventLog(runFiles(store, runId).events, runId, { factory: FACTORY_VERSION }, clock)
      .append({ type: "gate", gate: "conflict-answer", ok: true, taskId: conflict.taskId, data: { answer: answer.conflict } });
    // One write: an answer saved without leaving the stop could be answered again, against the ending already recorded.
    return store.save(transition({
      ...run,
      conflict: { ...conflict, answer: answer.conflict },
      conflicts: endOpenConflict(run, answer.conflict === "keep-design" ? "kept" : "taken"),
      tasks: run.tasks.map((t) => (t.id === conflict.taskId ? { ...t, status: "pending" as const, attempts: 0 } : t)),
    }, run.resumeTo!, clock()));
  }
  if (answer) {
    const judgement = run.judgement;
    if (!judgement || !run.workspace) throw new ApprovalRefusedError(`run ${runId} did not stop to ask who is at fault; approve it without --fault`);
    if (answer.fault === "code" && roundHasNoCoder(store, run)) {
      throw new ApprovalRefusedError(`the follow-up round of run ${runId} has no coder, because it holds test requests alone; answer with --fault test or --fault both, or approve without --fault to start the round again`);
    }
    if ((await treeHash(run.workspace.path)) !== judgement.tree) {
      throw new ApprovalRefusedError(`the worktree of run ${runId} changed while it waited, so the answer was not taken; restore it, or approve without --fault to start the task again`);
    }
    const clock = deps.clock ?? (() => new Date());
    const answered = { ...run, judgement: { ...judgement, answer: answer.fault, ...(answer.note ? { note: answer.note } : {}) } };
    new EventLog(runFiles(store, runId).events, runId, { factory: FACTORY_VERSION }, clock)
      .append({ type: "gate", gate: "judge-answer", ok: true, taskId: judgement.taskId, data: { fault: answer.fault, judged: judgement.fault } });
    store.save(run.followUp?.active
      ? approveFollowUp(answered, clock())
      : { ...answered, tasks: run.tasks.map((t) => (t.id === judgement.taskId ? { ...t, status: "pending" as const, attempts: 0 } : t)) });
    recordHumanDecision(store, runId, decider, true, clock());
    return run.followUp?.active ? store.load(runId) : store.resolveHuman(runId);
  }
  // A timeout stop whose work is as the run left it keeps that work, and only runs the checks again. Work edited since
  // was never checked against the protected tests, so it is set aside as at any other stop.
  const timedOut = run.judgement?.timedOut && run.workspace ? run.judgement : undefined;
  const changed = timedOut !== undefined && (await treeHash((await reuseWorkspace(run.workspace!)).path)) !== timedOut.tree;
  if (timedOut && !changed) {
    const clock = deps.clock ?? (() => new Date());
    const answered = { ...run, judgement: { ...timedOut, answer: "recheck" as const } };
    store.save(run.followUp?.active
      ? approveFollowUp(answered, clock())
      : { ...answered, tasks: run.tasks.map((t) => (t.id === timedOut.taskId ? { ...t, status: "pending" as const, attempts: 0 } : t)) });
    recordHumanDecision(store, runId, decider, true, clock());
    return run.followUp?.active ? store.load(runId) : store.resolveHuman(runId);
  }
  // A plain approval starts a plan task again. Its work is saved first, so that a refusal changes nothing.
  const restarting = !run.followUp?.active && run.tasks.some((t) => t.status !== "done");
  const restartWs = restarting && run.workspace ? await reuseWorkspace(run.workspace) : undefined;
  const setAside = restartWs ? await saveSetAside(deps, run, restartWs) : undefined;
  if (setAside) run = setAside.run;
  if (changed) {
    deps.out?.(`the worktree of run ${runId} changed while it waited, so the checks are not run on it; ${run.followUp?.active ? "the follow-up round starts again, and its uncommitted work is stashed first (see `git stash list`)" : `task ${timedOut.taskId} starts again`}`);
  }
  if (run.judgement) run = store.save({ ...run, judgement: undefined });
  // A conflict ends here too, so this decision is also recorded before anything is saved.
  const settlesConflict = run.conflict !== undefined;
  if (settlesConflict) {
    recordHumanDecision(store, runId, decider, true, deps.clock?.() ?? new Date());
    run = store.save({ ...run, conflict: undefined, conflicts: endOpenConflict(run, "restarted") });
  }
  if (run.followUp?.active) {
    const clock = deps.clock ?? (() => new Date());
    const next = store.save(approveFollowUp(run, clock()));
    if (run.followUp.active.roundLimit) {
      const log = new EventLog(runFiles(store, runId).events, runId, { factory: FACTORY_VERSION }, clock);
      log.append({ type: "follow-up.start", data: { round: next.followUp!.rounds } });
    }
    recordHumanDecision(store, runId, decider, true, clock());
    return next;
  }
  if (!restarting && run.workspace && (await unchangedSinceBlocked(deps, run))) {
    deps.out?.("nothing on the run's branch has changed since the final checks blocked it, so they will run again; they only pass if the cause was outside the branch (for example an older factory version or the environment)");
  }
  // The unfinished work is saved, so retries start from the last commit, preserving any committed fixes.
  if (restartWs) {
    await removeSetAside(restartWs);
    if (run.unsavedWork?.testsDir) removeTree(run.unsavedWork.testsDir);
    run = { ...run, unsavedWork: undefined };
  }
  store.save({ ...run, tasks: run.tasks.map((t) => (t.status === "done" ? t : { ...t, status: "pending" as const, attempts: 0 })) });
  if (!settlesConflict) recordHumanDecision(store, runId, decider, true, deps.clock?.() ?? new Date());
  setAside?.traceSaved?.();
  return store.resolveHuman(runId);
}

export async function approveAndContinue(deps: DriveDeps, runId: string, decider: HumanDecider, answer?: FaultAnswer | ConflictAnswer): Promise<Run> {
  const lock = lockRun(deps.store, runId);
  try {
    await approveRun(deps, runId, decider, answer);
    return await driveLocked(deps, runId);
  } finally {
    lock.release();
  }
}

/** True when the last final check blocked the run and the branch still matches what was checked. */
export async function unchangedSinceBlocked(deps: Pick<DriveDeps, "store">, run: Run): Promise<boolean> {
  const log = new EventLog(runFiles(deps.store, run.id).events, run.id, { factory: FACTORY_VERSION });
  const last = log.read().filter((e) => e.gate === "final-traceability").at(-1);
  const recorded = last?.data?.fingerprint;
  if (!last || typeof recorded !== "string") return false;
  const ws = await reuseWorkspace(run.workspace!).catch(() => undefined);
  return ws !== undefined && (await branchFingerprint(ws.path)) === recorded;
}

/** A person gives up on a run that stopped for them. The caller holds the driver lock. */
export function rejectRun(store: RunStore, runId: string, reason: string, decider: HumanDecider, now: Date = new Date()): Run {
  const run = store.load(runId);
  if (run.state !== "awaiting_human") throw new Error(`run ${runId} is ${run.state}; only a run waiting for a person can be rejected`);
  if (run.followUp?.active) throw new ApprovalRefusedError(`run ${runId} is in a follow-up round; reject it with \`software-factory reject ${runId}\` in its repository`);
  const rejected = store.move(runId, "failed", { reason: `rejected by a person: ${reason}` });
  recordHumanDecision(store, runId, decider, false, now);
  return rejected;
}

/** A person gives up on a follow-up round that stopped for them. The caller holds the driver lock. */
export async function rejectFollowUpRound(
  { store, home, repo }: Pick<DriveDeps, "store" | "home" | "repo">,
  runId: string, reason: string, decider: HumanDecider, now: Date = new Date(),
): Promise<{ run: Run; savedRef?: string; stashed?: boolean }> {
  const run = store.load(runId);
  if (run.state !== "awaiting_human") throw new Error(`run ${runId} is ${run.state}; only a run waiting for a person can be rejected`);
  const followUp = run.followUp;
  if (!followUp?.active) throw new Error(`run ${runId} is not in a follow-up round`);
  let savedRef: string | undefined;
  let stashed = false;
  if (!followUp.active.roundLimit) {
    if (!run.workspace || !followUp.lastPushedCommit) throw new Error(`run ${runId} has no recorded workspace or last pushed commit`);
    const ws = await reuseWorkspace(run.workspace);
    const head = await git(ws.path, ["rev-parse", "HEAD"]);
    const { active } = followUp;
    const remote = active.pushedCommit ?? active.pendingIntegration?.remote ?? active.remoteHead ?? followUp.lastPushedCommit;
    const pushed = await git(ws.path, ["merge-base", head, remote]);
    const ref = `refs/factory/${runId}/round-${followUp.rounds}`;
    // Git cannot stash unmerged entries. Stage their current contents without committing the merge.
    if (await git(ws.path, ["ls-files", "--unmerged"])) await git(ws.path, ["add", "-u"]);
    stashed = await stashInterrupted(ws, `rejected round ${followUp.rounds} of ${runId}`);
    const mergeHead = await git(ws.path, ["rev-parse", "--path-format=absolute", "--git-path", "MERGE_HEAD"]);
    if (existsSync(mergeHead)) await git(ws.path, ["merge", "--quit"]);
    if (head !== pushed) {
      await git(ws.path, ["update-ref", ref, head]);
      await git(ws.path, ["reset", "--keep", pushed]);
      savedRef = ref;
    } else if (await git(ws.path, ["rev-parse", "--verify", "-q", ref]).catch(() => "")) {
      // A previous rejection saved the commit before it was interrupted.
      savedRef = ref;
    }
  }
  removeEnrolment(home, repo, runId);
  const closed = store.save(finishClosedFollowUp(run, now));
  recordHumanDecision(store, runId, decider, false, now);
  return { run: closed, savedRef, stashed };
}

/** Continue a run that stopped for a reason that is not a person's decision, such as an interrupted process. */
export async function resumeRun(deps: DriveDeps, runId: string): Promise<Run> {
  const lock = lockRun(deps.store, runId);
  try {
    const run = deps.store.load(runId);
    if (run.state === "awaiting_human") {
      throw new Error(`run ${runId} is waiting for a person (${run.reason ?? "no reason recorded"}); use approve or reject`);
    }
    if (run.state === "done" || run.state === "failed") {
      throw new TerminalRunError(`run ${runId} is ${run.state} and cannot be resumed`);
    }
    if (!run.followUp?.active) await resumeInWorkspace(deps.store, runId); // stashes an interrupted attempt's partial changes, then resets it
    return await driveLocked(deps, runId);
  } finally {
    lock.release();
  }
}
