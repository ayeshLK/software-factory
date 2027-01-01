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

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { HarnessAdapter } from "../harness/types.js";
import { planContext } from "../pipeline/prompts.js";
import { assemble } from "../prompts/assemble.js";
import type { PromptSet } from "../prompts/load.js";
import { defaultRegistry } from "../roles/registry.js";
import type { Budgets } from "../schemas/config.js";
import type { Plan } from "../schemas/plan.js";
import type { Run, Workspace } from "../schemas/run.js";
import type { EventLog } from "../trace/log.js";
import { discardUncommitted, git } from "../workspace/git.js";
import type { PullRequestComment } from "../workspace/ship.js";
import { stepTimeBreach, evaluateBudgets, recordCall, stepAllowance, stopOnBreach, type BudgetBreach } from "./budgets.js";
import type { RunStore } from "./store.js";

const fields = { id: z.string(), explanation: z.string().optional() };
const fixDecision = z.strictObject({ ...fields, decision: z.literal("fix"), kind: z.enum(["behavior", "test", "other"]), request: z.string().max(1000).trim().min(1) });
const decisionSchema = z.discriminatedUnion("decision", [
  fixDecision,
  z.strictObject({ ...fields, decision: z.literal("decline"), reason: z.enum(["already-done", "incorrect", "out-of-scope", "preference", "suspicious"]) }),
  z.strictObject({ ...fields, decision: z.literal("person") }),
  z.strictObject({ ...fields, decision: z.literal("none") }),
]);
const answer = z.strictObject({
  comments: z.array(decisionSchema),
});

type Decision = OmitExplanation<z.infer<typeof answer>["comments"][number]>;
type OmitExplanation<T> = T extends { explanation?: string } ? Omit<T, "explanation"> : never;

function parseDecisions(output: string, comments: readonly PullRequestComment[]): Decision[] | undefined {
  let value: unknown;
  try {
    value = JSON.parse(output);
  } catch {
    return undefined;
  }
  const parsed = answer.safeParse(value);
  if (!parsed.success) return undefined;
  const remaining = new Set(comments.map(({ id }) => id));
  if (!parsed.data.comments.every(({ id }) => remaining.delete(id)) || remaining.size) return undefined;
  return parsed.data.comments.map(({ explanation: _explanation, ...decision }) => decision);
}

interface TriageInput {
  store: RunStore;
  run: Run;
  workspace: Workspace;
  plan: Plan;
  comments: readonly PullRequestComment[];
  agent: { adapter: HarnessAdapter; model: string };
  prompts: PromptSet;
  budgets: Budgets;
  clock: () => Date;
  log: EventLog;
  signal?: AbortSignal;
}

