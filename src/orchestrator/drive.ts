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

import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { planGate } from "../approval/plan-gate.js";
import { shipGate } from "../approval/ship-gate.js";
import { NoPromptChannel, NoPromptError, type ApprovalChannel } from "../approval/channel.js";
import type { HarnessAdapter } from "../harness/types.js";
import { preflight, type AdapterSet } from "../harness/preflight.js";
import { recordSessionExistence } from "../harness/session.js";
import { runTask } from "../pipeline/task.js";
import { BuiltinPlanner } from "../planning/builtin.js";
import type { ChatIO } from "../planning/chat.js";
import { OpenSpecPlanner } from "../planning/openspec.js";
import { type Planner, type PlanningMode } from "../planning/planner.js";
import { runPlanning } from "../planning/run.js";
import { selectPlanner, type PlannerChoice } from "../planning/select.js";
import { loadPromptSet, type PromptSet } from "../prompts/load.js";
import { acquireRunLock } from "../run/lock.js";
import { allDone, blockedTasks, eligibleTasks } from "../run/tasks.js";
import type { RunStore } from "../run/store.js";
import { publisherBinding, type Config } from "../schemas/config.js";
import type { Plan } from "../schemas/plan.js";
import type { Run } from "../schemas/run.js";
import { EventLog } from "../trace/log.js";
import { runFiles } from "../trace/paths.js";
import { FACTORY_VERSION } from "../version.js";
import { branchFingerprint, createWorkspace, discardUncommitted, reuseWorkspace, stashInterrupted } from "../workspace/git.js";
import { resumeInWorkspace } from "../workspace/resume.js";
import type { PullRequestClient } from "../workspace/ship.js";

