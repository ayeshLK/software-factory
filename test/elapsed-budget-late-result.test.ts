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

// A step that ends after the run's time is spent stops the run, even when the harness reports no timeout. A step
// is also given only what is left of the run's time, counting the time already worked.

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { shipGate } from "../src/approval/ship-gate.js";
import { main } from "../src/cli.js";
import type { HarnessAdapter, StepRequest, StepResult } from "../src/harness/types.js";
import { changeDir } from "../src/planning/planner.js";
import { coreLayer, type PromptKey } from "../src/prompts/core.js";
import { startFollowUp } from "../src/run/follow-up.js";
import { RunStore } from "../src/run/store.js";
import { BudgetsSchema, RiskConfigSchema } from "../src/schemas/config.js";
import { EventLog } from "../src/trace/log.js";
import { runFiles } from "../src/trace/paths.js";
import { factoryDir } from "../src/workspace/git.js";
import { draftPullRequestText } from "../src/workspace/pr-text.js";
import { CONFIG, world } from "./support/e2e.js";
import { finishedRun } from "./support/finished.js";
import { put } from "./support/git.js";
import { agents, setup } from "./support/pipeline.js";

const HOUR = 3_600_000;

/** Moves the run's start back, as if that much more working time had passed. */
function age(store: RunStore, id: string, ms: number): void {
  const run = store.load(id);
  store.save({ ...run, createdAt: new Date(new Date(run.createdAt).getTime() - ms).toISOString() });
}

const DRAFT = JSON.stringify({ title: "feat: add slugify", description: "Adds slugify." });

/** Answers successfully, without a timeout, after the run's time has passed. */
function late(store: RunStore, id: string, seen: (number | undefined)[], output = DRAFT): HarnessAdapter {
  return {
    name: "claude",
    version: async () => "stub",
    run: async (req: StepRequest): Promise<StepResult> => {
      seen.push(req.timeoutMs);
      age(store, id, HOUR);
      return { ok: true, output, exitCode: 0, timedOut: false, sessionRef: { harness: "claude", sessionId: "late" }, costUsd: null, durationMs: 1, harnessVersion: "stub" };
    },
  };
}

