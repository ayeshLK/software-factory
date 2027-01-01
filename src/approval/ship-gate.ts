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

import type { PathRules } from "../roles/privilege.js";
import type { RunStore } from "../run/store.js";
import type { RiskConfig } from "../schemas/config.js";
import type { Plan } from "../schemas/plan.js";
import type { Run, Workspace } from "../schemas/run.js";
import type { EventLog } from "../trace/log.js";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runCommands, timedOutText } from "../verify/commands.js";
import { failureFeedback } from "../verify/evaluate.js";
import { checkFinalTraceability } from "../verify/traceability.js";
import { draftPullRequestText, type DraftOutcome } from "../workspace/pr-text.js";
import { ship, type PullRequestClient } from "../workspace/ship.js";
import type { RoleAgent } from "../pipeline/task.js";
import type { PromptSet } from "../prompts/load.js";
import type { Budgets } from "../schemas/config.js";
import { branchFingerprint, git } from "../workspace/git.js";
import type { ApprovalChannel } from "./channel.js";
import { computeRisk, effectiveRisk, maxRisk, type RiskFacts } from "./risk.js";

/** Read the facts about the finished change straight from git and the run record. No agent is consulted. */
export async function collectRiskFacts(ws: Workspace, run: Run, reviewerConcerns: number): Promise<RiskFacts> {
  const retries = run.tasks.reduce((n, t) => n + Math.max(0, t.attempts - 1), 0);
  return { ...(await collectDiffFacts(ws)), retries, reviewerConcerns };
}

/** The facts that come from the branch's diff against its base. */
export async function collectDiffFacts(ws: Workspace, head = "HEAD", paths: string[] = []): Promise<Pick<RiskFacts, "changedPaths" | "diffLines">> {
  const numstat = await git(ws.path, ["--literal-pathspecs", "diff", "--no-renames", "--numstat", "-z", ws.baseCommit, head, "--", ...paths]);
  const changedPaths: string[] = [];
  let diffLines = 0;
  for (const entry of numstat.split("\0").filter(Boolean)) {
    const [add, del] = entry.split("\t", 2);
    changedPaths.push(entry.slice(add!.length + del!.length + 2));
    diffLines += (Number(add) || 0) + (Number(del) || 0); // binary files show "-"
  }
  return { changedPaths, diffLines };
}

/** Concerns the reviewer attached to approvals during the run, counted from the trace. */
export function countReviewerConcerns(log: EventLog): number {
  return log.read().reduce((n, e) => {
    const c = e.type === "task.done" ? e.data?.concerns : undefined;
    return n + (typeof c === "string" && c.trim() ? c.split(" | ").length : 0);
  }, 0);
}

export type ShipGateResult =
  /** Verification or traceability failed again at the end; nothing was asked of a human, nothing was shipped. */
  | { status: "blocked"; problems: string[]; unclaimed: string[] }
  /** The run's time ran out while the pull request text was drafted; nothing was shipped. */
  | { status: "stopped"; reason: string }
  | { status: "pr_opened"; url: string; risk: string; /** Set when the pull request text was not drafted. */ note?: string }
  | { status: "no_remote"; message: string; risk: string };

/**
 * The ship gate. The factory re-runs the pinned commands and the traceability check on the final branch, works out
 * the effective risk from facts, then opens a pull request for a person to review and merge.
 */
