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

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { HarnessAdapter, Privilege, StepResult } from "../harness/types.js";
import { coveredScenarios } from "../planning/coverage.js";
import { changeDir } from "../planning/planner.js";
import { markTaskDone } from "../planning/tasks.js";
import { canRetry, escalateRetries, evaluateBudgets, recordCall, stopOnBreach } from "../run/budgets.js";
import { transition } from "../run/state.js";
import type { RunStore } from "../run/store.js";
import { completeTask, startAttempt } from "../run/tasks.js";
import { changedBetween, findViolations, isTestFile, snapshot, type PathRules } from "../roles/privilege.js";
import { defaultRegistry, type RoleDefinition } from "../roles/registry.js";
import type { Budgets } from "../schemas/config.js";
import type { Plan, PlanTask } from "../schemas/plan.js";
import type { Workspace } from "../schemas/run.js";
import type { EventLog } from "../trace/log.js";
import { checkPlanImmutable, restoreApprovedPlan } from "../verify/approval.js";
import { runCommands } from "../verify/commands.js";
import { evaluateVerification, failureFeedback } from "../verify/evaluate.js";
import { checkTraceability, listTestFiles, readClaims } from "../verify/traceability.js";
import { commitTask, diffForReview, git, revertPaths } from "../workspace/git.js";
import { assemble } from "../prompts/assemble.js";
import type { PromptKey } from "../prompts/core.js";
import { builtInPromptSet, type PromptSet } from "../prompts/load.js";
import { codePrompt, reviewPrompt, supersedePrompt, verifyPrompt } from "./prompts.js";
import { parseVerdict } from "./verdict.js";

export interface RoleAgent {
  adapter: HarnessAdapter;
  model: string;
}

export interface TaskInput {
  store: RunStore;
  runId: string;
  workspace: Workspace;
  plan: Plan;
  task: PlanTask;
  coder: RoleAgent;
  reviewer: RoleAgent;
  budgets: Budgets;
  log: EventLog;
  rules?: PathRules;
  /** Per role: continue the previous session of the same step when it is retried, or start fresh (the default). */
  retrySession?: Partial<Record<"coder" | "reviewer", "fresh" | "resume">>;
  /** Where failing evidence (command output, feedback) is kept, referenced from gate events. Under the run directory. */
  evidenceDir?: string;
  /** Prompt layers. Defaults to the built-in prompts only. */
  prompts?: PromptSet;
  verifyTimeoutMs?: number;
  stepTimeoutMs?: number;
  clock?: () => Date;
}

export type TaskOutcome =
  | { status: "done"; commit: string; attempts: number }
  /** Out of retries: the run waits for a human, with the evidence. */
  | { status: "escalated"; reason: string; attempts: number }
  /** The run was stopped: a budget ran out, or an agent changed the approved plan. */
  | { status: "stopped"; reason: string };

class StopRun extends Error {}

/**
 * One task through the pipeline, every judgment made by the factory:
 *
 *   reviewer writes acceptance tests (VERIFY) --> they must FAIL before any implementation (red)
 *   coder implements --> plan unchanged, acceptance tests untouched, pinned commands pass, tests ran,
 *                        scenarios traced (green)
 *   reviewer reviews the diff (REVIEW) --> factory ticks the task and commits
 *
 * Failures return to the role that can fix them, within the retry budget.
 */
