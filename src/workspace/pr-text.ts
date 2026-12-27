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

import type { RoleAgent } from "../pipeline/task.js";
import { assemble } from "../prompts/assemble.js";
import { builtInPromptSet, type PromptSet } from "../prompts/load.js";
import { stepTimeBreach, evaluateBudgets, recordCall, stepAllowance, stopOnBreach, type BudgetBreach } from "../run/budgets.js";
import type { RunStore } from "../run/store.js";
import { changedBetween, snapshot } from "../roles/privilege.js";
import type { Budgets } from "../schemas/config.js";
import type { Plan } from "../schemas/plan.js";
import type { Workspace } from "../schemas/run.js";
import type { EventLog } from "../trace/log.js";
import { git, revertPaths } from "./git.js";

/** What the publisher proposes for a pull request. The factory validates it before it is used. */
export interface PullRequestText {
  title: string;
  description: string;
}

export const MAX_TITLE_LENGTH = 100;
export const MAX_DESCRIPTION_LENGTH = 4000;

/**
 * Whether a drafted pull request text may be used. Pure: it reads nothing and runs nothing, so the draft step and the tests
 * give it strings. It checks shape and markers only; what the title means is for the person who approves shipping.
 */
export function validatePullRequestText(draft: PullRequestText, options: { titlePattern?: string } = {}): { ok: boolean; problems: string[] } {
  const problems: string[] = [];
  const { title, description } = draft;
  if (title.length === 0) problems.push("the title is empty");
  else {
    if (title.trim() !== title) problems.push("the title has leading or trailing spaces");
    if (/[\r\n]/.test(title)) problems.push("the title must be a single line");
    if (title.length > MAX_TITLE_LENGTH) problems.push(`the title is ${title.length} characters; keep it to ${MAX_TITLE_LENGTH} or fewer`);
    if (title.split(":")[0]!.includes("!")) problems.push('the title marks a breaking change ("!"); only a person declares one');
    if (options.titlePattern && !new RegExp(options.titlePattern).test(title)) problems.push(`the title must match the project's pattern ${options.titlePattern}`);
  }
  if (/BREAKING[ -]CHANGE/.test(title) || /BREAKING[ -]CHANGE/.test(description)) problems.push("the text declares a breaking change (BREAKING CHANGE); only a person declares one");
  if (description.length > MAX_DESCRIPTION_LENGTH) problems.push(`the description is ${description.length} characters; keep it to ${MAX_DESCRIPTION_LENGTH} or fewer`);
  return { ok: problems.length === 0, problems };
}

/** Read the publisher's JSON reply. Returns a problem string when the reply is unusable. */
export function parseDraft(reply: string): PullRequestText | string {
  const start = reply.indexOf("{");
  const end = reply.lastIndexOf("}");
  if (start === -1 || end <= start) return "the reply contained no JSON object";
  let obj: unknown;
  try {
    obj = JSON.parse(reply.slice(start, end + 1));
  } catch {
    return "the reply's JSON could not be parsed";
  }
  const o = obj as { title?: unknown; description?: unknown };
  if (typeof o.title !== "string") return 'the JSON must have a string "title"';
  if (typeof o.description !== "string") return 'the JSON must have a string "description"';
  return { title: o.title, description: o.description };
}

/** The text used when nothing was drafted. `chore` never releases by accident; a person renames it when they want a release. */
export function fallbackTitle(plan: Plan): string {
  return `chore: ${plan.name}`;
}

export interface DraftOutcome {
  text: PullRequestText;
  /** False when the factory's fallback title is used. */
  drafted: boolean;
  /** How many times the publisher was asked. */
  drafts: number;
  /** Shown in the description and the run output when nothing was drafted. */
  note?: string;
}

export interface DraftInput {
  store: RunStore;
  runId: string;
  workspace: Workspace;
  plan: Plan;
  publisher: RoleAgent;
  budgets: Budgets;
  log: EventLog;
  titlePattern?: string;
  prompts?: PromptSet;
  clock?: () => Date;
}

function publisherPrompt(plan: Plan, files: readonly string[], feedback?: string): string {
  const tasks = plan.tasks.map((t) => `- ${t.id}: ${t.description}`).join("\n");
  const shown = files.slice(0, 80);
  const more = files.length > shown.length ? `\n(and ${files.length - shown.length} more)` : "";
  return [
    "PHASE: PUBLISH",
    `PLAN: ${plan.name}`, plan.purpose, "",
    `TASKS\n${tasks}`, "",
    `FILES CHANGED\n${shown.map((f) => `- ${f}`).join("\n")}${more}`,
    ...(feedback ? ["", `YOUR PREVIOUS DRAFT WAS REJECTED:\n${feedback}\nDraft it again.`] : []),
  ].join("\n");
}

