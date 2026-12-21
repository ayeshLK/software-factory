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

import type { HarnessAdapter } from "../harness/types.js";
import { changedBetween, findViolations, snapshot } from "../roles/privilege.js";
import { defaultRegistry } from "../roles/registry.js";
import type { Config } from "../schemas/config.js";
import type { SessionRef } from "../schemas/events.js";
import type { Plan } from "../schemas/plan.js";
import type { EventLog } from "../trace/log.js";
import { runChat, type ChatIO } from "./chat.js";
import { listChanges, PLAN_DIR, type Planner, type PlanningMode } from "./planner.js";
import { assemble } from "../prompts/assemble.js";
import { plannerPrompt } from "./prompts.js";

export interface PlanningInput {
  idea: string;
  /** The run's worktree. */
  workspace: string;
  planner: Planner;
  adapter: HarnessAdapter;
  model: string;
  mode: PlanningMode;
  ui?: Config["planning"]["ui"];
  chatIO?: ChatIO;
  /** Attempts before escalating to a human. */
  maxAttempts?: number;
  /** Spend cap for each headless planner call. */
  maxBudgetUsd?: number;
  /** Why an earlier plan was rejected, when this is a re-plan. */
  feedback?: string;
  log?: EventLog;
}

export type PlanningResult =
  | { ok: true; change: string; plan: Plan; attempts: number }
  | { ok: false; reason: "step-failed" | "privilege" | "invalid"; problems: string[]; attempts: number };

function parseChangeName(reply: string): string | undefined {
  const m = /\{[^{}]*"change"\s*:\s*"([^"]+)"[^{}]*\}/.exec(reply);
  return m?.[1];
}

/**
 * Run the planner role and gate its output: it may only write the plan directory, the plan must validate
 * against the planner's rules and the Plan contract, and it must state a purpose. Failures go back to the planner
 * as feedback until the attempt limit, then the caller escalates to a human with the evidence.
 */
export async function runPlanning(input: PlanningInput): Promise<PlanningResult> {
  const { workspace, planner, adapter, log } = input;
  const useChat = input.mode === "interactive" && input.ui === "chat";
  const chatIO = useChat ? input.chatIO : undefined;
  if (useChat && !chatIO) {
    return { ok: false, reason: "step-failed", problems: ["Planning chat requires terminal input and output"], attempts: 1 };
  }
  const max = input.maxAttempts ?? 2;
  const planningRole = defaultRegistry().get("planner");
  const initialChanges = chatIO ? new Set(listChanges(workspace)) : undefined;
  let sessionRef: SessionRef | null = null;
  let feedback: string | undefined = input.feedback;
  let change: string | undefined;
  let lastProblems: string[] = [];

  for (let attempt = 1; attempt <= max; attempt++) {
    const beforeChanges = initialChanges ?? new Set(listChanges(workspace));
    const before = await snapshot(workspace);
    const runInput = chatIO && attempt > 1 ? `The plan checks failed:\n${feedback}` : plannerPrompt(input.idea, feedback);
    const prompt = assemble(planner.prompts, planner.promptKey, { harness: adapter.name, model: input.model, mode: input.mode, ui: input.ui, runInput });
    log?.append({ type: "plan.attempt", attempt, role: "planner", harness: adapter.name, model: input.model, versions: { promptHashes: prompt.promptHashes }, data: { planner: planner.name, mode: input.mode, customizations: prompt.customizations.join(" | ") } });

    const request = {
      role: "planner" as const,
      system: prompt.system,
      prompt: prompt.prompt,
      cwd: workspace,
      model: input.model,
      privilege: "plan-write" as const,
      maxBudgetUsd: input.maxBudgetUsd,
    };
    let named: string | undefined;
    if (chatIO) {
      const resumeSessionId: string | undefined = sessionRef?.sessionId;
      if (attempt > 1 && !resumeSessionId) {
        const error = `${adapter.name} did not report a session id`;
        chatIO.write(`${error}\n`);
        return { ok: false, reason: "step-failed", problems: [error], attempts: attempt };
      }
      const chat = await runChat({
        adapter, request: { ...request, resumeSessionId }, io: chatIO,
        onTurn: (turn, step) => {
          const ok = step?.ok === true && !step.timedOut && !chatIO.interrupt.aborted;
          log?.append({
            type: "plan.turn", role: "planner", attempt, ok, data: { turn },
            tokens: step?.tokens, costUsd: step?.costUsd, durationMs: step?.durationMs,
            versions: { harnessCli: step?.harnessVersion },
          });
          if (ok && step) named = parseChangeName(step.output) ?? named;
        },
      });
      sessionRef = chat.sessionRef ?? sessionRef;
      log?.append({ type: "plan.step", attempt, role: "planner", ok: chat.ok, sessionRef, data: { ui: "chat", turns: chat.turns } });
      if (!chat.ok) return { ok: false, reason: "step-failed", problems: [chat.error], attempts: attempt };
    } else {
      if (input.mode === "interactive" && !adapter.runInteractive) {
        return { ok: false, reason: "step-failed", problems: [`${adapter.name} cannot run interactively`], attempts: attempt };
      }
      const step = input.mode === "interactive" ? await adapter.runInteractive!(request) : await adapter.run(request);
      log?.append({ type: "plan.step", attempt, role: "planner", ok: step.ok, sessionRef: step.sessionRef, costUsd: step.costUsd, durationMs: step.durationMs, versions: { harnessCli: step.harnessVersion } });
      if (!step.ok) return { ok: false, reason: "step-failed", problems: [step.error ?? "planner step failed"], attempts: attempt };
      named = parseChangeName(step.output);
    }

    // GATE: the planner plans; it does not touch anything outside the plan directory.
    const changed = changedBetween(before, await snapshot(workspace));
    const violations = findViolations(planningRole, changed, { planDir: PLAN_DIR });
    log?.append({ type: "gate", gate: "planner-plan-dir-only", ok: violations.length === 0, data: { violations: violations.length } });
    if (violations.length > 0) {
      return { ok: false, reason: "privilege", problems: violations.map((v) => `${v.path}: ${v.rule}`), attempts: attempt };
    }

    const fresh = listChanges(workspace).filter((c) => !beforeChanges.has(c));
    change = change ?? (named && listChanges(workspace).includes(named) ? named : fresh.length === 1 ? fresh[0] : undefined);
    if (!change) {
      lastProblems = ["no new change was created; create exactly one change"];
      feedback = lastProblems.join("\n");
      log?.append({ type: "gate", gate: "plan-exists", ok: false });
      continue;
    }

    const v = await planner.validate(workspace, change);
    const validEvent = log?.append({ type: "gate", gate: "plan-valid", ok: v.structural.length === 0, data: { change, problems: v.structural.length } });
    log?.append({ type: "gate", gate: "plan-purpose", ok: v.purpose.length === 0, parent: validEvent?.seq });
    lastProblems = [...v.structural, ...v.purpose];
    if (lastProblems.length === 0) {
      return { ok: true, change, plan: planner.load(workspace, change), attempts: attempt };
    }
    feedback = lastProblems.join("\n");
  }
  log?.append({ type: "plan.exhausted", ok: false, data: { attempts: max } });
  return { ok: false, reason: "invalid", problems: lastProblems, attempts: max };
}