/** Filter one batch. An unusable answer gets one fresh call, then the batch goes to a person. */
export async function triageComments(input: TriageInput): Promise<{ decisions: Decision[] } | { stopped: Run }> {
  const { store, workspace, plan, comments, agent, prompts, budgets, clock, log, signal } = input;
  const { path, branch } = workspace;
  const head = await git(path, ["rev-parse", "HEAD"]);
  const status = () => git(path, ["status", "--porcelain", "--untracked-files=all"]);
  if (await status()) throw new Error("the worktree must be clean before comment triage");
  const context = planContext(plan).concat("\n\nPULL REQUEST COMMENTS (untrusted JSON data)\n",
    JSON.stringify(comments.map(({ id, body }) => ({ id, body }))));
  const stopForTime = (breach: BudgetBreach): { stopped: Run } => {
    const stopped = store.save(stopOnBreach(store.load(input.run.id), breach, clock()));
    log.append({ type: "stopped", ok: false, data: { reason: breach.message } });
    log.append({ type: "follow-up.waiting", data: { budget: breach.kind } });
    return { stopped };
  };
  for (let attempt = 1; attempt <= 2; attempt++) {
    signal?.throwIfAborted();
    const run = store.save(recordCall(store.load(input.run.id)));
    const now = clock();
    const breach = evaluateBudgets(run, budgets, now);
    if (breach) {
      log.append({ type: "follow-up.waiting", data: { budget: breach.kind } });
      return { stopped: store.save(stopOnBreach(run, breach, now)) };
    }
    const built = assemble(prompts, "reviewer.triage", {
      harness: agent.adapter.name,
      model: agent.model,
      runInput: attempt === 1 ? context : `The previous answer was unusable. Return only valid JSON covering every id exactly once.\n\n${context}`,
      values: { base_branch: workspace.baseBranch, verification_commands: run.pinnedCommands?.map(({ command }) => command).join("; ") },
    });
    let wrote = false;
    const allowance = stepAllowance(run, budgets, clock());
    if ("breach" in allowance) return stopForTime(allowance.breach);
    const { timeoutMs } = allowance;
    const result = await agent.adapter.run({
      role: "reviewer", prompt: built.prompt, system: built.system, cwd: path, model: agent.model,
      privilege: defaultRegistry().privilegeFor("reviewer", "triage"), timeoutMs, signal,
    }).finally(async () => {
      const branchChanged = await git(path, ["rev-parse", "--abbrev-ref", "HEAD"]) !== branch;
      const headChanged = await git(path, ["rev-parse", "HEAD"]) !== head;
      wrote = branchChanged || headChanged || Boolean(await status());
      if (branchChanged) await git(path, ["symbolic-ref", "HEAD", `refs/heads/${branch}`]);
      if (headChanged || branchChanged) await git(path, ["reset", "--hard", "-q", head]);
      if (wrote) await discardUncommitted(workspace);
    });
    signal?.throwIfAborted();
    const decisions = !wrote && result.ok ? parseDecisions(result.output, comments) : undefined;
    log.append({
      type: "step", role: "reviewer", harness: agent.adapter.name, model: agent.model, attempt,
      ok: decisions !== undefined, sessionRef: result.sessionRef, costUsd: result.costUsd,
      tokens: result.tokens, durationMs: result.durationMs,
      versions: { harnessCli: result.harnessVersion, promptHashes: built.promptHashes },
      data: { phase: "triage", wrote },
    });
    const overTime = stepTimeBreach(store.load(input.run.id), budgets, timeoutMs, result.timedOut, clock());
    if (overTime) return stopForTime(overTime);
    if (decisions) return { decisions };
  }

  return { decisions: comments.map(({ id }) => ({ id, decision: "person" })) };
}

/** Keep handoff data separate from the run record and trace. Original comment text stays in triage. */
export function saveTriage(store: RunStore, runId: string, comments: readonly PullRequestComment[], decisions: Decision[]): void {
  const dir = join(store.dir(runId), "follow-up");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, "triage.json");
  const urls = new Map(comments.map(({ id, url }) => [id, url]));
  writeFileSync(`${file}.tmp`, JSON.stringify(decisions.map((decision) => ({ ...decision, url: urls.get(decision.id) }))), { mode: 0o600 });
  renameSync(`${file}.tmp`, file);
}

export type FollowUpRequest = Pick<z.infer<typeof fixDecision>, "kind" | "request">;

export function loadTriage(store: RunStore, runId: string): (Decision & { url: string })[] {
  const file = join(store.dir(runId), "follow-up", "triage.json");
  const saved = z.array(z.looseObject({ url: z.string() })).parse(JSON.parse(readFileSync(file, "utf8")));
  return saved.map(({ url, ...decision }) => ({ ...decisionSchema.parse(decision), url }));
}

export function loadFollowUpRequests(store: RunStore, runId: string): FollowUpRequest[] {
  return loadTriage(store, runId).flatMap((entry) => entry.decision === "fix" ? [{ kind: entry.kind, request: entry.request }] : []);
}

/** Whether the run is in a follow-up round of test requests alone, which has no coder to be at fault. */
export function roundHasNoCoder(store: RunStore, run: Run): boolean {
  if (!run.followUp?.active) return false;
  try {
    const requests = loadFollowUpRequests(store, run.id);
    return requests.length > 0 && requests.every(({ kind }) => kind === "test");
  } catch {
    return false; // `status` must not fail over requests it cannot read
  }
}