/**
 * Ask the publisher for the pull request text: at most two drafts, the second with the problems named. Any failure, a spent call
 * budget or a second invalid draft gives the fallback title instead, so a broken publisher never stops shipping.
 * The publisher is read-only: if it changes a file the change is undone and the draft counts as invalid.
 */
export async function draftPullRequestText(input: DraftInput): Promise<DraftOutcome> {
  const { store, runId, workspace: ws, plan, publisher, budgets, log } = input;
  const clock = input.clock ?? (() => new Date());
  const prompts = input.prompts ?? builtInPromptSet();
  let drafts = 0;
  let feedback: string | undefined;
  let reason = "no draft was usable";

  const finish = (outcome: DraftOutcome): DraftOutcome => {
    log.append({ type: "gate", gate: "pr-text", ok: outcome.drafted, data: { drafts: outcome.drafts, fallback: !outcome.drafted, titleLength: outcome.text.title.length } });
    return outcome;
  };
  const fallback = (why: string): DraftOutcome => finish({
    text: { title: fallbackTitle(plan), description: "" }, drafted: false, drafts, note: `The pull request text was not drafted: ${why}.`,
  });
  // Unlike a spent call budget, running out of time stops the run.
  const stopForTime = (breach: BudgetBreach): DraftOutcome => {
    store.save(stopOnBreach(store.load(runId), breach, clock()));
    log.append({ type: "stopped", ok: false, data: { reason: breach.message } });
    return fallback(breach.message);
  };

  try {
    const files = (await git(ws.path, ["diff", "--name-only", `${ws.baseCommit}..HEAD`])).split("\n").filter(Boolean);
    for (let attempt = 1; attempt <= 2; attempt++) {
      const run = recordCall(store.load(runId));
      // Spent time is checked on its own: a spent call budget must not hide it, as only spent time stops the run.
      // Both checks read the same instant, so time cannot run out between them and pass for a spent call budget.
      const now = clock();
      const outOfTime = stepTimeBreach(run, budgets, budgets.maxStepMs, false, now);
      if (outOfTime) return stopForTime(outOfTime);
      if (evaluateBudgets(run, budgets, now)) return fallback("the call budget is spent");
      const built = assemble(prompts, "publisher", { harness: publisher.adapter.name, model: publisher.model, runInput: publisherPrompt(plan, files, feedback), values: { base_branch: ws.baseBranch } });
      const before = await snapshot(ws.path);
      // Read after the snapshot, so time spent on it counts.
      const allowance = stepAllowance(run, budgets, clock());
      if ("breach" in allowance) return stopForTime(allowance.breach);
      const { timeoutMs } = allowance;
      store.save(run);
      drafts++;
      const res = await publisher.adapter.run({ role: "publisher", prompt: built.prompt, system: built.system, cwd: ws.path, model: publisher.model, privilege: "read-only", timeoutMs });
      log.append({
        type: "step", attempt, role: "publisher", harness: publisher.adapter.name, model: publisher.model, ok: res.ok,
        sessionRef: res.sessionRef, costUsd: res.costUsd, tokens: res.tokens, durationMs: res.durationMs,
        versions: { harnessCli: res.harnessVersion, promptHashes: built.promptHashes },
        data: { phase: "publish" },
      });
      const changed = changedBetween(before, await snapshot(ws.path));
      if (changed.length > 0) await revertPaths(ws, changed);
      const overTime = stepTimeBreach(store.load(runId), budgets, timeoutMs, res.timedOut, clock());
      if (overTime) return stopForTime(overTime);
      if (!res.ok) return fallback(`the step failed: ${res.error ?? "no reason given"}`);
      if (changed.length > 0) {
        reason = "the publisher changed files";
        feedback = `You changed files (${changed.join(", ")}); they were restored. You are read-only: reply with the JSON only.`;
        continue;
      }
      const parsed = parseDraft(res.output);
      if (typeof parsed === "string") {
        reason = parsed;
        feedback = parsed;
        continue;
      }
      const checked = validatePullRequestText(parsed, { titlePattern: input.titlePattern });
      if (checked.ok) return finish({ text: parsed, drafted: true, drafts });
      reason = checked.problems.join("; ");
      feedback = checked.problems.map((p) => `- ${p}`).join("\n");
    }
    return fallback(reason);
  } catch (e) {
    // The time may have run out while the step failed to run; that still stops the run.
    const current = store.load(runId);
    const overTime = current.state === "shipping" ? stepTimeBreach(current, budgets, budgets.maxStepMs, false, clock()) : null;
    if (overTime) return stopForTime(overTime);
    return fallback(`the step could not run: ${(e as Error).message}`);
  }
}