export interface DriveDeps {
  /** The repository root the run works on. Configuration and project prompts are read from here, never from the run's branch. */
  repo: string;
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
  /** A directory of user prompt files; the per-user default when unset. */
  userPromptDir?: string;
  /** Settings the project configuration sets less strictly than the user's, shown at the plan gate. */
  loosened?: string[];
  openspecBin?: string;
  verifyTimeoutMs?: number;
  stepTimeoutMs?: number;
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

/** Create a run and drive it until it finishes or needs a person. */
export async function startRun(deps: DriveDeps, idea: string, options: StartOptions = {}): Promise<Run> {
  const { store, config } = deps;
  const problems = await preflight(config, { adapters: deps.adapters, probe: options.probe, cwd: deps.repo });
  if (problems.length > 0) throw new StartError(`cannot start:\n${problems.map((p) => `  - ${p.role} (${p.harness} ${p.model}): ${p.reason}`).join("\n")}`);
  const now = (deps.clock ?? (() => new Date()))();
  const runId = `${stamp(now)}-${Math.random().toString(16).slice(2, 6)}`;
  // Load prompts first: a bad prompt file stops the run before anything is created.
  loadPrompts(deps);
  store.create(runId, []);
  const release = acquireRunLock(store, runId, "cli");
  try {
    const ws = await createWorkspace(deps.repo, runId, { baseBranch: options.baseBranch ?? config.baseBranch });
    store.setWorkspace(runId, ws);
    store.patch(runId, {
      idea, planningMode: options.mode ?? config.planning.mode,
      planningUi: options.planningUi ?? config.planning.ui,
    });
    const kind = (await selectPlanner(deps.repo, { override: options.planner, openspecBin: deps.openspecBin })).name;
    store.patch(runId, { plannerKind: kind });
    deps.out?.(`run ${runId}: branch ${ws.branch} from ${ws.baseBranch}, ${kind} planner`);
    return await drive(deps, runId);
  } finally {
    release();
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

/**
 * Advance a run from its persisted state until it is done, failed, or waiting for a person.
 * Safe to call again after any interruption: everything it needs is on disk.
 */
export async function drive(deps: DriveDeps, runId: string): Promise<Run> {
  const { store, config } = deps;
  const out = deps.out ?? (() => {});
  const clock = deps.clock ?? (() => new Date());
  const files = runFiles(store, runId);
  const log = new EventLog(files.events, runId, { factory: FACTORY_VERSION }, clock);
  const prompts = loadPrompts(deps);
  const ws = await reuseWorkspace(requireWorkspace(store.load(runId)));
  const binding = (role: "planner" | "coder" | "reviewer") => ({ adapter: deps.adapters[config.roles[role].harness], model: config.roles[role].model });

  for (;;) {
    const run = store.load(runId);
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
        store.setTasks(runId, res.plan.tasks.map((t) => ({ id: t.id, dependsOn: t.dependsOn })));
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
        const next = eligibleTasks(run)[0];
        if (!next) {
          const stuck = blockedTasks(run).map((t) => t.id);
          store.move(runId, "awaiting_human", { reason: `no task can run${stuck.length ? `; blocked: ${stuck.join(", ")}` : ""}`, resumeTo: "building" });
          return store.load(runId);
        }
        const task = plan.tasks.find((t) => t.id === next.id)!;
        out(`task ${task.id}: ${task.description}`);
        const outcome = await runTask({
          store, runId, workspace: ws, plan, task, coder: binding("coder"), reviewer: binding("reviewer"), budgets: config.budgets, log, retrySession: config.retrySession,
          prompts, evidenceDir: files.evidence, verifyTimeoutMs: deps.verifyTimeoutMs, stepTimeoutMs: deps.stepTimeoutMs, clock,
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
    store: deps.store, runId, workspace: ws, plan, policy: deps.config.policy, riskConfig: deps.config.risk, channel: deps.channel, log,
    client: deps.prClient, publisher: { agent: publisherAgent(deps), budgets: deps.config.budgets, titlePattern: deps.config.pullRequest.titlePattern, prompts, stepTimeoutMs: deps.stepTimeoutMs },
    evidenceDir: runFiles(deps.store, runId).evidence, verifyTimeoutMs: deps.verifyTimeoutMs, clock: deps.clock,
  }).catch((error: unknown) => {
    if (!(error instanceof NoPromptError)) throw error;
  });
  if (!result) return stopForShipApproval(deps, deps.store.load(runId));
  const out = deps.out ?? (() => {});
  switch (result.status) {
    case "pr_opened":
      out(`pull request opened (${result.risk} risk, ${result.action}): ${result.url}${result.note ? `\n${result.note}` : ""}\nThe factory does not merge it; review and merge it yourself.`);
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
    case "rejected":
      out(`not shipped: rejected by ${result.by}${result.comment ? `: ${result.comment}` : ""}`);
      return deps.store.load(runId);
  }
}

function stopForShipApproval(deps: DriveDeps, run: Run): Run {
  deps.out?.(`Answer the ship approval in a terminal with \`software-factory approve ${run.id}\`.`);
  return run;
}

/**
 * A person has looked at a run that stopped for them and wants it to go on. Tasks that ran out of retries get a
 * fresh allowance, because the decision to continue is theirs. The caller holds the driver lock.
 */
export async function approveRun(deps: Pick<DriveDeps, "store" | "out" | "clock">, runId: string, decider: HumanDecider): Promise<Run> {
  const { store } = deps;
  const run = store.load(runId);
  if (run.state !== "awaiting_human" || !run.resumeTo) throw new ApprovalRefusedError(`run ${runId} is ${run.state}; nothing is waiting for a person`);
  const restarting = run.tasks.some((t) => t.status !== "done");
  if (!restarting && run.workspace && (await unchangedSinceBlocked(deps, run))) {
    deps.out?.("nothing on the run's branch has changed since the final checks blocked it, so they will run again; they only pass if the cause was outside the branch (for example an older factory version or the environment)");
  }
  // Stash unfinished work so retries start from the last commit, preserving any committed fixes.
  if (restarting && run.workspace && (await stashInterrupted(await reuseWorkspace(run.workspace), `before approval of ${runId}`))) {
    deps.out?.("uncommitted changes in the worktree were stashed (git stash list); commit fixes on the run's branch to keep them");
  }
  store.save({ ...run, tasks: run.tasks.map((t) => (t.status === "done" ? t : { ...t, status: "pending" as const, attempts: 0 })) });
  recordHumanDecision(store, runId, decider, true, deps.clock?.() ?? new Date());
  return store.resolveHuman(runId);
}

export async function approveAndContinue(deps: DriveDeps, runId: string, decider: HumanDecider): Promise<Run> {
  const release = acquireRunLock(deps.store, runId, "cli");
  try {
    await approveRun(deps, runId, decider);
    return await drive(deps, runId);
  } finally {
    release();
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
  const rejected = store.move(runId, "failed", { reason: `rejected by a person: ${reason}` });
  recordHumanDecision(store, runId, decider, false, now);
  return rejected;
}

/** Continue a run that stopped for a reason that is not a person's decision, such as an interrupted process. */
export async function resumeRun(deps: DriveDeps, runId: string): Promise<Run> {
  const release = acquireRunLock(deps.store, runId, "cli");
  try {
    const run = deps.store.load(runId);
    if (run.state === "awaiting_human") {
      if (run.resumeTo === "shipping" && deps.channel instanceof NoPromptChannel) return stopForShipApproval(deps, run);
      throw new Error(`run ${runId} is waiting for a person (${run.reason ?? "no reason recorded"}); use approve or reject`);
    }
    await resumeInWorkspace(deps.store, runId); // stashes an interrupted attempt's partial changes, then resets it
    return await drive(deps, runId);
  } finally {
    release();
  }
}
