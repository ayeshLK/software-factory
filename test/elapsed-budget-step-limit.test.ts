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

// The run-wide elapsed-time budget bounds the agent steps of a build, of comment triage and of the pull request text.
// A step is never given more time than the run has left, and when that time runs out first the run stops with the
// elapsed-time stop reason and a `stopped` event in the trace. When the run has time to spare, the ordinary step
// timeout (budgets.maxStepMs) applies and the run is not stopped for time.

import { readFileSync } from "node:fs";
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
import { factoryDir } from "../src/workspace/git.js";
import { draftPullRequestText } from "../src/workspace/pr-text.js";
import type { PullRequestClient, PullRequestComment } from "../src/workspace/ship.js";
import { CONFIG, world } from "./support/e2e.js";
import { put } from "./support/git.js";
import { agents, setup } from "./support/pipeline.js";

const LIMIT = 1200000; // the ordinary step limit, 20 minutes: far longer than any test here
const HANG_CAP_MS = 10_000; // a stalled step gives up by itself after this, so a failing test ends

/** One agent step as a stalled harness saw it. */
interface Seen {
  step: string;
  timeoutMs?: number;
}

const isTriage = (req: StepRequest): boolean => req.system?.includes(coreLayer("reviewer.triage" as PromptKey)) === true;

/** Which kind of step a request is, as the tests name them. */
function classify(req: StepRequest, name: "claude" | "codex"): string {
  if (req.role === "publisher") return "publisher";
  if (isTriage(req)) return "triage";
  if (req.prompt.startsWith("PHASE: VERIFY")) return "tester";
  return name === "codex" ? "coder" : "reviewer";
}

/** Takes a step and never answers it, until the step's time limit or an abort ends it. The timeout is recorded. */
async function stallStep(name: "claude" | "codex", seen: Seen[], req: StepRequest): Promise<StepResult> {
  seen.push({ step: classify(req, name), timeoutMs: req.timeoutMs });
  await new Promise<void>((resolve) => {
    const cap = setTimeout(resolve, Math.min(req.timeoutMs ?? HANG_CAP_MS, HANG_CAP_MS));
    req.signal?.addEventListener("abort", () => { clearTimeout(cap); resolve(); }, { once: true });
  });
  return { ok: false, output: "", exitCode: 1, timedOut: true, error: "timed out", sessionRef: { harness: name, sessionId: "stalled" }, costUsd: null, durationMs: 1, harnessVersion: "stub" };
}

function stalled(name: "claude" | "codex", seen: Seen[]): HarnessAdapter {
  return { name, version: async () => "stub", run: (req: StepRequest) => stallStep(name, seen, req) };
}

/** The trace's events, read from the file the run writes. */
function eventsOf(store: RunStore, id: string): { type: string; ok?: boolean; data?: Record<string, unknown> }[] {
  return readFileSync(runFiles(store, id).events, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as { type: string; ok?: boolean; data?: Record<string, unknown> });
}

/** Whether the trace has a stop event that names the elapsed-time budget. */
const stoppedForTime = (events: ReturnType<typeof eventsOf>): boolean =>
  events.some((e) => e.type === "stopped" && e.ok === false && String(e.data?.reason ?? "").includes("time budget"));

describe("the elapsed-time budget bounds a build step", () => {
  it("gives a build step no more time than the run has left, and stops the run for time when that runs out first", async () => {
    // 4 seconds of allowance and 2 seconds already worked: at most two seconds are left for the first step.
    const t = await setup({ maxStepMs: LIMIT, maxElapsedMs: 4000, maxRetriesPerTask: 5 });
    t.store.save({ ...t.run(), createdAt: new Date(Date.now() - 2000).toISOString() });
    const seen: Seen[] = [];
    const a = agents({});
    const started = Date.now();
    const out = await t.go({ ...a, coder: { ...a.coder, adapter: stalled("codex", seen) }, reviewer: { ...a.reviewer, adapter: stalled("claude", seen) } });

    expect(Date.now() - started).toBeLessThan(10_000); // not held for the 20 minute step limit
    expect(seen.length).toBeGreaterThan(0);
    for (const s of seen) {
      expect(s.timeoutMs, s.step).toBeGreaterThan(0);
      expect(s.timeoutMs, s.step).toBeLessThanOrEqual(2500);
    }
    expect(out).toMatchObject({ status: "stopped" });
    expect(t.run()).toMatchObject({ state: "failed", reason: expect.stringContaining("time budget exhausted") });
    expect(stoppedForTime(eventsOf(t.store, t.runId))).toBe(true);
  }, 30_000);

  it("keeps the ordinary step timeout when the run has time to spare, and does not stop the run for time", async () => {
    const t = await setup({ maxStepMs: 1000, maxRetriesPerTask: 0 });
    const seen: Seen[] = [];
    const a = agents({});
    await t.go({ ...a, coder: { ...a.coder, adapter: stalled("codex", seen) }, reviewer: { ...a.reviewer, adapter: stalled("claude", seen) } });

    expect(seen.length).toBeGreaterThan(0);
    for (const s of seen) expect(s.timeoutMs, s.step).toBe(1000);
    expect(t.run().reason ?? "").not.toContain("time budget");
    expect(stoppedForTime(eventsOf(t.store, t.runId))).toBe(false);
  }, 30_000);
});

