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

import { randomBytes, createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync, lstatSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import type { HarnessAdapter, Privilege, StepResult } from "../harness/types.js";
import { canRetry, stepTimeBreach, escalateRetries, evaluateBudgets, recordCall, stepAllowance, stopOnBreach, type BudgetBreach } from "../run/budgets.js";
import { coderReference, retainCoderStep, saveCoderReport, type CoderReference, type CoderStep } from "../run/coder-report.js";
import { transition } from "../run/state.js";
import type { RunStore } from "../run/store.js";
import { startAttempt } from "../run/tasks.js";
import { changedBetween, findViolations, isTestFile, snapshot, type PathRules } from "../roles/privilege.js";
import { defaultRegistry, type RoleDefinition } from "../roles/registry.js";
import type { Budgets } from "../schemas/config.js";
import type { Plan } from "../schemas/plan.js";
import type { Run, Workspace } from "../schemas/run.js";
import type { EventLog } from "../trace/log.js";
import type { RedactionOptions } from "../trace/redact.js";
import { checkPlanImmutable, restoreApprovedPlan } from "../verify/approval.js";
import { runCommands, timedOutText, type CommandResult } from "../verify/commands.js";
import { targetedCommands, targetedTests } from "../verify/red-check.js";
import { evaluateVerification, failureFeedback } from "../verify/evaluate.js";
import { checkTraceability, listTestFiles, planScenarioIds, readClaims, withoutExistingClaims } from "../verify/traceability.js";
import { exportTree, removeTree } from "../workspace/export.js";
import { diffForReview, git, revertPaths, testerRoot, worktreeRoot, removeSetAside } from "../workspace/git.js";
import { refuseStagedIgnored, saveFailure, saveSnapshot, snapshotRoot, type Snapshot } from "../workspace/snapshot.js";
import type { InterfaceEntry } from "../planning/tasks.js";
import { assemble } from "../prompts/assemble.js";
import type { PromptKey } from "../prompts/core.js";
import { builtInPromptSet, type PromptSet } from "../prompts/load.js";
import { classifyRed, copyTests, restoreTests, freezeTests, installFile, interfaceProblems, testsChangedSince, unsafeTests, type AcceptedTests } from "./parallel.js";
import { sessionPaths } from "../harness/boundary.js";
import { parseReconsideration, reportedLine } from "./conflict.js";
import { comparePrompt, reconsiderPrompt, settledSection } from "./prompts.js";
import { parseComparison, parseJudgement, parseVerdict, type Fault, type TestFault, type TestRequest } from "./verdict.js";
import { describeFaults, grounded, revisionOf, treeHash, type SavedTask } from "./judgement.js";

export interface RoleAgent {
  adapter: HarnessAdapter;
  model: string;
}

export interface WorkItemInput {
  store: RunStore;
  runId: string;
  workspace: Workspace;
  coder: RoleAgent;
  /** Makes the blind check of changed assertions: a different model from the reviewer's where one is configured. */
  checker?: RoleAgent;
  /** Writes and retires tests. The reviewer's agent when this is not set. */
  tester?: RoleAgent;
  reviewer: RoleAgent;
  budgets: Budgets;
  log: EventLog;
  rules?: PathRules;
  /** Per role: continue the previous session of the same step when it is retried, or start fresh (the default). */
  retrySession?: Partial<Record<"coder" | "tester" | "reviewer", "fresh" | "resume">>;
  /** Where failing evidence (command output, feedback) is kept, referenced from gate events. Under the run directory. */
  evidenceDir?: string;
  /** What is removed from the coder's text before it is kept. */
  redaction?: RedactionOptions;
  /** Prompt layers. Defaults to the built-in prompts only. */
  prompts?: PromptSet;
  clock?: () => Date;
  signal?: AbortSignal;
}

export interface WorkItem {
  id: string;
  plan: Plan;
  testsFirst: boolean;
  claimsRequired: boolean;
  /** Scenarios this item must prove: every one needs a claiming test in the working tree before the coder runs. */
  covered?: readonly string[];
  /** Files and names the task's code will have. A plan task that declares one may be built with its tests in parallel. */
  interface?: readonly InterfaceEntry[];
  editTests?: boolean;
  skipCoder?: boolean;
  /** What a test the reviewer asks for may rest on: scenario ids, tester directions or restated requests. */
  testRefs?: readonly string[];
  /** The plan's words behind each of them, which a judge's quote is checked against. */
  specText?: ReadonlyMap<string, string>;
  merge?: {
    resolve(step: (role: "coder" | "tester", prompt: string) => Promise<StepResult>, feedback?: string): Promise<{ reason: string; blocked?: boolean } | undefined>;
    snapshot(): Promise<Awaited<ReturnType<typeof snapshot>>>;
    reviewDiff(): Promise<string | undefined>;
    abort(): Promise<void>;
  };
  prompts: {
    verify(feedback?: string): string;
    code(acceptanceFiles: readonly string[], feedback?: string, settled?: string): string;
    review(diff: string, settled?: string): string;
    supersede(paths: readonly string[]): string;
    /** The tester's input for tests a review asked for. Without it, requests are left in the review comments. */
    addTests?(requests: readonly TestRequest[], testFiles: readonly string[], feedback?: string): string;
    /** The reviewer's input when the checks fail after a coder step. Without it, failures go to the coder. */
    judge?(diff: string, failure: string, settled?: string): string;
    /** The tester's input when a person says its tests are at fault. */
    fixTests?(note: string, testFiles: readonly string[], by: "person" | "judge"): string;
  };
  /** Finalize reviewed work and return its commit. */
  onSuccess(info: { attempts: number; concerns: string[] }): Promise<string>;
}

export type TaskOutcome =
  | { status: "done"; commit: string; attempts: number }
  /** Out of retries: the run waits for a human, with the evidence. */
  | { status: "escalated"; reason: string; attempts: number }
  /** The run was stopped: a budget ran out, or an agent changed the approved plan. */
  | { status: "stopped"; reason: string };

class StopRun extends Error {}

/** Build and review one work item. Cancellation propagates without stopping or escalating the run. */
export async function runWorkItem(input: WorkItemInput, item: WorkItem): Promise<TaskOutcome> {
  const { store, runId, workspace: ws, log, budgets, signal } = input;
  const { id, plan, merge } = item;
  signal?.throwIfAborted();
  const rules = input.rules ?? { planDir: "openspec" };
  const clock = input.clock ?? (() => new Date());
  const prompts = input.prompts ?? builtInPromptSet();
  const registry = defaultRegistry();
  const testerRole = registry.get("tester");
  const tester = input.tester ?? input.reviewer;
  const coderRole = registry.get("coder");
  const noWrites: RoleDefinition = { name: "reviewer (review phase)", agent: true, privileges: { default: "read-only" }, writes: "nothing" };
  const initialRun = store.load(runId);
  const pinned = initialRun.pinnedCommands;
  if (!pinned || pinned.length === 0) throw new Error(`run ${runId} has no pinned verification commands; approve the plan first`);
  const pinnedForPrompt = pinned.map((c) => c.command).join("; ");
  const verifyOptions = { timeoutMs: budgets.maxCommandMs, signal };
  const claimOptions = item.claimsRequired ? {} : { required: [] };
  // A claim its file already carried is earlier work's, not this item's to answer for. A task compares with the commit
  // the run started from, and a follow-up also with the branch as the round found it. A merge checks no claims.
  const claimBaselines = initialRun.followUp?.active && !merge
    ? [await git(ws.path, ["rev-parse", "HEAD"]), ws.baseCommit]
    : [ws.baseCommit];

  async function traceTests(claims: ReadonlyMap<string, string[]>) {
    const judgeUnknown = await withoutExistingClaims(ws.path, claims, new Set(planScenarioIds(plan)), claimBaselines);
    return checkTraceability(plan, claims, { ...claimOptions, judgeUnknown });
  }

  // A person has answered a judgement or a conflict stop of this task: carry on with the work it left.
  const waiting = initialRun.judgement?.taskId === id && initialRun.judgement.answer ? initialRun.judgement : undefined;
  const settling = initialRun.conflict?.taskId === id && initialRun.conflict.answer ? initialRun.conflict : undefined;
  const left = waiting ?? settling;
  let saved: SavedTask | undefined;
  if (left?.file && input.evidenceDir && (await treeHash(ws.path)) === left.tree) {
    saved = JSON.parse(readFileSync(join(input.evidenceDir, "..", left.file), "utf8")) as SavedTask;
  }
  const conflictsOfTask = () => (store.load(runId).conflicts ?? []).filter((c) => c.taskId === id);
  /** What a person has decided, for every later input of this task but the tester's. */
  const settled = () => settledSection(conflictsOfTask());
  const taskStart = saved ? new Map(saved.taskStart) : merge ? new Map<string, string>() : await snapshot(ws.path);
  // Kept through a stop: a coder may commit, and the full red check must not run with its work.
  const startCommit = saved?.startCommit ?? (await git(ws.path, ["rev-parse", "HEAD"])).trim();
  // Protected tests and their content. A null value means the tester deleted the file.
  const acceptance = new Map<string, string | null>();
  let needsTests = item.testsFirst || item.editTests;
  let testFeedback: string | undefined;
  let codeFeedback: string | undefined;
  /** The review comments the coder's current input carries. Gone once a failure's feedback replaces them. */
  let reviewed: string | undefined;
  let lastFailure = "";
  let lastFailureSeq: number | undefined;

  /** Record a gate result. A failure also becomes the evidence the next attempt (or a human) is shown. */
  const gate = (name: string, ok: boolean, attempt: number, evidence = "", data?: Record<string, string | number | boolean | null>, full?: string): boolean => {
    let evidenceRef: string | undefined;
    if (!ok && full && input.evidenceDir) {
      evidenceRef = `evidence/${id}-${attempt}-${name}.txt`;
      mkdirSync(join(input.evidenceDir, ".."), { recursive: true });
      mkdirSync(input.evidenceDir, { recursive: true });
      writeFileSync(join(input.evidenceDir, `${id}-${attempt}-${name}.txt`), full);
    }
    const seq = log.append({ type: "gate", gate: name, ok, taskId: id, attempt, parent: ok ? undefined : lastFailureSeq, evidenceRef, data }).seq;
    if (!ok) {
      // The reason a person reads and the trace records is the short one; the full text stays in the evidence file.
      lastFailure = `${name}: ${evidence}${evidenceRef ? ` (details in ${evidenceRef})` : ""}`;
      lastFailureSeq = seq;
    }
    return ok;
  };

  const lastSession = new Map<string, string>();

  /** The last coder step that ran to its end, kept for a person if the work stops. */
  let lastCoder: CoderStep | CoderReference | undefined = saved?.coder;
  let budgetStopped = false;

  function keepCoderReport(): void {
    if (!lastCoder || budgetStopped) return;
    const run = store.load(runId);
    if (run.state !== "awaiting_human") return;
    saveCoderReport(store, runId, coderReportId(run), lastCoder, input.redaction);
  }

  /** A follow-up round's file is named for the round, whatever its work item is called; a base merge keeps its own. */
  function coderReportId(run: Run): string {
    return run.followUp?.active && !merge ? "follow-up" : id;
  }

  /** Stop the run on a spent budget. Of two steps running side by side, only the first to notice records it. */
  function stopForBudget(breach: BudgetBreach): never {
    budgetStopped = true;
    const run = store.load(runId);
    if (run.state !== "failed" && run.state !== "awaiting_human") {
      store.save(stopOnBreach(run, breach, clock()));
      log.append({ type: "stopped", ok: false, taskId: id, data: { reason: breach.message } });
    }
    throw new StopRun(breach.message);
  }

  /** Restore the approved plan and fail the run: no one can reopen a run whose plan an agent changed. */
  async function failForChangedPlan(attempt: number): Promise<never> {
    await restoreApprovedPlan(store.load(runId), ws);
    signal?.throwIfAborted();
    const reason = "an agent modified the approved plan; its changes were discarded and the run stopped";
    gate("spec-immutable", false, attempt, reason);
    // A step running beside this one may have stopped the run for a budget already. The reason is replaced, so
    // that the run cannot be reopened.
    const run = store.load(runId);
    store.save(run.state === "failed" ? { ...run, reason } : transition(run, "failed", clock(), { reason }));
    throw new StopRun(reason);
  }

  // Found once, so that a step awaits nothing for it while the repository has no snapshots.
  const snapshots = await snapshotRoot(ws.repo);

  /** Saved work is kept from every agent: the folder a step must be denied, if its harness can deny it. */
  async function snapshotsToDeny(role: "coder" | "tester" | "reviewer", agent: RoleAgent, attempt: number): Promise<string | undefined> {
    // Sandboxes match real paths. Resolved before the await: another run's finish may remove the folder during it.
    let real: string;
    try {
      real = realpathSync(snapshots);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
    if (await agent.adapter.canDenyRead?.()) return real;
    const recorded = log.read().some((e) => e.type === "gate" && e.gate === "snapshot-boundary" && e.taskId === id && e.role === role);
    if (!recorded) log.append({ type: "gate", gate: "snapshot-boundary", ok: true, taskId: id, attempt, role, data: { mode: "unavailable" } });
    return undefined;
  }

  async function step(role: "coder" | "tester" | "reviewer", phase: string, agent: RoleAgent, key: PromptKey, runInput: string, privilege: Privilege, attempt: number, where: { cwd?: string; denyRead?: string[]; signal?: AbortSignal } = {}): Promise<StepResult> {
    const stepSignal = where.signal ?? signal;
    const hasSnapshots = existsSync(snapshots);
    const snapshotDeny = hasSnapshots ? await snapshotsToDeny(role, agent, attempt) : undefined;
    if (snapshotDeny) where = { ...where, denyRead: [...(where.denyRead ?? []), snapshotDeny] };
    stepSignal?.throwIfAborted();
    const run = recordCall(store.load(runId));
    store.save(run);
    const breach = evaluateBudgets(run, budgets, clock());
    if (breach) stopForBudget(breach);
    const built = assemble(prompts, key, {
      harness: agent.adapter.name, model: agent.model, runInput, stepLimitMs: budgets.maxStepMs,
      followUp: run.followUp?.active ? { testsFirst: item.testsFirst } : undefined,
      values: { base_branch: ws.baseBranch, verification_commands: pinnedForPrompt },
    });
    const sessionKey = `${role}:${phase}`;
    // A step with a read boundary starts a new session: a resumed one would not keep the boundary. So does every step
    // once there are snapshots, whether or not the harness can deny them.
    const resumeSessionId = input.retrySession?.[role] === "resume" && !where.denyRead && !hasSnapshots ? lastSession.get(sessionKey) : undefined;
    const allowance = stepAllowance(run, budgets, clock());
    if ("breach" in allowance) stopForBudget(allowance.breach);
    const { timeoutMs } = allowance;
    // A step that is cancelled leaves nothing, not even what an earlier one said.
    if (role === "coder") lastCoder = undefined;
    const res = await agent.adapter.run({ role, prompt: built.prompt, system: built.system, cwd: where.cwd ?? ws.path, model: agent.model, privilege, timeoutMs, resumeSessionId, signal: stepSignal, ...(where.denyRead ? { denyRead: where.denyRead } : {}) });
    if (res.sessionRef?.sessionId) lastSession.set(sessionKey, res.sessionRef.sessionId);
    if (role === "coder" && !stepSignal?.aborted) lastCoder = { attempt, failed: !res.ok, text: res.ok ? res.output : res.error ?? "step failed" };
    log.append({
      type: "step", taskId: id, attempt, role, harness: agent.adapter.name, model: agent.model, ok: res.ok && !stepSignal?.aborted,
      parent: lastFailureSeq, sessionRef: res.sessionRef, costUsd: res.costUsd, tokens: res.tokens, durationMs: res.durationMs,
      versions: { harnessCli: res.harnessVersion, promptHashes: built.promptHashes },
      data: built.customizations.length ? { phase, customizations: built.customizations.join(" | ") } : { phase },
    });
    if (run.followUp?.active && !checkPlanImmutable(run, ws.path).ok) {
      await restoreApprovedPlan(run, ws);
      const reason = "an agent modified the approved plan; its changes were discarded";
      gate("spec-immutable", false, attempt, reason);
      store.save(transition(store.load(runId), "awaiting_human", clock(), { reason, resumeTo: run.state }));
      throw new StopRun(reason);
    }
    const overTime = stepTimeBreach(store.load(runId), budgets, timeoutMs, res.timedOut, clock());
    if (overTime) {
      // Stopping here skips the checks on the step's changes, so the plan is checked first: a changed plan must not
      // pass for a spent budget, which a person can reopen.
      if (!where.cwd && !checkPlanImmutable(run, ws.path).ok) await failForChangedPlan(attempt);
      stopForBudget(overTime);
    }
    return res;
  }


  // ── Parallel build: the tester and the coder start from the same commit and see only the plan and the interface ──
  const useParallel = !merge && item.testsFirst && !item.skipCoder && (item.interface?.length ?? 0) > 0;
  let boundary: boolean | undefined;
  let build: { dir: string; accepted?: AcceptedTests } | undefined;
  let preCoded: { res: StepResult; before: Awaited<ReturnType<typeof snapshot>>; changed: string[]; overwritten: string[] } | undefined;
  /** Set once a task has gone through the parallel path: from then on its declared interface is checked after every coder step. */
  let parallelBuilt = false;
  let finished = false;

  // ── Tests a review asked for: only the tester writes them, and still without sight of the implementation ──
  let testRequest: TestRequest[] | undefined;
  /** Review comments that came with a request in a round with no coder: handled once the requested tests are in. */
  let deferredComments: string | undefined;
  /** One round per build of the task. An interrupted task starts again from its last commit, and so does its round. */
  let testsReturned = false;
  /** Concerns the factory adds to the reviewer's: requests it would not pass on. */
  const ownConcerns: string[] = [];

  const redCommand = initialRun.pinnedRedCheck;
  /** Test files the red check command showed to fail, which it must show to pass once the code is there. */
  const targeted = new Set<string>();

  /**
   * The red check of the tests in `dir`, which holds no implementation: the plan's red check command once for each test
   * file of the task, or else the verification commands. `red` says the tests failed; `passing` names the files that did
   * not, when they were run one by one.
   */
  async function redCheck(dir: string, tests: readonly string[], options: typeof verifyOptions): Promise<{ results: CommandResult[]; red: boolean; files: string[]; passing: string }> {
    const files = redCommand ? targetedTests(dir, tests, item.covered) : [];
    const results = await runCommands(dir, files.length > 0 ? targetedCommands(redCommand!, files) : pinned!, options);
    const passed = files.filter((_, i) => results[i]!.ok);
    const red = files.length > 0 ? passed.length === 0 : !results.every((r) => r.ok);
    return { results, red, files, passing: passed.length > 0 ? ` These test files pass without it: ${passed.join(", ")}.` : "" };
  }

  /**
   * Whether a failed red check says nothing because something it needs is broken. The plan's command that cannot start
   * stops the run for any task; the rest of the classification needs a declared interface.
   */
  function brokenRed(red: { results: CommandResult[]; files: string[] }, entries: Parameters<typeof classifyRed>[1] | undefined, dir: string): Extract<ReturnType<typeof classifyRed>, { kind: "environment" }> | undefined {
    if (red.results.every((r) => r.ok)) return undefined;
    const unstarted = red.files.length ? red.results.find((r) => r.exitCode === 126 || r.exitCode === 127) : undefined;
    if (unstarted) return { kind: "environment", reason: `${unstarted.name} could not run`, detail: unstarted.output };
    const kind = entries?.length ? classifyRed(red.results, entries, dir) : undefined;
    return kind?.kind === "environment" ? kind : undefined;
  }

  /** Run in a throwaway copy, so that nothing a command writes, stages or removes reaches the run's worktree. */
  async function inCopy<T>(from: Parameters<typeof exportTree>[2], use: (dir: string) => Promise<T>): Promise<T> {
    const dir = join(await testerRoot(ws.repo), `${runId}-${id.replace(/[^A-Za-z0-9._-]/g, "_")}-${randomBytes(3).toString("hex")}`);
    try {
      await exportTree(ws.path, dir, from);
      return await use(dir);
    } finally {
      removeTree(dir);
    }
  }

  /**
   * A red check command that finds no test in a file fails too, so each file it showed as red has to pass with the code.
   * When one does not, the command proves nothing here, and the full red check of the task's starting commit decides.
   */
  async function confirmRed(attempt: number): Promise<void> {
    const files = [...targeted].filter((p) => acceptance.get(p) != null).sort();
    if (files.length === 0) return;
    const green = await inCopy({ uncommitted: true }, async (dir) => {
      // The accepted tests, not what an earlier command may have left in the worktree.
      copyTests(dir, acceptedTests());
      const tests = await listTestFiles(dir, rules);
      const unsafe = new Set(unsafeTests(dir, tests));
      const frozen = freezeTests(dir, tests.filter((p) => !unsafe.has(p)));
      const results = await runCommands(dir, targetedCommands(redCommand!, files), verifyOptions);
      // A run that passes by rewriting a test has shown nothing about the accepted ones.
      return results.every((r) => r.ok) && (await testsChangedSince(dir, frozen, rules)).length === 0;
    });
    signal?.throwIfAborted();
    if (green) return;
    const problem = await inCopy({ revision: startCommit }, async (dir) => {
      const accepted = acceptedTests();
      copyTests(dir, accepted);
      const every = [...new Set([...accepted.keys(), ...await listTestFiles(dir, rules)])];
      const unsafe = new Set(unsafeTests(dir, every));
      const frozen = freezeTests(dir, every.filter((p) => !unsafe.has(p)));
      const full = await runCommands(dir, pinned!, verifyOptions);
      signal?.throwIfAborted();
      if ((await testsChangedSince(dir, frozen, rules)).length > 0) return { reason: "the pinned commands changed the test files in the red check" };
      if (full.every((r) => r.ok)) return { reason: "the new tests pass without any implementation, although the red check command failed for them. Approving builds the task again with new tests; the red check command stays as approved, so if the command is at fault, reject this run and start a new one" };
      const missing = full.find((r) => r.exitCode === 126 || r.exitCode === 127);
      if (missing) return { reason: `the red check could not tell a missing implementation from a broken environment: ${missing.name} could not run`, detail: missing.output };
      const kind = item.interface?.length ? classifyRed(full, item.interface, dir) : undefined;
      return kind?.kind === "environment" ? { reason: `the red check could not tell a missing implementation from a broken environment: ${kind.reason}`, detail: kind.detail } : undefined;
    });
    if (problem) {
      gate("red", false, attempt, problem.reason, { fallback: files.length }, problem.detail);
      store.save(transition(store.load(runId), "awaiting_human", clock(), { reason: problem.reason, resumeTo: "building" }));
      throw new StopRun(problem.reason);
    }
    gate("red", true, attempt, "", { fallback: files.length });
    targeted.clear();
  }

  /** Each protected test's exact bytes and mode, taken when it was accepted. */
  const captured: AcceptedTests = new Map();

  /** Protect a test as the worktree holds it now. `frozen` is what a tester's folder held, where it was merged from one. */
  function accept(path: string, frozen?: AcceptedTests): void {
    const content = readOrNull(ws.path, path);
    acceptance.set(path, content);
    captured.set(path, frozen?.get(path) ?? (content === null ? null : { bytes: readFileSync(join(ws.path, path)), mode: statSync(join(ws.path, path)).mode & 0o777 }));
  }

  /**
   * The accepted tests as files. Not the worktree's: a command may have rewritten, deleted or locked one since. A saved
   * task from before entries were kept has only the text.
   */
  function acceptedTests(): AcceptedTests {
    return new Map([...acceptance].map(([p, content]) => [p, captured.get(p) ?? (content === null ? null : { bytes: Buffer.from(content), mode: 0o644 })]));
  }

  /**
   * Have the tester add the requested tests in a copy of the task's starting commit that holds the accepted tests, with
   * the run's worktree denied to it. True once they pass the checks and are the protected tests.
   */
  async function addRequestedTests(attempt: number): Promise<boolean> {
    const dir = join(await testerRoot(ws.repo), `${runId}-${id.replace(/[^A-Za-z0-9._-]/g, "_")}-${randomBytes(3).toString("hex")}`);
    try {
      const before = acceptedTests();
      const copy = async () => { await exportTree(ws.path, dir); copyTests(dir, before); };
      await copy();
      const real = (path: string) => { try { return realpathSync(path); } catch { return path; } };
      // In a linked worktree `.git` is only a pointer: the evidence and staged objects are in the common directory.
      const common = resolve(ws.repo, (await git(ws.repo, ["rev-parse", "--git-common-dir"])).trim());
      const deny = [...new Set([ws.path, await worktreeRoot(ws.repo), join(ws.repo, ".git"), common, ...sessionPaths()].map(real))];
      const existing = await listTestFiles(dir, rules);
      const unsafe = new Set(unsafeTests(dir, existing));
      const baseline = freezeTests(dir, existing.filter((p) => !unsafe.has(p)));
      const claimedBefore = new Map([...baseline.keys()].map((p) => [p, [...readClaims(dir, [p]).keys()]]));
      const start = await snapshot(dir);
      const files = [...before].filter(([, entry]) => entry !== null).map(([p]) => p);
      const asked = fixing
        ? item.prompts.fixTests!([fixing.note, testFeedback].filter(Boolean).join("\n\n"), files, fixing.by)
        : item.prompts.addTests!(testRequest!, files, testFeedback);
      const res = await step("tester", "verify", tester, "tester.verify", asked, registry.privilegeFor("tester", "verify"), attempt, { cwd: dir, denyRead: deny });
      const changed = changedBetween(start, await snapshot(dir));
      signal?.throwIfAborted();
      const fail = (name: string, reason: string, full?: string, summary = reason): false => { testFeedback = reason; gate(name, false, attempt, summary, undefined, full); return false; };
      const violations = findViolations(testerRole, changed, rules);
      if (violations.length > 0) return fail("privilege-tester-verify", `You may only write test files. These changes were rejected: ${violations.map((v) => v.path).join(", ")}`);
      if (!res.ok) return fail("tester-verify-step", `The previous attempt failed: ${res.error}`, res.error ?? "step failed", "the tester step failed");
      gate("privilege-tester-verify", true, attempt);
      if (!changed.some((p) => isTestFile(p, rules))) return fail("acceptance-tests-valid", "You changed no test file, so the requested tests are still missing.");
      const paths = [...new Set([...before.keys(), ...changed.filter((p) => isTestFile(p, rules))])];
      const linked = unsafeTests(dir, paths);
      if (fixing?.by === "judge") {
        const named = new Set(fixing.faults.map((fault) => fault.file));
        const others = changed.filter((p) => isTestFile(p, rules) && !named.has(p));
        if (others.length > 0) return fail("acceptance-tests-valid", `Change only the test files that are at fault (${[...named].join(", ")}). You also changed: ${others.join(", ")}`);
      }
      if (linked.length > 0) return fail("acceptance-tests-valid", `test files must be regular files, not links: ${linked.join(", ")}`);
      const claims = readClaims(dir, paths.filter((p) => existsSync(join(dir, p))));
      // Every file the revision touches counts, including a test from before this task that the tester strengthened.
      const lost = [...new Set(paths.flatMap((p) => claimedBefore.get(p) ?? []))].filter((claim) => !claims.has(claim));
      const problems = [...(await traceTests(claims)).problems, ...(lost.length > 0 ? [`claims your earlier tests had are gone: ${lost.join(", ")}`] : [])];
      if (!gate("acceptance-tests-valid", problems.length === 0, attempt, problems.join("\n"))) { testFeedback = problems.join("\n"); return false; }
      const frozen = freezeTests(dir, paths);
      if (item.testsFirst) {
        const red = await redCheck(dir, paths, verifyOptions);
        if ((await testsChangedSince(dir, frozen, rules)).length > 0) return fail("red", "The pinned commands changed your test files. Tests must not be changed by running them.");
        const kind = brokenRed(red, item.interface, dir);
        if (kind) {
          const reason = `the red check could not tell a missing implementation from a broken environment: ${kind.reason}`;
          gate("red", false, attempt, reason, undefined, kind.detail);
          if (fixing) await stopKeepingWork(reason, lastJudged.fault, lastJudged.failure, lastJudged.note, attempt);
          store.save(transition(store.load(runId), "awaiting_human", clock(), { reason, resumeTo: "building" }));
          throw new StopRun(reason);
        }
        if (!red.red) return fail("red", `Your tests pass without any implementation. Write tests that fail until the behavior exists.${red.passing}`);
        gate("red", true, attempt, "", { tests: paths.length, ...(red.files.length ? { targeted: red.files.length } : {}) });
        for (const file of red.files) targeted.add(file);
      }
      if (fixing) await acceptFix(attempt, baseline, frozen, deny);
      copyTests(ws.path, frozen);
      for (const p of paths) accept(p, frozen);
      if (!fixing) testsReturned = true;
      fixing = undefined;
      pendingRequests = undefined;
      testFeedback = undefined;
      return true;
    } finally {
      removeTree(dir);
    }
  }

  /**
   * A correction that takes out or replaces accepted lines is noted for the pull request. When the judge asked for it,
   * a second agent that cannot see the implementation must first prefer the new version.
   */
  async function acceptFix(attempt: number, before: AcceptedTests, after: AcceptedTests, deny: string[]): Promise<void> {
    // Any change to a test that was there counts, additions too: one inserted line can stop an assertion from running.
    const changes = [...after.keys()].flatMap((file) => {
      const revision = revisionOf(before.get(file) ?? null, after.get(file) ?? null);
      return revision ? [{ file, ...revision }] : [];
    });
    if (changes.length === 0) return;
    const by = fixing!.by;
    // Only what was checked word for word is cited, and only on the file it was checked for.
    const citedFor = (file: string) => [...new Set(fixing!.faults.flatMap((fault) => (fault.kind === "wrong" && fault.file === file ? [fault.for!] : [])))];
    const checker = input.checker ?? input.reviewer;
    const sameModel = checker.model === input.reviewer.model;
    if (by === "judge") await blindCheck(attempt, checker, changes.map((c) => c.file), before, after, deny);
    const run = store.load(runId);
    store.save({ ...run, testChanges: [...(run.testChanges ?? []), ...changes.map((c) => ({ taskId: id, by, ...(run.followUp?.active ? { round: run.followUp.rounds } : {}), ...(citedFor(c.file).length ? { for: citedFor(c.file) } : {}), ...(by === "judge" && sameModel ? { sameModel: true as const } : {}), ...c }))] });
    ownConcerns.push(`Accepted assertions were changed after a judgement in: ${changes.map((c) => c.file).join(", ")}`);
  }

  /** Which version checks the plan better, asked without the code and without saying which came first. */
  async function blindCheck(attempt: number, checker: RoleAgent, files: string[], before: AcceptedTests, after: AcceptedTests, deny: string[]): Promise<void> {
    const show = (tests: AcceptedTests) => files.map((f) => `--- ${f}${tests.get(f) && tests.get(f)!.mode & 0o111 ? " (executable)" : ""}\n${tests.get(f)?.bytes.toString("utf8") ?? "(deleted)"}`).join("\n");
    const faults = fixing!.faults;
    // All of it: a file may check more than the line the judge quoted, and losing that must show.
    const spec = [...(item.specText ?? [])].map(([ref, words]) => `${ref}:\n${words}`).join("\n\n");
    // Which label the new version gets depends on the two texts, so neither agent nor tester can rely on a position.
    const newIsA = createHash("sha256").update(show(before)).update(show(after)).digest()[0]! % 2 === 0;
    // The judgement stays as it was, so that a person's answer is compared with it and the coder still gets the output.
    const refuse = (why: string): Promise<never> => stopKeepingWork(why, lastJudged.fault, lastJudged.failure, lastJudged.note, attempt);
    if (!(await checker.adapter.canDenyRead?.())) await refuse("the blind check cannot be kept from the implementation");
    const empty = join(await testerRoot(ws.repo), `${runId}-check-${randomBytes(3).toString("hex")}`);
    mkdirSync(empty, { recursive: true });
    try {
      const res = await step("reviewer", "compare", checker, "reviewer.compare", comparePrompt(spec, show(newIsA ? after : before), show(newIsA ? before : after)), registry.privilegeFor("reviewer", "review"), attempt, { cwd: empty, denyRead: deny });
      const better = res.ok ? parseComparison(res.output) : "unclear";
      const passed = better === (newIsA ? "A" : "B") || (better === "equal" && faults.every((f) => f.kind === "broken"));
      gate("blind-check", true, attempt, "", { passed });
      if (!passed) await refuse("a blind check did not prefer the corrected test to the earlier one");
    } finally {
      removeTree(empty);
    }
  }

  /**
   * Stop for a person over a test request that cannot be sent: it is the second one, or the tester cannot be kept from
   * the implementation. The work is kept, and the person can answer as for a judged failure.
   */
  function stopForTests(why: string, requests: readonly TestRequest[], comments: string, attempt: number): Promise<never> {
    // "unsure": no judge put the fault anywhere, so no answer counts as overruling one.
    return stopKeepingWork(`${why}: ${requests.map((r) => r.assert).join("; ")}`, "unsure", comments, "", attempt, requests);
  }

  /**
   * Stop again because the tester a person asked for cannot be kept from the implementation. What the run stopped with
   * is saved as it was, the person's note beside it, so that the next answer can give each to its own role.
   */
  function stopForPersonsTests(attempt: number): Promise<never> {
    const asked = (pendingRequests ?? []).map((r) => r.assert).join("; ");
    // The note comes before the requests, which may be cut.
    const why = [
      "the tester cannot be kept from the implementation: make read isolation available before answering with --fault test or both, or commit the tests yourself and approve without --fault",
      ...(personNote ? ["Your note is kept"] : []),
      asked ? `The requested tests: ${asked}` : "The tests cannot be corrected until then",
    ].join(". ");
    // "unsure": the person's first answer was already counted against the judge.
    return stopKeepingWork(why, "unsure", lastJudged.failure, lastJudged.note, attempt, pendingRequests, personNote);
  }

  // ── Judged failures: the reviewer says who is at fault; anything but the code goes to a person ──
  /** Set when the run stops and a person may let the task carry on with what it built. */
  let keepWork = false;
  /** Set while tests blamed by a person or the judge are being corrected. */
  let fixing: { by: "person" | "judge"; note: string; faults: readonly TestFault[] } | undefined;
  let lastJudged: { fault: Fault; failure: string; note: string } = { fault: "test", failure: "", note: "" };
  /** The latest note of the person whose answer is being taken up. */
  let personNote: SavedTask["person"];
  /** The judge has one tester round per task, apart from the reviewer's. */
  let judgeRoundUsed = false;
  /** Tests a review asked for that are still not written, carried from one stop to the next. */
  let pendingRequests: TestRequest[] | undefined;

  /** Save what is needed to carry on with the uncommitted work after a stop. Nothing is saved without a place for it. */
  async function saveWork(run: Run, kind: "judgement" | "conflict", failure: string, note: string, requests: readonly TestRequest[] | undefined, rest?: SavedTask["rest"], person?: SavedTask["person"]): Promise<{ file: string; tree: string } | undefined> {
    if (!input.evidenceDir) return undefined;
    const accepted: SavedTask["accepted"] = [...acceptedTests()].map(([p, entry]) => [p, entry && { bytes: entry.bytes.toString("base64"), mode: entry.mode }]);
    const state: SavedTask = { startCommit, targeted: [...targeted], acceptance: [...acceptance], accepted, taskStart: [...taskStart], testsReturned, judgeRoundUsed, parallelBuilt, failure, note, ...(requests ? { requests: [...requests] } : {}), ...(rest ? { rest } : {}), ...(person ? { person } : {}), ...(lastCoder ? { coder: "text" in lastCoder ? coderReference(coderReportId(run), lastCoder, input.redaction) : lastCoder } : {}) };
    // Beside the evidence, not in it: this holds whole test files, which exports and archives must not copy.
    const dir = join(input.evidenceDir, "..", "state");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${id}-${kind}.json`), JSON.stringify(state), { mode: 0o600 });
    const saved = { file: `state/${id}-${kind}.json`, tree: await treeHash(ws.path) };
    keepWork = true;
    return saved;
  }

  /** Stop for a person to settle a conflict with the design that the reviewer did not withdraw. */
  async function stopForConflict(line: string, request: string, attempt: number, rest?: SavedTask["rest"]): Promise<never> {
    const run = store.load(runId);
    const reason = `task ${id}: the coder reported that a review request contradicts design.md, and the reviewer did not withdraw it.\nDesign line: ${line}\nContested request: ${request}\nAnswer with \`approve ${runId} --keep-design\` or \`approve ${runId} --take-review\`, or \`approve ${runId}\` to start the task again`;
    const kept = await saveWork(run, "conflict", "", "", pendingRequests, rest);
    // The work stays for the person even when there is nowhere to save the state.
    keepWork = true;
    store.save({
      ...transition(run, "awaiting_human", clock(), { reason, resumeTo: "building" }),
      conflict: { taskId: id, line, request, ...kept },
      conflicts: [...(run.conflicts ?? []), { taskId: id, line, request }],
    });
    log.append({ type: "escalated", ok: false, taskId: id, attempt, parent: lastFailureSeq, data: { reason: "a person must settle a conflict with the design" } });
    throw new StopRun(reason);
  }

  /** A concern may repeat a conflict's texts word for word, and those stay out of the trace. */
  function withoutConflictText(concerns: readonly string[]): string[] {
    const texts = (store.load(runId).conflicts ?? []).flatMap((c) => [c.line, c.request])
      .filter(Boolean).sort((a, b) => b.length - a.length);
    return concerns.map((concern) => texts.reduce((out, text) => out.split(text).join("(text of a design conflict)"), concern));
  }

  /** Stop for a person, keeping the uncommitted work and what is needed to carry on with it. */
  async function stopKeepingWork(why: string, fault: Fault, failure: string, note: string, attempt: number, asked?: readonly TestRequest[], person?: SavedTask["person"], timedOut = false): Promise<never> {
    const requests = asked ?? pendingRequests;
    const run = store.load(runId);
    // The explanation is cut, never the commands after it. A timeout's is kept whole: it names every command that was late.
    const byFault = `\`approve ${runId} --fault ${item.skipCoder ? "test|both" : "code|test|both"} [--note "..."]\``;
    const answers = timedOut
      ? `\`approve ${runId}\` runs the checks again if the worktree is unchanged (changed work is saved aside first); to name a fault instead, use ${byFault}`
      : `Say who is at fault with ${byFault}, or \`approve ${runId}\` to start the task again`;
    const reason = `task ${id}: ${!timedOut && why.length > 500 ? `${why.slice(0, 500)}...` : why}. ${answers}`;
    const kept = await saveWork(run, "judgement", failure, note, requests, undefined, person);
    store.save({ ...transition(run, "awaiting_human", clock(), { reason, resumeTo: "building" }), ...(kept ? { judgement: { taskId: id, ...kept, fault, ...(timedOut ? { timedOut } : {}) } } : {}) });
    log.append({ type: "escalated", ok: false, taskId: id, attempt, parent: lastFailureSeq, data: { reason: timedOut ? "the checks ran out of time" : "a person must say who is at fault" } });
    throw new StopRun(reason);
  }

  /** The feedback for the coder, when the judge puts the failure on the code. Otherwise the run stops. */
  async function judgeFailure(attempt: number, failure: string): Promise<string | undefined> {
    const diff = await diffForReview(ws);
    const before = await snapshot(ws.path);
    const res = await step("reviewer", "judge", input.reviewer, "reviewer.judge", item.prompts.judge!(diff, failure, settled()), registry.privilegeFor("reviewer", "review"), attempt);
    const writes = findViolations(noWrites, changedBetween(before, await snapshot(ws.path)), rules);
    if (writes.length > 0) await revertPaths(ws, writes.map((v) => v.path), "index");
    signal?.throwIfAborted();
    const judged = !res.ok || writes.length > 0
      ? { fault: "unsure" as const, note: "", why: writes.length > 0 ? "the judge step changed files" : "the judge step failed" }
      : parseJudgement(res.output);
    gate("judge", true, attempt, "", { fault: judged.fault });
    lastJudged = { fault: judged.fault, failure, note: judged.note };
    if (input.evidenceDir) {
      mkdirSync(input.evidenceDir, { recursive: true });
      writeFileSync(join(input.evidenceDir, `${id}-${attempt}-judge.txt`), `fault: ${judged.fault}\nwhy: ${judged.why}\nnote: ${judged.note}\n`);
    }
    const toFix = judged.note ? `${failure}\n\nWHAT TO FIX, from a review of this failure:\n${judged.note}` : failure;
    if (judged.fault === "code") return toFix;
    const work = store.load(runId).followUp?.active ?? store.load(runId).tasks.find((t) => t.id === id)!;
    // The tester gets one round without asking: only for faults the factory can check, and only if it can be kept blind.
    if (judged.fault !== "unsure" && item.prompts.fixTests && !judgeRoundUsed && canRetry(work, budgets)
      && grounded(judged.faults, acceptance, item.specText ?? new Map()) && (await tester.adapter.canDenyRead?.())) {
      judgeRoundUsed = true; // from now: a correction that is refused or interrupted was still the round
      fixing = { by: "judge", note: describeFaults(judged.faults), faults: judged.faults };
      testRequest = [{ for: "a judgement", assert: fixing.note }];
      testFeedback = undefined;
      return judged.fault === "both" ? toFix : undefined;
    }
    const said = { test: "the judge says a test is at fault", both: "the judge says the code and a test are at fault", unsure: "the judge could not tell what is at fault" }[judged.fault];
    return stopKeepingWork(`the checks failed and ${said}: ${judged.why || "no reason given"}`, judged.fault, failure, judged.note, attempt);
  }

  /** A merge has no tester round, and a follow-up of test requests alone already sends its reviews to the tester. */
  const routed = !merge && item.prompts.addTests !== undefined;
  /** The comments a rejection sends on: where tests cannot be routed to the tester, the requests stay in them. */
  const routedComments = (verdict: { comments: string }, full: string) => (routed ? verdict.comments : full);

  /**
   * Send what a rejection asks for to the tester and the coder. False when nothing is left to send: no comment and no
   * test that rests on the spec.
   */
  async function takeRejection(asked: readonly TestRequest[], comments: string, attempt: number): Promise<boolean> {
    const refs = new Set(item.testRefs ?? []);
    const grounded = routed ? asked.filter((r) => refs.has(r.for.replace(/^\[tester\]\s*/i, ""))) : [];
    // The request's own words may quote the diff, so they stay in the evidence and out of the trace.
    const dropped = routed ? asked.length - grounded.length : 0;
    if (dropped > 0) gate("test-request-dropped", true, attempt, "", { dropped });
    if (dropped > 0) ownConcerns.push(`${dropped} test request(s) from the reviewer named nothing in the spec and were not written; see the review evidence of attempt ${attempt}.`);
    if (grounded.length > 0) {
      if (testsReturned) await stopForTests("the reviewer asked for tests again after the tester revised them", grounded, comments, attempt);
      if (!(await tester.adapter.canDenyRead?.())) await stopForTests("the tester cannot be kept from the implementation: make read isolation available before answering with --fault test or both. The requested tests", grounded, comments, attempt);
      testRequest = grounded;
      testFeedback = undefined; // the returning tester gets the requests, never the review's comments
    } else if (routed && !comments.trim()) {
      return false;
    }
    codeFeedback = grounded.length > 0 && !comments ? undefined : `REVIEWER FEEDBACK:\n${comments || "(no comments)"}`;
    reviewed = codeFeedback && comments.trim() ? comments : undefined; // nothing was asked, so nothing can be contested
    // With no coder step, what is left to fix is the tester's; a request alone is handled by the tester's copy.
    if (item.skipCoder && testRequest && comments.trim()) deferredComments = codeFeedback;
    if (item.skipCoder && !merge && !testRequest) {
      needsTests = true;
      testFeedback = codeFeedback;
    }
    return true;
  }

  /** Put each protected test back to the content that was accepted. */
  function restoreProtected(): void {
    for (const [path, content] of acceptance) {
      if (readOrNull(ws.path, path) === content) continue;
      if (content === null) rmSync(join(ws.path, path), { force: true });
      else installFile(ws.path, path, content);
    }
  }

  /** Both harnesses must be able to keep a step out of the other's files; otherwise the task is built in sequence. */
  async function boundarySupported(): Promise<boolean> {
    if (boundary !== undefined) return boundary;
    const testerOk = (await tester.adapter.canDenyRead?.()) ?? false;
    const coderOk = (await input.coder.adapter.canDenyRead?.()) ?? false;
    boundary = testerOk && coderOk;
    log.append({
      type: "gate", gate: "parallel", ok: true, taskId: id,
      data: boundary ? { mode: "parallel" } : { mode: "sequential", reason: `the ${testerOk ? "coder" : "tester"}'s harness cannot restrict reads` },
    });
    return boundary;
  }

  /** Set when work could not be saved: none of it is discarded after that. */
  let unsaved = false;

  /**
   * Stop both roles' work: save it as a snapshot, then put the run's worktree back to its last commit and delete the
   * tester's folder. When it cannot be saved, the worktree stays, and so does a folder with unmerged accepted tests.
   */
  async function abandonBuild(): Promise<void> {
    if (unsaved) return;
    const pending = build?.accepted;
    let made: Snapshot | undefined;
    let accepted: AcceptedTests | undefined;
    try {
      accepted = new Map([...acceptedTests(), ...pending ?? []]);
      await refuseStagedIgnored(ws);
      made = await saveSnapshot(ws, runId, id, accepted);
    } catch (error) {
      unsaved = true;
      await keepUnsaved(saveFailure(error), accepted);
      return;
    }
    const run = store.load(runId);
    store.save({
      ...run,
      ...(made ? { snapshots: [...(run.snapshots ?? []).filter((s) => s.file !== made.file), { taskId: id, ...made, at: clock().toISOString() }] } : {}),
      unsavedWork: run.unsavedWork?.taskId === id ? undefined : run.unsavedWork,
    });
    if (made) log.append({ type: "snapshot", ok: true, taskId: id, data: { files: made.files } });
    await removeSetAside(ws);
    if (build) removeTree(build.dir);
    build = undefined;
  }

  /** Whether the worktree no longer holds an accepted test as it was accepted. */
  function differs([path, entry]: [string, { bytes: Buffer; mode: number } | null]): boolean {
    try {
      const stat = lstatSync(join(ws.path, path), { throwIfNoEntry: false });
      if (entry === null) return stat !== undefined;
      return !stat?.isFile() || ((stat.mode & 0o111) !== 0) !== ((entry.mode & 0o111) !== 0) || !readFileSync(join(ws.path, path)).equals(entry.bytes);
    } catch {
      return true;
    }
  }

  /** A folder named as the tester's are, so that finishing the run accepts and removes it. */
  async function testerFolder(): Promise<string> {
    return join(await testerRoot(ws.repo), `${runId}-${id.replace(/[^A-Za-z0-9._-]/g, "_")}-${randomBytes(3).toString("hex")}`);
  }

  /**
   * Record that the work was not saved, and why. The reason may hold paths, so it stays out of the trace. Accepted tests
   * the worktree does not hold as accepted, merged or not, are kept in a folder of their own.
   */
  async function keepUnsaved(reason: string, accepted: AcceptedTests = new Map()): Promise<void> {
    let testsDir: string | undefined;
    let tests: string[] | undefined;
    const pending = build?.accepted?.size ? build.accepted : undefined;
    if (pending || [...accepted].some(differs)) {
      const entries = new Map([...accepted, ...pending ?? []]);
      const dir = pending ? build!.dir : await testerFolder();
      try {
        mkdirSync(dir, { recursive: true });
      } catch {
        // Each test that cannot be written is named below.
      }
      // A command may have rewritten one in the folder; what is kept is what was accepted.
      const lost = restoreTests(dir, entries);
      testsDir = dir;
      tests = [...entries.keys()].filter((path) => !lost.includes(path));
      if (lost.length) reason += `; these accepted tests could not be restored in the tester's folder: ${lost.join(", ")}`;
    }
    if (build && build.dir !== testsDir) removeTree(build.dir);
    build = undefined;
    store.save({ ...store.load(runId), unsavedWork: { taskId: id, reason, worktree: ws.path, ...(testsDir ? { testsDir, tests } : {}) } });
    log.append({ type: "snapshot", ok: false, taskId: id });
  }

  async function buildInParallel(attempt: number): Promise<"ready" | "continue"> {
    const interfaceEntries = item.interface!;
    parallelBuilt = true;
    if (!build) {
      const dir = join(await testerRoot(ws.repo), `${runId}-${id.replace(/[^A-Za-z0-9._-]/g, "_")}-${randomBytes(3).toString("hex")}`);
      await exportTree(ws.path, dir);
      build = { dir };
    }
    const current = build;
    const dir = current.dir;
    const dirWs: Workspace = { ...ws, path: dir };
    // Sandboxes match real paths, and the temp and data folders are symlinks on some systems (macOS).
    const real = (path: string) => { try { return realpathSync(path); } catch { return path; } };
    const testerDeny = [await worktreeRoot(ws.repo), join(ws.repo, ".git")].map(real);
    const ctl = new AbortController();
    const forward = () => ctl.abort();
    signal?.addEventListener("abort", forward, { once: true });
    const redOptions = { ...verifyOptions, signal: ctl.signal };

    type TesterOutcome = { ok: true; accepted: AcceptedTests } | { ok: false; reason: string; environment?: boolean };
    const testerRun = async (): Promise<TesterOutcome> => {
      let n = attempt;
      let feedback = testFeedback;
      for (;;) {
        const before = await snapshot(dir);
        const res = await step("tester", "verify", tester, "tester.verify", item.prompts.verify(feedback), registry.privilegeFor("tester", "verify"), n, { cwd: dir, denyRead: testerDeny, signal: ctl.signal });
        const violations = findViolations(testerRole, changedBetween(before, await snapshot(dir)), rules);
        if (violations.length > 0) await revertPaths(dirWs, violations.map((v) => v.path));
        ctl.signal.throwIfAborted();
        let problem: string | undefined;
        if (violations.length > 0) {
          problem = `You may only write test files. These changes were reverted: ${violations.map((v) => v.path).join(", ")}`;
          gate("privilege-tester-verify", false, n, problem);
        } else if (!res.ok) {
          problem = `The previous attempt failed: ${res.error}`;
          gate("tester-verify-step", false, n, "the tester step failed", undefined, res.error ?? "step failed"); // the diagnostic goes to evidence, not the trace
        } else {
          gate("privilege-tester-verify", true, n);
          const tests = [...(await snapshot(dir)).keys()].filter((p) => isTestFile(p, rules));
          const linked = unsafeTests(dir, tests);
          const trace = await traceTests(readClaims(dir, tests.filter((p) => !linked.includes(p))));
          const problems = tests.length === 0 ? ["No test files were written."] : [...trace.problems];
          if (linked.length > 0) problems.push(`test files must be regular files, not links: ${linked.join(", ")}`);
          if (item.covered && item.covered.length > 0) {
            // A link is never read: the factory would follow it out of the export. Only regular files count towards coverage.
            const everyTest = await listTestFiles(dir, rules);
            const unreadable = new Set(unsafeTests(dir, everyTest));
            const claimed = readClaims(dir, everyTest.filter((p) => !unreadable.has(p)));
            const missing = item.covered.filter((c) => !claimed.has(c));
            if (missing.length > 0) problems.push(`scenarios not claimed by any test: ${missing.join(", ")}`);
          }
          if (!gate("acceptance-tests-valid", problems.length === 0, n, problems.join("\n"))) problem = problems.join("\n");
          else {
            // What was validated is what is merged: the bytes are taken now, before any pinned command runs in the export.
            const frozen = freezeTests(dir, tests);
            const red = await redCheck(dir, changedBetween(taskStart, await snapshot(dir)).filter((p) => isTestFile(p, rules)), redOptions);
            const changedByRed = await testsChangedSince(dir, frozen, rules);
            if (changedByRed.length > 0) {
              problem = `The pinned commands changed your test files (${changedByRed.join(", ")}). Tests must not be changed by running them.`;
              gate("red", false, n, "the pinned commands changed the accepted test files", { changed: changedByRed.length });
              feedback = problem;
              const run = store.load(runId);
              const work = run.tasks.find((x) => x.id === id)!;
              if (!canRetry(work, budgets)) return { ok: false, reason: problem };
              store.save(startAttempt(run, id));
              n = work.attempts + 1;
              log.append({ type: "attempt", taskId: id, attempt: n, parent: lastFailureSeq });
              continue;
            }
            const kind = brokenRed(red, interfaceEntries, dir);
            if (kind) {
              gate("red", false, n, kind.reason, undefined, kind.detail);
              return { ok: false, reason: `the red check could not tell a missing implementation from a broken environment: ${kind.reason}`, environment: true };
            }
            if (!red.red) {
              problem = `Your tests pass without any implementation, so they do not test anything yet. Write tests that fail until the behavior exists.${red.passing}`;
              gate("red", false, n, problem);
            } else {
              gate("red", true, n, "", { tests: tests.length, ...(red.files.length ? { targeted: red.files.length } : {}) });
              for (const file of red.files) targeted.add(file);
              return { ok: true, accepted: frozen };
            }
          }
        }
        feedback = problem;
        // A failed attempt of either role counts against the task's one retry limit.
        const run = store.load(runId);
        const work = run.tasks.find((x) => x.id === id)!;
        if (!canRetry(work, budgets)) return { ok: false, reason: problem ?? "the tests were never accepted" };
        store.save(startAttempt(run, id));
        n = work.attempts + 1;
        log.append({ type: "attempt", taskId: id, attempt: n, parent: lastFailureSeq });
      }
    };

    const coderRun = async () => {
      const before = await snapshot(ws.path);
      const res = await step("coder", "code", input.coder, "coder", item.prompts.code([], codeFeedback, settled()), "workspace-write", attempt, { denyRead: [real(dir)], signal: ctl.signal });
      return { res, before };
    };

    const testerPart: Promise<TesterOutcome> = current.accepted
      ? Promise.resolve({ ok: true, accepted: current.accepted })
      : testerRun().then((r) => { if (!r.ok) ctl.abort(); return r; }, (e: unknown) => { ctl.abort(); throw e; });
    const coderPart = coderRun().catch((e: unknown) => { if (!current.accepted) ctl.abort(); throw e; });
    const [t, c] = await Promise.allSettled([testerPart, coderPart]);
    signal?.removeEventListener("abort", forward);
    // Taken from the tester's own result, so that accepted tests are saved however the coder's step ended.
    if (t.status === "fulfilled" && t.value.ok) current.accepted = t.value.accepted;

    // A tester that gave up cancels the coder. A coder that had not started its step then fails with that cancel, which
    // must not replace the tester's result.
    const cancelled = c.status === "rejected" && ctl.signal.aborted && c.reason === ctl.signal.reason;
    if (signal?.aborted || t.status === "rejected" || (c.status === "rejected" && !cancelled)) {
      await abandonBuild();
      signal?.throwIfAborted();
      // A side that stops the run aborts the other, whose abort error must not replace the stop.
      for (const side of [t, c]) if (side.status === "rejected" && side.reason instanceof StopRun) throw side.reason;
      if (t.status === "rejected") throw t.reason;
      if (c.status === "rejected") throw c.reason;
    }
    const tested = (t as PromiseFulfilledResult<TesterOutcome>).value;
    if (!tested.ok) {
      await abandonBuild();
      if (tested.environment) {
        store.save(transition(store.load(runId), "awaiting_human", clock(), { reason: tested.reason, resumeTo: "building" }));
        throw new StopRun(tested.reason);
      }
      return "continue"; // the retry limit is reached, so the top of the loop escalates
    }
    // Everything the coder did is checked in the code path below, as it is for any coder step, before a test is merged.
    const { res, before } = (c as PromiseFulfilledResult<{ res: StepResult; before: Awaited<ReturnType<typeof snapshot>> }>).value;
    const changed = changedBetween(before, await snapshot(ws.path));
    // Where the coder and the tester both wrote a path, the tester's file wins, so the coder's edit is not the coder's to answer for.
    preCoded = { res, before, changed: changed.filter((p) => !tested.accepted.has(p)), overwritten: changed.filter((p) => tested.accepted.has(p)) };
    return "ready";
  }

  // The accepted bytes and modes, which the worktree may no longer hold though its text reads the same.
  for (const [path, entry] of saved?.accepted ?? []) {
    captured.set(path, entry && { bytes: Buffer.from(entry.bytes, "base64"), mode: entry.mode });
  }

  /** What a person's answer to a conflict left of the rejection, taken up in the first attempt. */
  let answered: { comments: string; tests: TestRequest[] } | undefined;
  if (saved && settling) {
    for (const [path, content] of saved.acceptance) acceptance.set(path, content);
    for (const path of saved.targeted ?? []) targeted.add(path);
    needsTests = false;
    testsReturned = saved.testsReturned;
    parallelBuilt = saved.parallelBuilt;
    judgeRoundUsed = saved.judgeRoundUsed ?? false;
    pendingRequests = saved.requests;
    const taken = settling.answer === "take-review" ? settling.request : "";
    answered = { comments: [saved.rest?.comments.trim(), taken].filter(Boolean).join("\n\n"), tests: saved.rest?.tests ?? [] };
  }
  /** A person approved a timeout stop: the kept work is checked again before any agent step. */
  let recheck = false;
  if (saved && waiting) {
    for (const [path, content] of saved.acceptance) acceptance.set(path, content);
    for (const path of saved.targeted ?? []) targeted.add(path);
    needsTests = false;
    testsReturned = saved.testsReturned;
    parallelBuilt = saved.parallelBuilt;
    judgeRoundUsed = saved.judgeRoundUsed ?? false;
    pendingRequests = saved.requests;
    // The judgement that stopped the run stays the one a later stop and answer are compared with.
    lastJudged = { fault: waiting.fault, failure: saved.failure, note: saved.note };
    // A new note replaces the one kept from an earlier answer, and its own answer decides who it is for.
    const given = waiting.note?.trim();
    personNote = given ? { note: given, coder: waiting.answer !== "test" } : saved.person;
    const note = personNote?.note ?? "";
    recheck = waiting.answer === "recheck";
    if (waiting.answer === "code" || waiting.answer === "both") {
      const toFix = (personNote?.coder ? note : "") || saved.note;
      codeFeedback = [saved.failure, toFix ? `WHAT TO FIX:\n${toFix}` : ""].filter(Boolean).join("\n\n");
    }
    if (waiting.answer === "test" || waiting.answer === "both") {
      // Where the run stopped over tests a review asked for, "the tests" includes those.
      const asked = (saved.requests ?? []).map((r) => `- for ${r.for}: ${r.assert}`).join("\n");
      fixing = { by: "person", note: [note, asked ? `The review asked for:\n${asked}` : ""].filter(Boolean).join("\n\n"), faults: [] };
      testRequest = [{ for: "a person's answer", assert: note }];
    }
  }
  if (initialRun.judgement?.taskId === id && initialRun.judgement.answer) store.save({ ...store.load(runId), judgement: undefined });
  // The answer is taken up, or the task starts again: either way nothing is left to answer. A run cancelled before
  // then keeps the answer, so that the next resume still has the protected tests and the rest of the review.
  if (initialRun.conflict?.taskId === id) {
    signal?.throwIfAborted();
    store.save({ ...store.load(runId), conflict: undefined });
  }
  // A task built again from its last commit has none of the earlier corrections.
  if (!saved && initialRun.testChanges?.some((c) => c.taskId === id)) {
    store.save({ ...store.load(runId), testChanges: initialRun.testChanges.filter((c) => c.taskId !== id) });
  }

  try {
    for (;;) {
      signal?.throwIfAborted();
      await merge?.abort();
      const run = store.load(runId);
      const followUp = run.followUp;
      const active = followUp?.active;
      const work = active ?? run.tasks.find((x) => x.id === id);
      if (!work) throw new Error(`unknown task ${id}`);
      if (work.attempts > 0 && !canRetry(work, budgets) && fixing) {
        await stopKeepingWork("the tester's correction did not pass its checks before the retries ran out", lastJudged.fault, lastJudged.failure, lastJudged.note, work.attempts);
      }
      if (work.attempts > 0 && !canRetry(work, budgets)) {
        const evidence = lastFailure || "no attempt succeeded";
        const stopped = store.save(active
          ? transition(run, "awaiting_human", clock(), { reason: `follow-up retry limit reached: ${evidence}`, resumeTo: run.state })
          : escalateRetries(run, id, evidence, clock()));
        log.append({ type: "escalated", ok: false, taskId: id, parent: lastFailureSeq, data: active ? undefined : { reason: lastFailure.slice(0, 300) } });
        keepCoderReport();
        return { status: "escalated", reason: stopped.reason ?? lastFailure, attempts: work.attempts };
      }
      let attempt = work.attempts + 1;
      store.save(active && followUp
        ? { ...run, followUp: { ...followUp, active: { ...active, attempts: attempt } } }
        : startAttempt(run, id));
      log.append({ type: "attempt", taskId: id, attempt, parent: lastFailureSeq });

      if (merge) {
        const failure = await merge.resolve((role, prompt) => role === "tester"
          ? step(role, "merge-resolve", tester, "tester.verify", prompt, registry.privilegeFor(role, "verify"), attempt)
          : step(role, "merge-resolve", input.coder, "coder", prompt, "workspace-write", attempt), codeFeedback);
        signal?.throwIfAborted();
        gate("merge-resolution", !failure, attempt, failure?.reason);
        if (failure?.blocked) {
          store.save(transition(store.load(runId), "awaiting_human", clock(), { reason: failure.reason, resumeTo: "building" }));
          throw new StopRun(failure.reason);
        }
        if (failure) {
          codeFeedback = failure.reason;
          continue;
        }
      }

      if (needsTests && useParallel && (await boundarySupported())) {
        if ((await buildInParallel(attempt)) === "continue") continue;
        // The tester may have been asked again while the coder worked; the stages after the merge carry the count the task now has.
        attempt = store.load(runId).tasks.find((x) => x.id === id)?.attempts ?? attempt;
      }

      // Whether the coder has nothing to do in this attempt, because the review asked only for tests.
      let testsOnly = false;
      /** A person put the fault on the tests alone, so what still fails goes back to the person, not to the coder. */
      let personsTestsOnly = false;
      /** A conflict with the design that the coder reported in this attempt, for the reviewer to reconsider. */
      let contested: { line: string; comments: string } | undefined;
      /** A person kept the design and nothing else was asked, so the work is checked and reviewed as it is. */
      let reviewOnly = false;
      if (recheck) {
        recheck = false;
        reviewOnly = true;
      }
      if (answered) {
        const { comments, tests } = answered;
        answered = undefined;
        reviewOnly = !(await takeRejection(tests, comments, attempt));
      }
      if (testRequest) {
        const byPerson = fixing?.by === "person";
        if (fixing?.by === "person" && !(await tester.adapter.canDenyRead?.())) await stopForPersonsTests(attempt);
        if (!(await addRequestedTests(attempt))) continue;
        testRequest = undefined;
        testsOnly = codeFeedback === undefined;
        personsTestsOnly = byPerson && testsOnly;
        // The revised tests are tried before the coder, which gets what fails in this same attempt. A person who put the
        // fault on the tests alone is asked again instead.
        if (!item.skipCoder && !personsTestsOnly) {
          const trial = await runCommands(ws.path, pinned, verifyOptions);
          // A trial that only ran out of time says nothing: the verification below makes the same check, and stops.
          const failing = onlyTimedOut(trial) ? "" : failureFeedback(trial);
          // What a command rewrote among the protected tests is put back, so that the coder is not blamed for it.
          restoreProtected();
          signal?.throwIfAborted();
          if (failing) {
            codeFeedback = [codeFeedback, failing].filter(Boolean).join("\n\n");
            testsOnly = false;
          }
        }
        if (deferredComments !== undefined) {
          needsTests = true;
          testFeedback = deferredComments;
          deferredComments = undefined;
        }
      }

      // ── VERIFY: the tester writes acceptance tests that must fail before any implementation exists ──
      if (needsTests && !preCoded) {
        const before = await snapshot(ws.path);
        const res = await step("tester", "verify", tester, "tester.verify", item.prompts.verify(testFeedback), registry.privilegeFor("tester", "verify"), attempt);
        const stepChanges = changedBetween(before, await snapshot(ws.path));
        const violations = findViolations(testerRole, stepChanges, rules);
        if (violations.length > 0) await revertPaths(ws, violations.map((v) => v.path));
        signal?.throwIfAborted();
        if (violations.length > 0) {
          testFeedback = `You may only write test files. These changes were reverted: ${violations.map((v) => v.path).join(", ")}`;
          gate("privilege-tester-verify", false, attempt, testFeedback);
          continue;
        }
        if (!res.ok && !signal?.aborted) { testFeedback = `The previous attempt failed: ${res.error}`; gate("tester-verify-step", false, attempt, res.error ?? "step failed"); continue; }
        gate("privilege-tester-verify", true, attempt);
        // Tests written in an earlier attempt of this task still count, so rewriting identical tests is fine.
        const tests = changedBetween(taskStart, await snapshot(ws.path)).filter((p) => isTestFile(p, rules));
        const claims = readClaims(ws.path, tests);
        const trace = await traceTests(claims);
        const problems = tests.length === 0 ? ["No test files were written."] : [...trace.problems];
        if (item.covered && item.covered.length > 0) {
          const workingTreeClaims = readClaims(ws.path, await listTestFiles(ws.path, rules));
          const missing = item.covered.filter((id) => !workingTreeClaims.has(id));
          if (missing.length > 0) problems.push(`scenarios not claimed by any test: ${missing.join(", ")}`);
        }
        testFeedback = problems.join("\n");
        if (!gate("acceptance-tests-valid", problems.length === 0, attempt, testFeedback)) continue;
        if (item.testsFirst) {
          // Only the plan's command is held to this here; without one the check is as it always was.
          const linked = redCommand ? unsafeTests(ws.path, tests) : [];
          if (linked.length > 0) {
            testFeedback = `test files must be regular files, not links: ${linked.join(", ")}`;
            gate("acceptance-tests-valid", false, attempt, testFeedback);
            continue;
          }
          // With files for the plan's command, the check runs in a copy, so its writes never reach the worktree.
          const check = async (dir: string) => {
            const every = [...new Set([...tests, ...await listTestFiles(dir, rules)])];
            const unsafe = new Set(unsafeTests(dir, every));
            const frozen = freezeTests(dir, every.filter((p) => !unsafe.has(p)));
            const red = await redCheck(dir, tests, verifyOptions);
            const rewritten = await testsChangedSince(dir, frozen, rules);
            const kind = brokenRed(red, item.interface, dir);
            return { red, rewritten, kind };
          };
          const copied = redCommand && targetedTests(ws.path, tests, item.covered).length > 0;
          const { red, rewritten, kind } = copied
            ? await inCopy({ uncommitted: true }, check)
            : { red: await redCheck(ws.path, tests, verifyOptions), rewritten: [] as string[], kind: undefined };
          if (rewritten.length > 0) {
            testFeedback = "The red check command changed your test files. Tests must not be changed by running them.";
            gate("red", false, attempt, testFeedback, { changed: rewritten.length });
            continue;
          }
          if (kind) {
            const reason = `the red check could not tell a missing implementation from a broken environment: ${kind.reason}`;
            gate("red", false, attempt, reason, undefined, kind.detail);
            store.save(transition(store.load(runId), "awaiting_human", clock(), { reason, resumeTo: "building" }));
            throw new StopRun(reason);
          }
          if (!red.red) {
            testFeedback = `Your tests pass without any implementation, so they do not test anything yet. Write tests that fail until the behavior exists.${red.passing}`;
            gate("red", false, attempt, testFeedback);
            continue;
          }
          gate("red", true, attempt, "", { tests: tests.length, ...(red.files.length ? { targeted: red.files.length } : {}) });
          for (const file of red.files) targeted.add(file);
        }
        for (const p of tests) accept(p);
        needsTests = false;
        testFeedback = undefined;
      }

      if (!item.skipCoder && !testsOnly && !reviewOnly) {
        // ── CODE ──
        const prebuilt = preCoded;
        preCoded = undefined;
        const beforeCode = prebuilt?.before ?? await snapshot(ws.path);
        // A conflict report counts only if the coder committed nothing, so a step that may carry one notes where HEAD is.
        const design = !merge && !active && reviewed ? plan.design : undefined;
        const headNow = async () => ({ sha: await git(ws.path, ["rev-parse", "HEAD"]), branch: await git(ws.path, ["rev-parse", "--symbolic-full-name", "HEAD"]) });
        const headBefore = design ? await headNow() : undefined;
        const coded = prebuilt?.res ?? await step("coder", "code", input.coder, "coder", item.prompts.code([...acceptance].filter(([, c]) => c !== null).map(([p]) => p), codeFeedback, settled()), "workspace-write", attempt);

        // A report that comes with a commit is ignored. The commit goes back to being uncommitted, so that it is checked
        // and reviewed like any edit. A coder that left its branch is pointed back at it first, index and files as they
        // are, so that only the branch the step started on is moved.
        const line = design ? reportedLine(coded.output, design) : undefined;
        let head = line ? await headNow() : undefined;
        let committed = head !== undefined && head.sha !== headBefore!.sha;
        if (head && head.branch !== headBefore!.branch && headBefore!.branch !== "HEAD") {
          await git(ws.path, ["symbolic-ref", "HEAD", headBefore!.branch]);
          head = await headNow();
          committed ||= head.sha !== headBefore!.sha;
        }
        if (committed && head!.branch === headBefore!.branch) await git(ws.path, ["reset", "--soft", "-q", headBefore!.sha]);

        const imm = checkPlanImmutable(store.load(runId), ws.path);
        gate("spec-immutable", imm.ok, attempt, "the approved plan was modified");
        if (!imm.ok) {
          await restoreApprovedPlan(store.load(runId), ws);
          signal?.throwIfAborted();
          const reason = "an agent modified the approved plan; its changes were discarded and the run stopped";
          store.save(transition(store.load(runId), "failed", clock(), { reason }));
          throw new StopRun(reason);
        }
        const changedByCoder = prebuilt?.changed ?? changedBetween(beforeCode, await snapshot(ws.path));
        // Only the tester creates tests: what the coder added is removed, before anything can retry the step, and the
        // rest of its work is judged as usual. A merge brings the base's own test files, which stay.
        const added = merge ? [] : changedByCoder.filter((p) => isTestFile(p, rules) && !acceptance.has(p) && !beforeCode.has(p) && lstatSync(join(ws.path, p), { throwIfNoEntry: false }) !== undefined);
        if (added.length > 0) {
          await revertPaths(ws, added);
          gate("coder-tests-removed", true, attempt, "", { removed: added.length, paths: added.join(", ").slice(0, 300) });
        }
        const violations = findViolations(coderRole, changedByCoder.filter((p) => !added.includes(p)), rules);
        const tampered = [...acceptance].filter(([p, content]) => readOrNull(ws.path, p) !== content).map(([p]) => p);
        // Existing tests that are not acceptance tests are not the coder's to edit or delete either: if the plan supersedes one, the
        // coder names it and the tester decides. New test files are removed further down.
        const editedExisting: string[] = [];
        for (const p of changedByCoder) {
          if (isTestFile(p, rules) && !acceptance.has(p) && (await existsInCommit(ws.path, p))) editedExisting.push(p);
        }
        if (violations.length > 0 || tampered.length > 0 || editedExisting.length > 0) {
          for (const p of tampered) {
            const content = acceptance.get(p);
            if (content === null || content === undefined) rmSync(join(ws.path, p), { force: true });
            else installFile(ws.path, p, content);
          }
          const toRevert = [...violations.map((v) => v.path), ...editedExisting];
          if (toRevert.length > 0) await revertPaths(ws, toRevert);
          signal?.throwIfAborted();
          const restored = [...tampered, ...violations.map((v) => v.path)];
          codeFeedback = [
            restored.length > 0 ? `The acceptance tests are protected and the plan is read-only. Restored: ${restored.join(", ")}. Make the implementation satisfy the tests instead.` : "",
            editedExisting.length > 0 ? `Existing tests are not yours to edit or delete (restored: ${editedExisting.join(", ")}). If the plan removes or changes the behavior one of them checks, put a line "SUPERSEDED: <path>" in your reply and the reviewer will decide; otherwise make it pass.` : "",
          ].filter(Boolean).join("\n");
          reviewed = undefined;
          gate("privilege-coder", false, attempt, codeFeedback, { tampered: tampered.length, existingTests: editedExisting.length });
          continue;
        }
        signal?.throwIfAborted();
        if (!coded.ok && !signal?.aborted) { codeFeedback = `The previous attempt failed: ${coded.error}`; reviewed = undefined; gate("coder-step", false, attempt, "the coder step failed", undefined, coded.error ?? "step failed"); continue; }
        gate("privilege-coder", true, attempt);

        // ── CONFLICT: a plan task's coder may answer review comments by quoting the design instead of changing code ──
        if (line && !committed && changedByCoder.every((p) => added.includes(p))) {
          // A departure a person accepted is not contested again.
          if (!conflictsOfTask().some((c) => c.line === line && c.ending === "taken")) contested = { line, comments: reviewed! };
        }

        // ── PARALLEL: the declared interface, then the tester's tests, onto what the coder wrote ──
        if (parallelBuilt && item.interface?.length) {
          const missing = interfaceProblems(ws.path, item.interface);
          if (!gate("interface", missing.length === 0, attempt, missing.join("; "))) {
            codeFeedback = `The code does not match the declared interface: ${missing.join("; ")}`;
            reviewed = undefined;
            continue;
          }
        }
        if (prebuilt && build?.accepted) {
          copyTests(ws.path, build.accepted);
          for (const p of build.accepted.keys()) accept(p, build.accepted);
          gate("parallel-merge", true, attempt, "", { tests: build.accepted.size, overwritten: prebuilt.overwritten.join(", ").slice(0, 300) });
          removeTree(build.dir);
          build = undefined;
          needsTests = false;
          testFeedback = undefined;
          codeFeedback = undefined;
          reviewed = undefined;
        }

        // ── SUPERSEDE: the coder may name existing tests the plan makes obsolete; the tester decides, never the coder ──
        const nominated = await nominatedTests(coded.output, ws.path, acceptance, rules);
        if (nominated.length > 0) {
          await git(ws.path, ["add", "-A"]); // so that undoing a non-test change by the tester restores the coder's version, not the last commit's
          const beforeSupersede = await snapshot(ws.path);
          // What a step that did not finish left is nobody's decision: it is undone, and never saved as the task's work.
          const undoSupersede = async () => revertPaths(ws, changedBetween(beforeSupersede, await snapshot(ws.path)), "index");
          const sup = await step("tester", "supersede", tester, "tester.verify", item.prompts.supersede(nominated), registry.privilegeFor("tester", "verify"), attempt)
            .catch(async (error: unknown) => { await undoSupersede(); throw error; });
          if (!sup.ok && !signal?.aborted) {
            await undoSupersede();
            gate("supersede", false, attempt, `the tester step failed: ${sup.error ?? "no reason given"}`, { nominated: nominated.length });
          } else {
            const changedBySupersede = changedBetween(beforeSupersede, await snapshot(ws.path));
            if (signal?.aborted) {
              await revertPaths(ws, changedBySupersede, "index");
              signal.throwIfAborted();
            }
            const bad = findViolations(testerRole, changedBySupersede, rules).map((v) => v.path);
            if (bad.length > 0) await revertPaths(ws, bad, "index");
            const kept = changedBySupersede.filter((p) => !bad.includes(p));
            for (const p of kept) accept(p); // from here on the tester's decision is protected
            gate("supersede", true, attempt, "", { nominated: nominated.length, changed: kept.length, paths: kept.join(", ").slice(0, 300) });
          }
        }

      }

      // ── GREEN: the factory runs the pinned commands and reads the exit codes ──
      const beforeChecks = await merge?.snapshot();
      const results = await runCommands(ws.path, pinned, verifyOptions);
      const sinceTaskStart = merge ? [] : changedBetween(taskStart, await snapshot(ws.path));
      const evaluation = evaluateVerification(results, sinceTaskStart, rules, { requireTestChanges: item.testsFirst });
      if (merge && beforeChecks && changedBetween(beforeChecks, await merge.snapshot()).length) {
        evaluation.ok = false;
        evaluation.problems.push("A pinned command changed the merge resolution.");
      }
      signal?.throwIfAborted();
      const claims = readClaims(ws.path, sinceTaskStart.filter((p) => isTestFile(p, rules)));
      // Claims only here: when the commands fail, the failing output is the evidence, not a second "unverified" gate.
      const trace = await traceTests(claims);
      codeFeedback = [...evaluation.problems, ...trace.problems, failureFeedback(results)].filter(Boolean).join("\n\n");
      reviewed = undefined;
      const failingCommands = results.filter((r) => !r.ok).length;
      const verificationReason = `${failingCommands} of ${results.length} pinned commands failed${evaluation.problems.length > 0 ? `, ${evaluation.problems.length} verification problems` : ""}`;
      gate("verification", evaluation.ok, attempt, verificationReason, { failing: failingCommands }, codeFeedback);
      gate("traceability", trace.ok, attempt, trace.problems.join("; ").slice(0, 300), { claimed: claims.size });
      if (!evaluation.ok || !trace.ok) {
        // No agent can act on a timeout, so a person is asked. A merge's work cannot be kept, so it is not left here.
        if (!merge && onlyTimedOut(results)) {
          // A command killed midway may have rewritten a protected test.
          restoreProtected();
          const output = input.evidenceDir ? ` (output in evidence/${id}-${attempt}-verification.txt)` : "";
          const late = results.filter((r) => !r.ok).map(timedOutText).join("; ");
          await stopKeepingWork(`the checks ran out of time${output}: ${late}`, "unsure", codeFeedback, "", attempt, undefined, undefined, true);
        }
        if (item.skipCoder && !merge) {
          needsTests = true;
          testFeedback = codeFeedback;
        } else if (personsTestsOnly) {
          await stopKeepingWork("the checks still fail after the tester's correction", "unsure", codeFeedback, "", attempt);
        } else if (!merge && item.prompts.judge && !testsOnly && failingCommands > 0) codeFeedback = await judgeFailure(attempt, codeFeedback);
        continue;
      }
      codeFeedback = undefined;
      await confirmRed(attempt);

      // ── REVIEW: read-only judgment of the diff ──
      const diff = merge ? await merge.reviewDiff() : await diffForReview(ws);
      if (diff === undefined) {
        const reason = "the conflict resolutions are too large for the reviewer to see in full";
        gate("review", false, attempt, reason);
        store.save(transition(store.load(runId), "awaiting_human", clock(), { reason, resumeTo: "building" }));
        throw new StopRun(reason);
      }
      const beforeReview = merge ? await merge.snapshot() : await snapshot(ws.path);
      const reviewInput = item.prompts.review(diff, settled());
      const rev = await step("reviewer", contested ? "reconsider" : "review", input.reviewer, contested ? "reviewer.reconsider" : "reviewer.review",
        contested ? reconsiderPrompt(reviewInput, contested.line, contested.comments) : reviewInput, registry.privilegeFor("reviewer", "review"), attempt);
      const reviewWrites = findViolations(noWrites, changedBetween(beforeReview, merge ? await merge.snapshot() : await snapshot(ws.path)), rules);
      if (!merge && reviewWrites.length > 0) await revertPaths(ws, reviewWrites.map((v) => v.path), "index"); // back to the state that was reviewed
      signal?.throwIfAborted();
      const usable = rev.ok && reviewWrites.length === 0;
      let verdict: ReturnType<typeof parseVerdict> | undefined;
      if (contested) {
        const reply = usable ? parseReconsideration(rev.output) : undefined;
        const answer = reply?.conflict ?? "unusable";
        const request = reply?.conflict === "insisted" ? reply.request : contested.comments;
        gate("conflict", true, attempt, "", { answer });
        if (input.evidenceDir) {
          mkdirSync(input.evidenceDir, { recursive: true });
          writeFileSync(join(input.evidenceDir, `${id}-${attempt}-conflict.txt`), `answer: ${answer}\nline: ${contested.line}\nrequest: ${request}\n\nreply:\n${rev.ok ? rev.output : rev.error ?? "step failed"}\n`);
        }
        // A line a person kept is settled: an insisted request is dropped, and an unusable reply is like any other.
        const held = conflictsOfTask().some((c) => c.line === contested.line && c.ending === "kept");
        if (!held && reply?.conflict !== "withdrawn") await stopForConflict(contested.line, request, attempt, reply && { comments: reply.comments, tests: reply.tests });
        if (reply) {
          const ending = reply.conflict === "withdrawn" ? "withdrawn" as const : "kept" as const;
          const current = store.load(runId);
          store.save({ ...current, conflicts: [...(current.conflicts ?? []), { taskId: id, line: contested.line, request, ending }] });
          // With the request dropped and no other change asked for, the reviewer has no objection left.
          verdict = ending === "kept" ? { ...reply, approve: !reply.comments.trim() && reply.tests.length === 0 } : reply;
        }
      } else if (usable) verdict = parseVerdict(rev.output);
      if (!verdict || typeof verdict === "string") {
        const why = !rev.ok ? rev.error : reviewWrites.length > 0 ? "the review step changed files" : String(verdict);
        codeFeedback = undefined;
        gate("review-verdict", false, attempt, "the review was unusable", undefined, why); // what the reviewer or the CLI said goes to evidence only
        continue;
      }
      const asked = verdict.approve ? [] : verdict.tests;
      const asText = (requests: readonly TestRequest[]) => requests.map((r) => `for ${r.for}: ${r.assert}`).join("\n");
      const full = [verdict.comments, asked.length ? `TESTS ASKED FOR:\n${asText(asked)}` : ""].filter(Boolean).join("\n\n");
      gate("review", verdict.approve, attempt, "the reviewer asked for changes", { concerns: verdict.concerns.length }, verdict.approve ? undefined : full);
      if (!verdict.approve) {
        if (!(await takeRejection(asked, routedComments(verdict, full), attempt))) {
          codeFeedback = undefined;
          gate("review-verdict", false, attempt, "the rejection gave no comment and no test that rests on the spec");
        }
        continue;
      }

      signal?.throwIfAborted();
      const commit = await item.onSuccess({ attempts: attempt, concerns: [...withoutConflictText(verdict.concerns), ...ownConcerns] });
      finished = true;
      if (store.load(runId).unsavedWork?.taskId === id) store.save({ ...store.load(runId), unsavedWork: undefined });
      if (lastCoder) {
        const run = store.load(runId);
        if (run.followUp?.active) retainCoderStep(store, runId, coderReportId(run), lastCoder, input.redaction);
      }
      return { status: "done", commit, attempts: attempt };
    }
  } catch (e) {
    if (!(e instanceof StopRun)) throw e;
    keepCoderReport();
    return { status: "stopped", reason: e.message };
  } finally {
    await merge?.abort();
    // A parallel task that did not finish leaves nothing behind: not the tester's folder, and not the coder's files.
    if (parallelBuilt && !finished && !keepWork) await abandonBuild().catch(() => undefined);
    if (build) removeTree(build.dir);
  }
}

/** Whether at least one command failed, and every one that did only ran out of time. */
function onlyTimedOut(results: readonly CommandResult[]): boolean {
  const failed = results.filter((r) => !r.ok);
  return failed.length > 0 && failed.every((r) => r.timedOut);
}

function readFileUtf8(cwd: string, rel: string): string {
  return readFileSync(join(cwd, rel), "utf8");
}

/** The file's content, or null when it does not exist (a deleted test is part of what is protected). */
function readOrNull(cwd: string, rel: string): string | null {
  return existsSync(join(cwd, rel)) ? readFileUtf8(cwd, rel) : null;
}

async function existsInCommit(cwd: string, rel: string, commit = "HEAD"): Promise<boolean> {
  try {
    await git(cwd, ["cat-file", "-e", `${commit}:${rel}`]);
    return true;
  } catch {
    return false;
  }
}

const SUPERSEDED_LINE = /^\s*SUPERSEDED:\s*(\S+)\s*$/gm;

/** Existing test files the coder named as superseded: at most five, each a test in the last commit that is not already protected. */
async function nominatedTests(output: string, cwd: string, acceptance: ReadonlyMap<string, string | null>, rules: PathRules): Promise<string[]> {
  const out: string[] = [];
  for (const m of output.matchAll(SUPERSEDED_LINE)) {
    const p = m[1]!.replace(/^\.\//, "");
    if (p.startsWith("/") || p.split("/").includes("..") || out.includes(p) || acceptance.has(p)) continue;
    if (isTestFile(p, rules) && (await existsInCommit(cwd, p))) out.push(p);
    if (out.length === 5) break;
  }
  return out;
}
