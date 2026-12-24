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
import { canRetry, escalateRetries, evaluateBudgets, recordCall, stopOnBreach } from "../run/budgets.js";
import { transition } from "../run/state.js";
import type { RunStore } from "../run/store.js";
import { startAttempt } from "../run/tasks.js";
import { changedBetween, findViolations, isTestFile, snapshot, type PathRules } from "../roles/privilege.js";
import { defaultRegistry, type RoleDefinition } from "../roles/registry.js";
import type { Budgets } from "../schemas/config.js";
import type { Plan } from "../schemas/plan.js";
import type { Workspace } from "../schemas/run.js";
import type { EventLog } from "../trace/log.js";
import { checkPlanImmutable, restoreApprovedPlan } from "../verify/approval.js";
import { runCommands } from "../verify/commands.js";
import { evaluateVerification, failureFeedback } from "../verify/evaluate.js";
import { checkTraceability, listTestFiles, parseClaims, readClaims } from "../verify/traceability.js";
import { diffForReview, git, revertPaths } from "../workspace/git.js";
import { assemble } from "../prompts/assemble.js";
import type { PromptKey } from "../prompts/core.js";
import { builtInPromptSet, type PromptSet } from "../prompts/load.js";
import { parseVerdict } from "./verdict.js";

export interface RoleAgent {
  adapter: HarnessAdapter;
  model: string;
}