describe("the elapsed-time budget bounds the pull request text step", () => {
  it("gives the publisher no more time than the run has left, and stops the run for time when that runs out first", async () => {
    const t = await setup({ maxElapsedMs: 4000 });
    t.store.save({ ...t.run(), createdAt: new Date(Date.now() - 2000).toISOString() });
    const seen: Seen[] = [];
    const started = Date.now();
    const outcome = await draftPullRequestText({
      store: t.store, runId: t.runId, workspace: t.ws, plan: t.plan, log: t.log,
      publisher: { adapter: stalled("claude", seen), model: "sonnet" },
      budgets: BudgetsSchema.parse({ maxStepMs: LIMIT, maxElapsedMs: 4000 }),
    });

    expect(Date.now() - started).toBeLessThan(10_000);
    expect(seen.map((s) => s.step)).toEqual(["publisher"]);
    expect(seen[0]!.timeoutMs).toBeGreaterThan(0);
    expect(seen[0]!.timeoutMs).toBeLessThanOrEqual(2500);
    expect(outcome).toMatchObject({ drafted: false });
    expect(t.run()).toMatchObject({ state: "failed", reason: expect.stringContaining("time budget exhausted") });
    expect(stoppedForTime(eventsOf(t.store, t.runId))).toBe(true);
  }, 30_000);

  it("keeps the ordinary step timeout when the run has time to spare, and does not stop the run for time", async () => {
    const t = await setup();
    const seen: Seen[] = [];
    await draftPullRequestText({
      store: t.store, runId: t.runId, workspace: t.ws, plan: t.plan, log: t.log,
      publisher: { adapter: stalled("claude", seen), model: "sonnet" },
      budgets: BudgetsSchema.parse({ maxStepMs: 1000 }),
    });

    expect(seen.map((s) => s.step)).toEqual(["publisher"]);
    expect(seen[0]!.timeoutMs).toBe(1000);
    expect(t.run().reason ?? "").not.toContain("time budget");
    expect(stoppedForTime(eventsOf(t.store, t.runId))).toBe(false);
  }, 30_000);
});

describe("the elapsed-time budget bounds the comment triage step", () => {
  const comments: PullRequestComment[] = [
    { id: "IC_alpha", body: "Please also handle tabs.", url: "https://example.test/pr/1#comment-IC_alpha", createdAt: "2026-01-01T00:00:00Z", author: { login: "someone", bot: false } },
  ];

  /** A finished run with a follow-up round that has one comment to triage, under the given budgets. The triage step never answers. */
  async function roundWithComment(budgets: { maxStepMs: number; maxElapsedMs?: number }) {
    const w = await world();
    expect(await main(["run", "add a slugify helper"], w.env())).toBe(0);
    const store = new RunStore(join(await factoryDir(w.repo), "runs"));
    const id = store.list().at(-1)!;
    put(w.repo, ".software-factory/config.json", JSON.stringify({ ...CONFIG, budgets: { ...CONFIG.budgets, ...budgets } }, null, 2));
    const log = new EventLog(runFiles(store, id).events, id, { factory: "0.0.0" });
    startFollowUp(store, id, { maxRounds: 3, log });
    // 2 seconds of this round's time are already worked.
    const round = store.load(id);
    store.save({ ...round, createdAt: new Date(new Date(round.createdAt).getTime() - 2000).toISOString() });

    const seen: Seen[] = [];
    const base = w.env();
    const baseClaude = base.adapters!.claude;
    const claude: HarnessAdapter = {
      ...baseClaude,
      run: (req: StepRequest) => (isTriage(req) ? stallStep("claude", seen, req) : baseClaude.run(req)),
    };
    const prClient: PullRequestClient = {
      ...base.prClient!,
      facts: async () => ({ state: "open", mergeable: "mergeable", threads: [], reviews: [], comments }),
      reply: async () => undefined,
    };
    const started = Date.now();
    await main(["resume", id], w.env({ adapters: { ...base.adapters!, claude }, prClient }));
    return { store, id, seen, elapsed: Date.now() - started };
  }

  it("gives the triage step no more time than the run has left, and stops the run for time when that runs out first", async () => {
    const r = await roundWithComment({ maxStepMs: LIMIT, maxElapsedMs: 4000 });

    expect(r.elapsed).toBeLessThan(15_000); // not held for the 20 minute step limit
    const triage = r.seen.filter((s) => s.step === "triage");
    expect(triage.length).toBeGreaterThan(0);
    for (const s of triage) {
      expect(s.timeoutMs).toBeGreaterThan(0);
      expect(s.timeoutMs).toBeLessThanOrEqual(2500);
    }
    const run = r.store.load(r.id);
    expect(run.state).toBe("awaiting_human"); // a follow-up round pauses on a budget, as it does for the call budget
    expect(run.reason).toMatch(/time budget exhausted/);
    expect(run.followUp?.active).toBeDefined();
    expect(stoppedForTime(eventsOf(r.store, r.id))).toBe(true);
  }, 30_000);

  it("keeps the ordinary step timeout when the run has time to spare, and does not stop the run for time", async () => {
    const r = await roundWithComment({ maxStepMs: 1000 });

    const triage = r.seen.filter((s) => s.step === "triage");
    expect(triage.length).toBeGreaterThan(0);
    for (const s of triage) expect(s.timeoutMs).toBe(1000);
    expect(r.store.load(r.id).reason ?? "").not.toContain("time budget");
    expect(stoppedForTime(eventsOf(r.store, r.id))).toBe(false);
  }, 30_000);
});
