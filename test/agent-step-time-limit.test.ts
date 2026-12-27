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

// Every agent step after plan approval runs with the configured step limit (budgets.maxStepMs) as its timeout,
// except the planner. The fake adapters record the timeoutMs of each request they receive.

import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { main } from "../src/cli.js";
import type { HarnessAdapter, StepRequest, StepResult } from "../src/harness/types.js";
import { coreLayer, type PromptKey } from "../src/prompts/core.js";
import { startFollowUp } from "../src/run/follow-up.js";
import { RunStore } from "../src/run/store.js";
import { BudgetsSchema } from "../src/schemas/config.js";
import { EventLog } from "../src/trace/log.js";
import { runFiles } from "../src/trace/paths.js";
import { draftPullRequestText } from "../src/workspace/pr-text.js";
import { factoryDir } from "../src/workspace/git.js";
import type { PullRequestClient, PullRequestComment } from "../src/workspace/ship.js";
import { CONFIG, world } from "./support/e2e.js";
import { put } from "./support/git.js";
import { agents, APPROVE, GOOD_IMPL, GOOD_TEST, setup, write } from "./support/pipeline.js";

const LIMIT = 1200000;
const limited = { ...CONFIG, budgets: { ...CONFIG.budgets, maxStepMs: LIMIT } };
const TRIAGE_ANSWER = JSON.stringify({ comments: [{ id: "IC_alpha", decision: "none", explanation: "praise" }] });

/** One agent step as the fake adapter saw it. */
interface Step {
  step: string;
  timeoutMs?: number;
  system?: string;
  prompt: string;
}

const isTriage = (req: StepRequest): boolean => req.system?.includes(coreLayer("reviewer.triage" as PromptKey)) === true;

/** Which kind of step a request is: planner, publisher, triage, tester (VERIFY), coder (codex) or reviewer. */
function classify(req: StepRequest, adapter: HarnessAdapter): string {
  if (req.role === "planner") return "planner";
  if (req.role === "publisher") return "publisher";
  if (isTriage(req)) return "triage";
  if (req.prompt.startsWith("PHASE: VERIFY")) return "tester";
  return adapter.name === "codex" ? "coder" : "reviewer";
}

/** Records every step the adapter runs, with the timeout it was given. A triage step is answered with `triageAnswer` when given. */
function track(adapter: HarnessAdapter, seen: Step[], triageAnswer?: string): HarnessAdapter {
  return {
    ...adapter,
    run: async (req: StepRequest): Promise<StepResult> => {
      seen.push({ step: classify(req, adapter), timeoutMs: req.timeoutMs, system: req.system, prompt: req.prompt });
      if (triageAnswer !== undefined && isTriage(req)) {
        return { ok: true, output: triageAnswer, exitCode: 0, timedOut: false, sessionRef: { harness: adapter.name, sessionId: "triage" }, costUsd: 0.01, durationMs: 1, harnessVersion: "stub" };
      }
      return adapter.run(req);
    },
  };
}