describe("a result that arrives after the elapsed-time budget is spent", () => {
  it("stops a build, whose step got only the time that was left", async () => {
    const t = await setup({ maxElapsedMs: 60_000 });
    age(t.store, t.runId, 50_000);
    const seen: (number | undefined)[] = [];
    const a = agents({});
    const adapter = late(t.store, t.runId, seen);
    const out = await t.go({ ...a, coder: { ...a.coder, adapter }, reviewer: { ...a.reviewer, adapter } });

    expect(out).toMatchObject({ status: "stopped" });
    for (const ms of seen) expect(ms).toBeLessThanOrEqual(10_000);
    // Stopped as the step ended, not by the check before a retry: its changes were never judged.
    expect(t.gates("acceptance-tests-valid")).toEqual([]);
    expect(t.run()).toMatchObject({ state: "failed", reason: expect.stringContaining("time budget exhausted") });
  });

  it("stops the run instead of drafting the pull request text", async () => {
    const t = await setup();
    age(t.store, t.runId, 50_000);
    const seen: (number | undefined)[] = [];
    const outcome = await draftPullRequestText({
      store: t.store, runId: t.runId, workspace: t.ws, plan: t.plan, log: t.log,
      publisher: { adapter: late(t.store, t.runId, seen), model: "sonnet" },
      budgets: BudgetsSchema.parse({ maxElapsedMs: 60_000 }),
    });

    expect(outcome).toMatchObject({ drafted: false });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toBeLessThanOrEqual(10_000);
    expect(t.run()).toMatchObject({ state: "failed", reason: expect.stringContaining("time budget exhausted") });
  });

  it("stops the run, and ships nothing, when the call budget is spent as well", async () => {
    const x = await finishedRun({ remote: true });
    age(x.store, x.runId, HOUR);
    const run = x.store.load(x.runId);
    x.store.save({ ...run, calls: run.callsBaseline + 1 });
    const seen: (number | undefined)[] = [];
    const out = await shipGate({
      store: x.store, runId: x.runId, workspace: x.ws, plan: x.plan, riskConfig: RiskConfigSchema.parse({}), log: x.log, client: x.client,
      publisher: { agent: { adapter: late(x.store, x.runId, seen), model: "sonnet" }, budgets: BudgetsSchema.parse({ maxCalls: 1, maxElapsedMs: 60_000 }) },
    });

    expect(seen).toHaveLength(0);
    expect(out).toMatchObject({ status: "stopped", reason: expect.stringContaining("time budget exhausted") });
    expect(x.store.load(x.runId)).toMatchObject({ state: "failed", reason: expect.stringContaining("time budget exhausted") });
    expect(x.log.read().some((e) => e.type === "stopped" && String(e.data?.reason).includes("time budget"))).toBe(true);
    expect(x.calls).toHaveLength(0);
  });

  it("ships nothing when the budget runs out between two readings of the clock", async () => {
    const x = await finishedRun({ remote: true });
    const started = new Date(x.store.load(x.runId).createdAt).getTime();
    // The first reading is just inside the budget; every later one is past it.
    let readings = 0;
    const clock = () => new Date(started + (readings++ === 0 ? 59_000 : HOUR));
    const seen: (number | undefined)[] = [];
    const out = await shipGate({
      store: x.store, runId: x.runId, workspace: x.ws, plan: x.plan, riskConfig: RiskConfigSchema.parse({}), log: x.log, client: x.client, clock,
      publisher: { agent: { adapter: late(x.store, x.runId, seen), model: "sonnet" }, budgets: BudgetsSchema.parse({ maxElapsedMs: 60_000 }) },
    });

    expect(seen).toHaveLength(0);
    expect(out).toMatchObject({ status: "stopped", reason: expect.stringContaining("time budget exhausted") });
    expect(x.log.read().some((e) => e.type === "stopped" && String(e.data?.reason).includes("time budget"))).toBe(true);
    expect(x.calls).toHaveLength(0);
  });

  // At the exact boundary nothing is left of the run's time, which counts as spent.
  it.each([
    { name: "before drafting", spentCalls: false, early: 0, drafts: 0 },
    { name: "before drafting, with the call budget spent as well", spentCalls: true, early: 0, drafts: 0 },
    // The clock is read twice before the publisher runs; the third reading is the one after it.
    { name: "as the publisher finishes", spentCalls: false, early: 2, drafts: 1 },
  ])("stops the run, and ships nothing, when the time is used up exactly $name", async ({ spentCalls, early, drafts }) => {
    const x = await finishedRun({ remote: true });
    const run = x.store.load(x.runId);
    if (spentCalls) x.store.save({ ...run, calls: run.callsBaseline + 1 });
    const boundary = new Date(run.createdAt).getTime() + run.waitedMs + run.workedBaselineMs + 60_000;
    let readings = 0;
    const clock = () => new Date(readings++ < early ? boundary - 1000 : boundary);
    const seen: (number | undefined)[] = [];
    const adapter: HarnessAdapter = {
      name: "claude",
      version: async () => "stub",
      run: async (req) => {
        seen.push(req.timeoutMs);
        return { ok: true, output: JSON.stringify({ title: "feat: add slugify", description: "Adds slugify." }), exitCode: 0, timedOut: false, sessionRef: { harness: "claude", sessionId: "exact" }, costUsd: null, durationMs: 1, harnessVersion: "stub" };
      },
    };
    const out = await shipGate({
      store: x.store, runId: x.runId, workspace: x.ws, plan: x.plan, riskConfig: RiskConfigSchema.parse({}), log: x.log, client: x.client, clock,
      publisher: { agent: { adapter, model: "sonnet" }, budgets: BudgetsSchema.parse({ maxCalls: spentCalls ? 1 : 100, maxElapsedMs: 60_000 }) },
    });

    expect(seen).toHaveLength(drafts);
    // The recorded working time is the measured one: exactly the budget, not rounded up past it.
    const reason = "time budget exhausted (60000ms of working time, budget 60000ms)";
    expect(out).toMatchObject({ status: "stopped", reason });
    expect(x.store.load(x.runId)).toMatchObject({ state: "failed", reason });
    expect(x.log.read().find((e) => e.type === "stopped")?.data?.reason).toBe(reason);
    expect(x.log.read().some((e) => e.type === "shipped")).toBe(false);
    expect(x.calls).toHaveLength(0);
  });

  it("stops the run, and ships nothing, when the publisher fails to run after the time has passed", async () => {
    const x = await finishedRun({ remote: true });
    const adapter: HarnessAdapter = {
      name: "claude",
      version: async () => "stub",
      run: async () => {
        age(x.store, x.runId, HOUR);
        throw new Error("the harness is gone");
      },
    };
    const out = await shipGate({
      store: x.store, runId: x.runId, workspace: x.ws, plan: x.plan, riskConfig: RiskConfigSchema.parse({}), log: x.log, client: x.client,
      publisher: { agent: { adapter, model: "sonnet" }, budgets: BudgetsSchema.parse({ maxElapsedMs: 60_000 }) },
    });

    expect(out).toMatchObject({ status: "stopped", reason: expect.stringContaining("time budget exhausted") });
    expect(x.store.load(x.runId).state).toBe("failed");
    expect(x.calls).toHaveLength(0);
  });

  it("fails the run for a changed plan, not for time, when a step does both", async () => {
    const t = await setup({ maxElapsedMs: 60_000 });
    const tasks = join(changeDir(t.ws.path, t.change), "tasks.md");
    const approved = readFileSync(tasks, "utf8");
    const a = agents({});
    const adapter: HarnessAdapter = {
      ...late(t.store, t.runId, []),
      run: async (req) => {
        writeFileSync(tasks, `${approved}- [ ] 9.9 Something nobody approved\n`);
        return late(t.store, t.runId, []).run(req);
      },
    };
    const out = await t.go({ ...a, coder: { ...a.coder, adapter }, reviewer: { ...a.reviewer, adapter } });

    expect(out).toMatchObject({ status: "stopped", reason: expect.stringContaining("modified the approved plan") });
    expect(t.run()).toMatchObject({ state: "failed", reason: expect.stringContaining("modified the approved plan") });
    expect(readFileSync(tasks, "utf8")).toBe(approved);
  });

  it("records the session checks of a run that the pull request text step stopped", async () => {
    const w = await world();
    put(w.repo, ".software-factory/config.json", JSON.stringify({ ...CONFIG, budgets: { ...CONFIG.budgets, maxElapsedMs: HOUR / 2 } }, null, 2));
    const base = w.env();
    const runs = async () => new RunStore(join(await factoryDir(w.repo), "runs"));
    const claude: HarnessAdapter = {
      ...base.adapters!.claude,
      run: async (req) => {
        const result = await base.adapters!.claude.run(req);
        if (req.role === "publisher") {
          const store = await runs();
          age(store, store.list().at(-1)!, HOUR);
        }
        return result;
      },
    };
    await main(["run", "add a slugify helper"], w.env({ adapters: { ...base.adapters!, claude } }));
    const store = await runs();
    const id = store.list().at(-1)!;
    const log = new EventLog(runFiles(store, id).events, id, { factory: "0.0.0" });

    expect(store.load(id).state).toBe("failed");
    expect(log.read().some((e) => e.type === "session.check")).toBe(true);
  }, 30_000);

  it("pauses a follow-up round at comment triage", async () => {
    const w = await world();
    expect(await main(["run", "add a slugify helper"], w.env())).toBe(0);
    const store = new RunStore(join(await factoryDir(w.repo), "runs"));
    const id = store.list().at(-1)!;
    put(w.repo, ".software-factory/config.json", JSON.stringify({ ...CONFIG, budgets: { ...CONFIG.budgets, maxElapsedMs: HOUR / 2 } }, null, 2));
    startFollowUp(store, id, { maxRounds: 3, log: new EventLog(runFiles(store, id).events, id, { factory: "0.0.0" }) });

    const seen: (number | undefined)[] = [];
    const base = w.env();
    // A valid answer that asks for no work: no later step would notice the spent time.
    const lateTriage = late(store, id, seen, JSON.stringify({ comments: [{ id: "IC_a", decision: "none" }] }));
    const claude: HarnessAdapter = {
      ...base.adapters!.claude,
      run: (req) => (req.system?.includes(coreLayer("reviewer.triage" as PromptKey)) ? lateTriage.run(req) : base.adapters!.claude.run(req)),
    };
    const prClient = {
      ...base.prClient!,
      facts: async () => ({
        state: "open" as const, mergeable: "mergeable" as const, threads: [], reviews: [],
        comments: [{ id: "IC_a", body: "Handle tabs.", url: "https://example.test/pr/1#a", createdAt: "2026-01-01T00:00:00Z", author: { login: "someone", bot: false } }],
      }),
      reply: async () => undefined,
    };
    await main(["resume", id], w.env({ adapters: { ...base.adapters!, claude }, prClient }));

    expect(seen).toHaveLength(1);
    expect(store.load(id)).toMatchObject({ state: "awaiting_human", reason: expect.stringContaining("time budget exhausted") });
  }, 30_000);
});