export async function runTask(input: TaskInput): Promise<TaskOutcome> {
  const { store, runId, workspace: ws, plan, task, log, budgets } = input;
  const rules = input.rules ?? { planDir: "openspec" };
  const clock = input.clock ?? (() => new Date());
  const prompts = input.prompts ?? builtInPromptSet();
  const pinnedForPrompt = store.load(runId).pinnedCommands?.map((c) => c.command).join("; ");
  const registry = defaultRegistry();
  const reviewerRole = registry.get("reviewer");
  const coderRole = registry.get("coder");
  const noWrites: RoleDefinition = { name: "reviewer (review phase)", agent: true, privileges: { default: "read-only" }, writes: "nothing" };
  const pinned = store.load(runId).pinnedCommands;
  if (!pinned || pinned.length === 0) throw new Error(`run ${runId} has no pinned verification commands; approve the plan first`);
  const tasksFile = join(changeDir(ws.path, store.load(runId).approval!.change), "tasks.md");

  const taskStart = await snapshot(ws.path);
  const covered = coveredScenarios(plan, task);
  let acceptance: Map<string, string | null> | undefined; // protected acceptance test files and their content; null means deleted
  let testFeedback: string | undefined;
  let codeFeedback: string | undefined;
  let lastFailure = "";
  let lastFailureSeq: number | undefined;

  /** Record a gate result. A failure also becomes the evidence the next attempt (or a human) is shown. */
  const gate = (name: string, ok: boolean, attempt: number, evidence = "", data?: Record<string, string | number | boolean | null>, full?: string): boolean => {
    let evidenceRef: string | undefined;
    if (!ok && full && input.evidenceDir) {
      evidenceRef = `evidence/${task.id}-${attempt}-${name}.txt`;
      mkdirSync(join(input.evidenceDir, ".."), { recursive: true });
      mkdirSync(input.evidenceDir, { recursive: true });
      writeFileSync(join(input.evidenceDir, `${task.id}-${attempt}-${name}.txt`), full);
    }
    const seq = log.append({ type: "gate", gate: name, ok, taskId: task.id, attempt, parent: ok ? undefined : lastFailureSeq, evidenceRef, data }).seq;
    if (!ok) {
      lastFailure = `${name}: ${evidence}`;
      lastFailureSeq = seq;
    }
    return ok;
  };

  const lastSession = new Map<string, string>();

  async function step(role: "coder" | "reviewer", phase: string, agent: RoleAgent, key: PromptKey, runInput: string, privilege: Privilege, attempt: number): Promise<StepResult> {
    const run = recordCall(store.load(runId));
    store.save(run);
    const breach = evaluateBudgets(run, budgets, clock());
    if (breach) {
      store.save(stopOnBreach(run, breach, clock()));
      log.append({ type: "stopped", ok: false, taskId: task.id, data: { reason: breach.message } });
      throw new StopRun(breach.message);
    }
    const built = assemble(prompts, key, {
      harness: agent.adapter.name, model: agent.model, runInput,
      values: { base_branch: ws.baseBranch, verification_commands: pinnedForPrompt },
    });
    const sessionKey = `${role}:${phase}`;
    const resumeSessionId = input.retrySession?.[role] === "resume" ? lastSession.get(sessionKey) : undefined;
    const res = await agent.adapter.run({ role, prompt: built.prompt, system: built.system, cwd: ws.path, model: agent.model, privilege, timeoutMs: input.stepTimeoutMs, resumeSessionId });
    if (res.sessionRef?.sessionId) lastSession.set(sessionKey, res.sessionRef.sessionId);
    log.append({
      type: "step", taskId: task.id, attempt, role, harness: agent.adapter.name, model: agent.model, ok: res.ok,
      parent: lastFailureSeq, sessionRef: res.sessionRef, costUsd: res.costUsd, tokens: res.tokens, durationMs: res.durationMs,
      versions: { harnessCli: res.harnessVersion, promptHashes: built.promptHashes },
      data: built.customizations.length ? { phase, customizations: built.customizations.join(" | ") } : { phase },
    });
    return res;
  }

  // A task that changes nothing has nothing for the reviewer to test or the coder to build: the pinned commands alone decide,
  // no agent runs, and a failure goes straight to a person because no agent could repair it.
  if (task.verifyOnly) {
    store.save(startAttempt(store.load(runId), task.id));
    log.append({ type: "attempt", taskId: task.id, attempt: 1 });
    const before = await snapshot(ws.path);
    const results = await runCommands(ws.path, pinned, { timeoutMs: input.verifyTimeoutMs });
    const touched = changedBetween(before, await snapshot(ws.path));
    const failed = results.some((r) => !r.ok);
    if (touched.length > 0) await revertPaths(ws, touched);
    const problem = failed ? failureFeedback(results) : touched.length > 0 ? `a verify-only task may not change files, and the commands changed: ${touched.join(", ")} (reverted)` : "";
    gate("verification", !problem, 1, problem.slice(0, 300), { failing: results.filter((r) => !r.ok).length, verifyOnly: true }, problem);
    if (problem) {
      const stopped = store.save(escalateRetries(store.load(runId), task.id, lastFailure, clock()));
      log.append({ type: "escalated", ok: false, taskId: task.id, parent: lastFailureSeq, data: { reason: lastFailure.slice(0, 300) } });
      return { status: "escalated", reason: stopped.reason ?? lastFailure, attempts: 1 };
    }
    markTaskDone(tasksFile, task.id);
    const commit = await commitTask(ws, task);
    store.save(completeTask(store.load(runId), task.id));
    log.append({ type: "task.done", ok: true, taskId: task.id, attempt: 1, data: { commit, verifyOnly: true } });
    return { status: "done", commit, attempts: 1 };
  }

  try {
    for (;;) {
      let run = store.load(runId);
      const t = run.tasks.find((x) => x.id === task.id)!;
      if (t.attempts > 0 && !canRetry(t, budgets)) {
        run = store.save(escalateRetries(run, task.id, lastFailure || "no attempt succeeded", clock()));
        log.append({ type: "escalated", ok: false, taskId: task.id, parent: lastFailureSeq, data: { reason: lastFailure.slice(0, 300) } });
        return { status: "escalated", reason: run.reason ?? lastFailure, attempts: t.attempts };
      }
      run = store.save(startAttempt(run, task.id));
      const attempt = t.attempts + 1;
      log.append({ type: "attempt", taskId: task.id, attempt, parent: lastFailureSeq });

      // ── VERIFY: the reviewer writes acceptance tests that must fail before any implementation exists ──
      if (!acceptance) {
        const before = await snapshot(ws.path);
        const res = await step("reviewer", "verify", input.reviewer, "reviewer.verify", verifyPrompt(plan, task, testFeedback), registry.privilegeFor("reviewer", "verify"), attempt);
        if (!res.ok) { testFeedback = `The previous attempt failed: ${res.error}`; gate("reviewer-verify-step", false, attempt, res.error ?? "step failed"); continue; }
        const stepChanges = changedBetween(before, await snapshot(ws.path));
        const violations = findViolations(reviewerRole, stepChanges, rules);
        if (violations.length > 0) {
          await revertPaths(ws, violations.map((v) => v.path));
          testFeedback = `You may only write test files. These changes were reverted: ${violations.map((v) => v.path).join(", ")}`;
          gate("privilege-reviewer-verify", false, attempt, testFeedback);
          continue;
        }
        gate("privilege-reviewer-verify", true, attempt);
        // Tests written in an earlier attempt of this task still count, so rewriting identical tests is fine.
        const tests = changedBetween(taskStart, await snapshot(ws.path)).filter((p) => isTestFile(p, rules));
        const claims = readClaims(ws.path, tests);
        const trace = checkTraceability(plan, claims);
        const problems = tests.length === 0 ? ["No test files were written."] : trace.problems;
        if (covered.length > 0) {
          const workingTreeClaims = readClaims(ws.path, await listTestFiles(ws.path, rules));
          const missing = covered.filter((id) => !workingTreeClaims.has(id));
          if (missing.length > 0) problems.push(`scenarios not claimed by any test: ${missing.join(", ")}`);
        }
        testFeedback = problems.join("\n");
        if (!gate("acceptance-tests-valid", problems.length === 0, attempt, testFeedback)) {
          continue;
        }
        const red = await runCommands(ws.path, pinned, { timeoutMs: input.verifyTimeoutMs });
        const isRed = red.some((r) => !r.ok);
        if (!isRed) {
          testFeedback = "Your tests pass without any implementation, so they do not test anything yet. Write tests that fail until the behavior exists.";
          gate("red", false, attempt, testFeedback);
          continue;
        }
        gate("red", true, attempt, "", { tests: tests.length });
        acceptance = new Map(tests.map((p) => [p, readOrNull(ws.path, p)]));
        testFeedback = undefined;
      }

      // ── CODE ──
      const beforeCode = await snapshot(ws.path);
      const coded = await step("coder", "code", input.coder, "coder", codePrompt(plan, task, [...acceptance].filter(([, c]) => c !== null).map(([p]) => p), pinned, codeFeedback), "workspace-write", attempt);
      if (!coded.ok) { codeFeedback = `The previous attempt failed: ${coded.error}`; gate("coder-step", false, attempt, coded.error ?? "step failed"); continue; }

      const imm = checkPlanImmutable(store.load(runId), ws.path);
      gate("spec-immutable", imm.ok, attempt, "the approved plan was modified");
      if (!imm.ok) {
        await restoreApprovedPlan(store.load(runId), ws);
        const reason = "an agent modified the approved plan; its changes were discarded and the run stopped";
        store.save(transition(store.load(runId), "failed", clock(), { reason }));
        throw new StopRun(reason);
      }
      const changedByCoder = changedBetween(beforeCode, await snapshot(ws.path));
      const violations = findViolations(coderRole, changedByCoder, rules);
      const tampered = [...acceptance].filter(([p, content]) => readOrNull(ws.path, p) !== content).map(([p]) => p);
      // Existing tests that are not acceptance tests are not the coder's to edit or delete either: if the plan supersedes one, the
      // coder names it and the reviewer decides. New test files are fine.
      const editedExisting: string[] = [];
      for (const p of changedByCoder) {
        if (isTestFile(p, rules) && !acceptance.has(p) && (await existsInHead(ws.path, p))) editedExisting.push(p);
      }
      if (violations.length > 0 || tampered.length > 0 || editedExisting.length > 0) {
        for (const p of tampered) {
          const content = acceptance.get(p);
          if (content === null || content === undefined) rmSync(join(ws.path, p), { force: true });
          else writeFileSync(join(ws.path, p), content);
        }
        const toRevert = [...violations.map((v) => v.path), ...editedExisting];
        if (toRevert.length > 0) await revertPaths(ws, toRevert);
        const restored = [...tampered, ...violations.map((v) => v.path)];
        codeFeedback = [
          restored.length > 0 ? `The acceptance tests are protected and the plan is read-only. Restored: ${restored.join(", ")}. Make the implementation satisfy the tests instead.` : "",
          editedExisting.length > 0 ? `Existing tests are not yours to edit or delete (restored: ${editedExisting.join(", ")}). If the plan removes or changes the behavior one of them checks, put a line "SUPERSEDED: <path>" in your reply and the reviewer will decide; otherwise make it pass.` : "",
        ].filter(Boolean).join("\n");
        gate("privilege-coder", false, attempt, codeFeedback, { tampered: tampered.length, existingTests: editedExisting.length });
        continue;
      }
      gate("privilege-coder", true, attempt);

      // ── SUPERSEDE: the coder may name existing tests the plan makes obsolete; the reviewer decides, never the coder ──
      const nominated = await nominatedTests(coded.output, ws.path, acceptance, rules);
      if (nominated.length > 0) {
        await git(ws.path, ["add", "-A"]); // so that undoing a non-test change by the reviewer restores the coder's version, not the last commit's
        const beforeSupersede = await snapshot(ws.path);
        const sup = await step("reviewer", "supersede", input.reviewer, "reviewer.verify", supersedePrompt(plan, task, nominated), registry.privilegeFor("reviewer", "verify"), attempt);
        if (!sup.ok) {
          gate("supersede", false, attempt, `the reviewer step failed: ${sup.error ?? "no reason given"}`, { nominated: nominated.length });
        } else {
          const changedBySupersede = changedBetween(beforeSupersede, await snapshot(ws.path));
          const bad = findViolations(reviewerRole, changedBySupersede, rules).map((v) => v.path);
          if (bad.length > 0) await revertPaths(ws, bad, "index");
          const kept = changedBySupersede.filter((p) => !bad.includes(p));
          for (const p of kept) acceptance.set(p, readOrNull(ws.path, p)); // from here on the reviewer's decision is protected
          gate("supersede", true, attempt, "", { nominated: nominated.length, changed: kept.length, paths: kept.join(", ").slice(0, 300) });
        }
      }

      // ── GREEN: the factory runs the pinned commands and reads the exit codes ──
      const results = await runCommands(ws.path, pinned, { timeoutMs: input.verifyTimeoutMs });
      const sinceTaskStart = changedBetween(taskStart, await snapshot(ws.path));
      const evaluation = evaluateVerification(results, sinceTaskStart, rules);
      const claims = readClaims(ws.path, sinceTaskStart.filter((p) => isTestFile(p, rules)));
      // Claims only here: when the commands fail, the failing output is the evidence, not a second "unverified" gate.
      const trace = checkTraceability(plan, claims);
      codeFeedback = [...evaluation.problems, ...trace.problems, failureFeedback(results)].filter(Boolean).join("\n\n");
      gate("verification", evaluation.ok, attempt, codeFeedback.slice(0, 300), { failing: results.filter((r) => !r.ok).length }, codeFeedback);
      gate("traceability", trace.ok, attempt, trace.problems.join("; ").slice(0, 300), { claimed: claims.size });
      if (!evaluation.ok || !trace.ok) continue;
      codeFeedback = undefined;

      // ── REVIEW: read-only judgment of the diff ──
      const diff = await diffForReview(ws);
      const beforeReview = await snapshot(ws.path);
      const rev = await step("reviewer", "review", input.reviewer, "reviewer.review", reviewPrompt(plan, task, diff), registry.privilegeFor("reviewer", "review"), attempt);
      const reviewWrites = findViolations(noWrites, changedBetween(beforeReview, await snapshot(ws.path)), rules);
      if (reviewWrites.length > 0) await revertPaths(ws, reviewWrites.map((v) => v.path), "index"); // back to the state that was reviewed
      const verdict = rev.ok && reviewWrites.length === 0 ? parseVerdict(rev.output) : undefined;
      if (!verdict || typeof verdict === "string") {
        const why = !rev.ok ? rev.error : reviewWrites.length > 0 ? "the review step changed files" : String(verdict);
        codeFeedback = undefined;
        gate("review-verdict", false, attempt, `unusable review: ${why}`);
        continue;
      }
      gate("review", verdict.approve, attempt, verdict.comments.slice(0, 300), { concerns: verdict.concerns.length });
      if (!verdict.approve) {
        codeFeedback = `REVIEWER FEEDBACK:\n${verdict.comments || "(no comments)"}`;
        continue;
      }

      // ── DONE: the factory, not an agent, ticks the task ──
      markTaskDone(tasksFile, task.id);
      const commit = await commitTask(ws, task);
      store.save(completeTask(store.load(runId), task.id));
      log.append({ type: "task.done", ok: true, taskId: task.id, attempt, data: { commit, concerns: verdict.concerns.join(" | ").slice(0, 500) } });
      return { status: "done", commit, attempts: attempt };
    }
  } catch (e) {
    if (e instanceof StopRun) return { status: "stopped", reason: e.message };
    throw e;
  }
}

function readFileUtf8(cwd: string, rel: string): string {
  return readFileSync(join(cwd, rel), "utf8");
}

/** The file's content, or null when it does not exist (a deleted test is part of what is protected). */
function readOrNull(cwd: string, rel: string): string | null {
  return existsSync(join(cwd, rel)) ? readFileUtf8(cwd, rel) : null;
}

/** Whether the file is part of the last commit, that is, it existed before this attempt's work began. */
async function existsInHead(cwd: string, rel: string): Promise<boolean> {
  try {
    await git(cwd, ["cat-file", "-e", `HEAD:${rel}`]);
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
    if (isTestFile(p, rules) && (await existsInHead(cwd, p))) out.push(p);
    if (out.length === 5) break;
  }
  return out;
}