describe("agent steps follow the step time limit", () => {
  // scenario: agent-steps-follow-the-step-time-limit/build-steps
  it("gives the tester, coder and reviewer of a built task the configured limit as their timeout // scenario: agent-steps-follow-the-step-time-limit/build-steps", async () => {
    const t = await setup({ maxStepMs: LIMIT });
    const a = agents({ verify: (_n, ws) => write(ws, "test/slugify.test.js", GOOD_TEST), code: (_n, ws) => write(ws, "slug.js", GOOD_IMPL), review: () => APPROVE });
    const seen: Step[] = [];
    const out = await t.go({
      ...a,
      coder: { ...a.coder, adapter: track(a.coder.adapter, seen) },
      reviewer: { ...a.reviewer, adapter: track(a.reviewer.adapter, seen) },
    });
    expect(out).toMatchObject({ status: "done" });
    expect([...new Set(seen.map((s) => s.step))].sort()).toEqual(["coder", "reviewer", "tester"]);
    for (const s of seen) expect(s.timeoutMs, s.step).toBe(LIMIT);
  });

  // scenario: agent-steps-follow-the-step-time-limit/triage-step
  it("gives the pull request comment triage step the configured limit as its timeout // scenario: agent-steps-follow-the-step-time-limit/triage-step", async () => {
    const w = await world({ config: limited });
    expect(await main(["run", "add a slugify helper"], w.env())).toBe(0);
    const store = new RunStore(join(await factoryDir(w.repo), "runs"));
    const id = store.list().at(-1)!;
    const log = new EventLog(runFiles(store, id).events, id, { factory: "0.0.0" });

    const seen: Step[] = [];
    const base = w.env();
    const adapters = { ...base.adapters!, claude: track(base.adapters!.claude, seen, TRIAGE_ANSWER) };
    const comments: PullRequestComment[] = [
      { id: "IC_alpha", body: "Please also handle tabs.", url: "https://example.test/pr/1#comment-IC_alpha", createdAt: "2026-01-01T00:00:00Z", author: { login: "someone", bot: false } },
    ];
    const prClient: PullRequestClient = {
      ...base.prClient!,
      facts: async () => ({ state: "open", mergeable: "mergeable", threads: [], reviews: [], comments }),
      reply: async () => undefined,
    };

    startFollowUp(store, id, { maxRounds: 3, log });
    await main(["resume", id], w.env({ adapters, prClient }));

    const triage = seen.filter((s) => s.step === "triage");
    expect(triage.length).toBeGreaterThan(0);
    for (const s of triage) expect(s.timeoutMs).toBe(LIMIT);
  });

  // scenario: agent-steps-follow-the-step-time-limit/publisher-step
  it("gives the pull request text publisher step the configured limit as its timeout // scenario: agent-steps-follow-the-step-time-limit/publisher-step", async () => {
    const t = await setup({ maxStepMs: LIMIT });
    const seen: Step[] = [];
    const reply = JSON.stringify({ title: "feat(slug): add slugify", description: "Adds a slugify helper." });
    const adapter = track(
      {
        name: "claude",
        version: async () => "stub",
        run: async (): Promise<StepResult> => ({ ok: true, output: reply, exitCode: 0, timedOut: false, sessionRef: { harness: "claude", sessionId: "publish1" }, costUsd: 0.01, durationMs: 1, harnessVersion: "stub" }),
      },
      seen,
    );
    await draftPullRequestText({
      store: t.store, runId: t.runId, workspace: t.ws, plan: t.plan, publisher: { adapter, model: "sonnet" }, log: t.log,
      budgets: BudgetsSchema.parse({ maxStepMs: LIMIT }),
    });
    expect(seen.map((s) => s.step)).toEqual(["publisher"]);
    expect(seen[0]!.timeoutMs).toBe(LIMIT);
  });

  // scenario: agent-steps-follow-the-step-time-limit/planning-step
  it("does not give the planner step the configured limit, while the build steps of the same run do // scenario: agent-steps-follow-the-step-time-limit/planning-step", async () => {
    const w = await world({ config: limited });
    const seen: Step[] = [];
    const base = w.env();
    const adapters = { claude: track(base.adapters!.claude, seen), codex: track(base.adapters!.codex, seen) };
    expect(await main(["run", "add a slugify helper"], w.env({ adapters }))).toBe(0);

    const planner = seen.filter((s) => s.step === "planner");
    expect(planner.length).toBeGreaterThan(0);
    for (const s of planner) expect(s.timeoutMs).not.toBe(LIMIT);

    // The build steps of the same run do get the limit, so the setting was in force when the plan was made.
    expect(seen.map((s) => s.step)).toEqual(expect.arrayContaining(["tester", "coder", "reviewer"]));
    for (const s of seen.filter((x) => x.step !== "planner")) expect(s.timeoutMs, s.step).toBe(LIMIT);
  });

  // scenario: agent-steps-follow-the-step-time-limit/prompt-file-asks-for-more-time
  it("keeps the configured limit for the coder step when a project coder prompt file asks for 60 minutes // scenario: agent-steps-follow-the-step-time-limit/prompt-file-asks-for-more-time", async () => {
    const w = await world({ config: limited });
    put(w.repo, ".software-factory/prompts/coder.md", "This step may take 60 minutes.\n");
    const seen: Step[] = [];
    const base = w.env();
    const adapters = { claude: track(base.adapters!.claude, seen), codex: track(base.adapters!.codex, seen) };
    expect(await main(["run", "add a slugify helper"], w.env({ adapters }))).toBe(0);

    const coders = seen.filter((s) => s.step === "coder");
    expect(coders.length).toBeGreaterThan(0);
    expect(coders.some((s) => `${s.system ?? ""}${s.prompt}`.includes("This step may take 60 minutes"))).toBe(true);
    for (const s of coders) expect(s.timeoutMs).toBe(LIMIT);
  });
});