export async function shipGate(input: {
  store: RunStore;
  runId: string;
  workspace: Workspace;
  plan: Plan;
  riskConfig: RiskConfig;
  /** Accepted for compatibility with existing callers. */
  channel?: ApprovalChannel;
  log: EventLog;
  client: PullRequestClient;
  rules?: PathRules;
  /** Drafts the pull request title and description. Without it the factory uses its fallback title. */
  publisher?: { agent: RoleAgent; budgets: Budgets; titlePattern?: string; prompts?: PromptSet };
  /** Where failing evidence is kept, referenced from events. */
  evidenceDir?: string;
  verifyTimeoutMs?: number;
  clock?: () => Date;
}): Promise<ShipGateResult> {
  const { store, runId, workspace: ws, plan, log } = input;
  const rules = input.rules ?? { planDir: "openspec" };
  let run = store.load(runId);
  if (run.state !== "building" && run.state !== "shipping") throw new Error(`run ${runId} is ${run.state}; only a building or shipping run can ship`);
  const open = run.tasks.filter((t) => t.status !== "done").map((t) => t.id);
  if (open.length > 0) throw new Error(`tasks are not done: ${open.join(", ")}`);
  const pinned = run.pinnedCommands;
  if (!pinned?.length) throw new Error(`run ${runId} has no pinned verification commands`);

  if (run.state === "building") run = store.move(runId, "shipping");

  // Final proof on the branch that will be shipped, run by the factory.
  const results = await runCommands(ws.path, pinned, { timeoutMs: input.verifyTimeoutMs });
  const green = { ok: results.every((r) => r.ok), output: results.map((r) => r.output).join("\n") };
  const trace = await checkFinalTraceability(plan, ws.path, rules, green, ws.baseCommit);
  let evidenceRef: string | undefined;
  if (!green.ok && input.evidenceDir) {
    mkdirSync(input.evidenceDir, { recursive: true });
    writeFileSync(join(input.evidenceDir, "final-verification.txt"), failureFeedback(results));
    evidenceRef = "evidence/final-verification.txt";
  }
  log.append({ type: "gate", gate: "final-verification", ok: green.ok, evidenceRef, data: { failing: results.filter((r) => !r.ok).map((r) => r.name).join(", ") } });
  const blocked = !green.ok || !trace.ok;
  // Recorded so that approving a run whose branch has not changed since can be refused: the same checks would fail again.
  log.append({ type: "gate", gate: "final-traceability", ok: trace.ok, ...(blocked ? { data: { fingerprint: await branchFingerprint(ws.path) } } : trace.existingOnly.length ? { data: { existingOnly: trace.existingOnly.join(", ") } } : {}) });
  if (blocked) {
    const problems = [...results.filter((r) => !r.ok).map((r) => r.timedOut ? timedOutText(r) : `${r.name} failed (exit ${r.exitCode})`), ...trace.problems];
    store.move(runId, "awaiting_human", {
      reason: `final checks failed: ${problems.join("; ")}`,
      resumeTo: trace.unclaimed.length > 0 ? "shipping" : "building",
    });
    return { status: "blocked", problems, unclaimed: trace.unclaimed };
  }

  const computed = computeRisk(await collectRiskFacts(ws, run, countReviewerConcerns(log)), input.riskConfig);
  const effective = effectiveRisk(plan.risk, computed);
  // A changed assertion is never low risk: a person has to read it before merging.
  if (run.testChanges?.length) effective.level = maxRisk(effective.level, "medium");
  const riskReasons = [...effective.reasons.map((r) => r.why), ...(run.testChanges?.length ? ["accepted test assertions were changed after a judgement (see Changed tests)"] : [])];
  log.append({ type: "risk", data: { declared: plan.risk, computed: computed.level, effective: effective.level, reasons: riskReasons.join(" | ") } });

  const drafted: DraftOutcome = input.publisher
    ? await draftPullRequestText({ store, runId, workspace: ws, plan, log, clock: input.clock, publisher: input.publisher.agent, budgets: input.publisher.budgets, titlePattern: input.publisher.titlePattern, prompts: input.publisher.prompts })
    : { text: { title: `chore: ${plan.name}`, description: "" }, drafted: false, drafts: 0 };
  const after = store.load(runId);
  if (after.state !== "shipping") return { status: "stopped", reason: after.reason ?? "the run was stopped" };

  const lastPushedCommit = await git(ws.path, ["rev-parse", `refs/heads/${ws.branch}`]);
  const result = await ship(
    ws,
    { plan, text: { ...drafted.text, note: drafted.note }, tasks: run.tasks.map((t) => ({ id: t.id, description: plan.tasks.find((p) => p.id === t.id)?.description ?? t.id, status: t.status })), verification: results.map((r) => ({ name: r.name, ok: r.ok })), effectiveRisk: effective.level, riskReasons, ...(run.testChanges?.length ? { testChanges: run.testChanges } : {}), ...(run.conflicts?.length ? { conflicts: run.conflicts } : {}) },
    input.client,
  );
  if (result.status === "pr_opened") {
    const shipped = store.load(runId);
    store.save({ ...shipped, pullRequestUrl: result.url, followUp: { rounds: 0, ...shipped.followUp, lastPushedCommit } });
    store.move(runId, "done");
    log.append({ type: "shipped", ok: true, data: { url: result.url } });
    return { status: "pr_opened", url: result.url, risk: effective.level, ...(drafted.note ? { note: drafted.note } : {}) };
  }
  store.move(runId, "done");
  log.append({ type: "shipped", ok: true, data: { note: "no remote; branch left in place" } });
  return { status: "no_remote", message: result.message, risk: effective.level };
}