export interface WorkItemInput {
  store: RunStore;
  runId: string;
  workspace: Workspace;
  coder: RoleAgent;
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
  /** Prompt layers. Defaults to the built-in prompts only. */
  prompts?: PromptSet;
  verifyTimeoutMs?: number;
  stepTimeoutMs?: number;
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
  editTests?: boolean;
  skipCoder?: boolean;
  merge?: {
    resolve(step: (role: "coder" | "tester", prompt: string) => Promise<StepResult>, feedback?: string): Promise<{ reason: string; blocked?: boolean } | undefined>;
    snapshot(): Promise<Awaited<ReturnType<typeof snapshot>>>;
    reviewDiff(): Promise<string | undefined>;
    abort(): Promise<void>;
  };
  prompts: {
    verify(feedback?: string): string;
    code(acceptanceFiles: readonly string[], feedback?: string): string;
    review(diff: string): string;
    supersede(paths: readonly string[]): string;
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
  const verifyOptions = { timeoutMs: input.verifyTimeoutMs, signal };
  const claimOptions = item.claimsRequired ? {} : { required: [] };
  const claimBaseline = initialRun.followUp?.active && !merge ? await git(ws.path, ["rev-parse", "HEAD"]) : undefined;
  const baselineClaims = new Map<string, Set<string>>();

  async function traceTests(claims: ReadonlyMap<string, string[]>) {
    if (!claimBaseline) return checkTraceability(plan, claims, claimOptions);
    // Compare claims per file so copying an unrelated claim into a new test still fails.
    for (const path of new Set([...claims.values()].flat())) {
      if (baselineClaims.has(path)) continue;
      const content = await existsInCommit(ws.path, path, claimBaseline)
        ? await git(ws.path, ["show", `${claimBaseline}:${path}`])
        : "";
      baselineClaims.set(path, new Set(parseClaims(content)));
    }
    const judgeUnknown = new Map<string, string[]>();
    for (const [scenario, paths] of claims) {
      const added = paths.filter((path) => !baselineClaims.get(path)?.has(scenario));
      if (added.length) judgeUnknown.set(scenario, added);
    }
    return checkTraceability(plan, claims, { ...claimOptions, judgeUnknown });
  }

  const taskStart = merge ? new Map<string, string>() : await snapshot(ws.path);
  // Protected tests and their content. A null value means the tester deleted the file.
  const acceptance = new Map<string, string | null>();
  let needsTests = item.testsFirst || item.editTests;
  let testFeedback: string | undefined;
  let codeFeedback: string | undefined;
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
      lastFailure = `${name}: ${evidence}`;
      lastFailureSeq = seq;
    }
    return ok;
  };

  const lastSession = new Map<string, string>();

  async function step(role: "coder" | "tester" | "reviewer", phase: string, agent: RoleAgent, key: PromptKey, runInput: string, privilege: Privilege, attempt: number): Promise<StepResult> {
    signal?.throwIfAborted();
    const run = recordCall(store.load(runId));
    store.save(run);
    const breach = evaluateBudgets(run, budgets, clock());
    if (breach) {
      store.save(stopOnBreach(run, breach, clock()));
      log.append({ type: "stopped", ok: false, taskId: id, data: { reason: breach.message } });
      throw new StopRun(breach.message);
    }
    const built = assemble(prompts, key, {
      harness: agent.adapter.name, model: agent.model, runInput,
      followUp: run.followUp?.active ? { testsFirst: item.testsFirst } : undefined,
      values: { base_branch: ws.baseBranch, verification_commands: pinnedForPrompt },
    });
    const sessionKey = `${role}:${phase}`;
    const resumeSessionId = input.retrySession?.[role] === "resume" ? lastSession.get(sessionKey) : undefined;
    const res = await agent.adapter.run({ role, prompt: built.prompt, system: built.system, cwd: ws.path, model: agent.model, privilege, timeoutMs: input.stepTimeoutMs, resumeSessionId, signal });
    if (res.sessionRef?.sessionId) lastSession.set(sessionKey, res.sessionRef.sessionId);
    log.append({
      type: "step", taskId: id, attempt, role, harness: agent.adapter.name, model: agent.model, ok: res.ok && !signal?.aborted,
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
    return res;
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
      if (work.attempts > 0 && !canRetry(work, budgets)) {
        const evidence = lastFailure || "no attempt succeeded";
        const stopped = store.save(active
          ? transition(run, "awaiting_human", clock(), { reason: `follow-up retry limit reached: ${evidence}`, resumeTo: run.state })
          : escalateRetries(run, id, evidence, clock()));
        log.append({ type: "escalated", ok: false, taskId: id, parent: lastFailureSeq, data: active ? undefined : { reason: lastFailure.slice(0, 300) } });
        return { status: "escalated", reason: stopped.reason ?? lastFailure, attempts: work.attempts };
      }
      const attempt = work.attempts + 1;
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

      // ── VERIFY: the tester writes acceptance tests that must fail before any implementation exists ──
      if (needsTests) {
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
          const red = await runCommands(ws.path, pinned, verifyOptions);
          if (red.every((r) => r.ok)) {
            testFeedback = "Your tests pass without any implementation, so they do not test anything yet. Write tests that fail until the behavior exists.";
            gate("red", false, attempt, testFeedback);
            continue;
          }
          gate("red", true, attempt, "", { tests: tests.length });
        }
        for (const p of tests) acceptance.set(p, readOrNull(ws.path, p));
        needsTests = false;
        testFeedback = undefined;
      }

      if (!item.skipCoder) {
        // ── CODE ──
        const beforeCode = await snapshot(ws.path);
        const coded = await step("coder", "code", input.coder, "coder", item.prompts.code([...acceptance].filter(([, c]) => c !== null).map(([p]) => p), codeFeedback), "workspace-write", attempt);

        const imm = checkPlanImmutable(store.load(runId), ws.path);
        gate("spec-immutable", imm.ok, attempt, "the approved plan was modified");
        if (!imm.ok) {
          await restoreApprovedPlan(store.load(runId), ws);
          signal?.throwIfAborted();
          const reason = "an agent modified the approved plan; its changes were discarded and the run stopped";
          store.save(transition(store.load(runId), "failed", clock(), { reason }));
          throw new StopRun(reason);
        }
        const changedByCoder = changedBetween(beforeCode, await snapshot(ws.path));
        const violations = findViolations(coderRole, changedByCoder, rules);
        const tampered = [...acceptance].filter(([p, content]) => readOrNull(ws.path, p) !== content).map(([p]) => p);
        // Existing tests that are not acceptance tests are not the coder's to edit or delete either: if the plan supersedes one, the
        // coder names it and the tester decides. New test files are fine.
        const editedExisting: string[] = [];
        for (const p of changedByCoder) {
          if (isTestFile(p, rules) && !acceptance.has(p) && (await existsInCommit(ws.path, p))) editedExisting.push(p);
        }
        if (violations.length > 0 || tampered.length > 0 || editedExisting.length > 0) {
          for (const p of tampered) {
            const content = acceptance.get(p);
            if (content === null || content === undefined) rmSync(join(ws.path, p), { force: true });
            else writeFileSync(join(ws.path, p), content);
          }
          const toRevert = [...violations.map((v) => v.path), ...editedExisting];
          if (toRevert.length > 0) await revertPaths(ws, toRevert);
          signal?.throwIfAborted();
          const restored = [...tampered, ...violations.map((v) => v.path)];
          codeFeedback = [
            restored.length > 0 ? `The acceptance tests are protected and the plan is read-only. Restored: ${restored.join(", ")}. Make the implementation satisfy the tests instead.` : "",
            editedExisting.length > 0 ? `Existing tests are not yours to edit or delete (restored: ${editedExisting.join(", ")}). If the plan removes or changes the behavior one of them checks, put a line "SUPERSEDED: <path>" in your reply and the reviewer will decide; otherwise make it pass.` : "",
          ].filter(Boolean).join("\n");
          gate("privilege-coder", false, attempt, codeFeedback, { tampered: tampered.length, existingTests: editedExisting.length });
          continue;
        }
        signal?.throwIfAborted();
        if (!coded.ok && !signal?.aborted) { codeFeedback = `The previous attempt failed: ${coded.error}`; gate("coder-step", false, attempt, coded.error ?? "step failed"); continue; }
        gate("privilege-coder", true, attempt);

        // ── SUPERSEDE: the coder may name existing tests the plan makes obsolete; the tester decides, never the coder ──
        const nominated = await nominatedTests(coded.output, ws.path, acceptance, rules);
        if (nominated.length > 0) {
          await git(ws.path, ["add", "-A"]); // so that undoing a non-test change by the tester restores the coder's version, not the last commit's
          const beforeSupersede = await snapshot(ws.path);
          const sup = await step("tester", "supersede", tester, "tester.verify", item.prompts.supersede(nominated), registry.privilegeFor("tester", "verify"), attempt);
          if (!sup.ok && !signal?.aborted) {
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
            for (const p of kept) acceptance.set(p, readOrNull(ws.path, p)); // from here on the tester's decision is protected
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
      gate("verification", evaluation.ok, attempt, codeFeedback.slice(0, 300), { failing: results.filter((r) => !r.ok).length }, codeFeedback);
      gate("traceability", trace.ok, attempt, trace.problems.join("; ").slice(0, 300), { claimed: claims.size });
      if (!evaluation.ok || !trace.ok) {
        if (item.skipCoder && !merge) {
          needsTests = true;
          testFeedback = codeFeedback;
        }
        continue;
      }
      codeFeedback = undefined;

      // ── REVIEW: read-only judgment of the diff ──
      const diff = merge ? await merge.reviewDiff() : await diffForReview(ws);
      if (diff === undefined) {
        const reason = "the conflict resolutions are too large for the reviewer to see in full";
        gate("review", false, attempt, reason);
        store.save(transition(store.load(runId), "awaiting_human", clock(), { reason, resumeTo: "building" }));
        throw new StopRun(reason);
      }
      const beforeReview = merge ? await merge.snapshot() : await snapshot(ws.path);
      const rev = await step("reviewer", "review", input.reviewer, "reviewer.review", item.prompts.review(diff), registry.privilegeFor("reviewer", "review"), attempt);
      const reviewWrites = findViolations(noWrites, changedBetween(beforeReview, merge ? await merge.snapshot() : await snapshot(ws.path)), rules);
      if (!merge && reviewWrites.length > 0) await revertPaths(ws, reviewWrites.map((v) => v.path), "index"); // back to the state that was reviewed
      signal?.throwIfAborted();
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
        if (item.skipCoder && !merge) {
          needsTests = true;
          testFeedback = codeFeedback;
        }
        continue;
      }

      signal?.throwIfAborted();
      const commit = await item.onSuccess({ attempts: attempt, concerns: verdict.concerns });
      return { status: "done", commit, attempts: attempt };
    }
  } catch (e) {
    if (e instanceof StopRun) return { status: "stopped", reason: e.message };
    throw e;
  } finally {
    await merge?.abort();
  }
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
