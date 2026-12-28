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

// The coder's last step at a stop of a follow-up round or of a follow-up base merge. The coder is a stand-in whose
// reply is known; the factory must keep that reply in the follow-up's evidence file and show it through `status`.

import { existsSync, mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { main, type CliEnv } from "../src/cli.js";
import type { HarnessAdapter, StepRequest, StepResult } from "../src/harness/types.js";
import { coreLayer, type PromptKey } from "../src/prompts/core.js";
import { parsePlanDir } from "../src/planning/format.js";
import { changeDir } from "../src/planning/planner.js";
import { runWorkItem } from "../src/pipeline/loop.js";
import { startFollowUp } from "../src/run/follow-up.js";
import { RunStore } from "../src/run/store.js";
import { BudgetsSchema } from "../src/schemas/config.js";
import { EventLog } from "../src/trace/log.js";
import { runFiles } from "../src/trace/paths.js";
import { factoryDir } from "../src/workspace/git.js";
import { world } from "./support/e2e.js";
import { put, sh } from "./support/git.js";

const LABEL = "the coder's own claim, not checked by the factory";
const claimLine = (file: string) => `${LABEL} (evidence/${file}):`;
const ok = (output: string): StepResult => ({ ok: true, output, exitCode: 0, timedOut: false, sessionRef: null, costUsd: 0, durationMs: 1, harnessVersion: "stub-1" });

/** A done run, pushed so that its base can move on later. */
async function doneRun() {
  const w = await world();
  await sh(w.repo, ["push", "-q", "origin", "main"]);
  expect(await main(["run", "add a slugify helper"], w.env())).toBe(0);
  const store = new RunStore(join(await factoryDir(w.repo), "runs"));
  const id = store.list().at(-1)!;
  return { w, store, id, log: () => new EventLog(runFiles(store, id).events, id, { factory: "0.0.0" }) };
}

type Done = Awaited<ReturnType<typeof doneRun>>;

/** What `software-factory status` prints for the run. */
async function statusOf(d: Done): Promise<string> {
  d.w.clearOutput();
  expect(await main(["status", d.id], d.w.env())).toBe(0);
  return d.w.stdout() + d.w.stderr();
}

/** Replies of the coder's steps in a follow-up round: the stand-in writes nothing, and answers with the reply for its step. */
function coder(base: HarnessAdapter, reply: (n: number) => { output: string }, count: { n: number }): HarnessAdapter {
  return {
    ...base,
    run: async () => {
      count.n++;
      return ok(reply(count.n).output);
    },
  };
}

/** A follow-up round that stops for a person when its coder has used up the retries. The reviewer always rejects. */
async function round(o: { reply: (n: number) => { output: string }; retries: number; tightBudget?: boolean }) {
  const d = await doneRun();
  const run = d.store.load(d.id);
  const log = d.log();
  const started = startFollowUp(d.store, d.id, { maxRounds: 3, log });
  d.store.save({ ...started, followUp: { rounds: 1, active: { stage: "build", attempts: 0 } } });
  const plan = parsePlanDir(changeDir(run.workspace!.path, run.change!)).plan!;
  const count = { n: 0 };
  const base = d.w.env().adapters!;
  d.w.script.approveReview = () => false;
  const outcome = await runWorkItem(
    {
      store: d.store, runId: d.id, workspace: run.workspace!, log,
      coder: { adapter: coder(base.codex, o.reply, count), model: "gpt-6.2-sol" },
      reviewer: { adapter: base.claude, model: "sonnet" },
      // A follow-up round counts its calls from its own start, so one call is the whole round's budget.
      budgets: BudgetsSchema.parse({ maxRetriesPerTask: o.retries, ...(o.tightBudget ? { maxCalls: 1 } : {}) }),
    },
    {
      id: "round-1", plan, testsFirst: false, claimsRequired: false,
      prompts: { verify: () => "PHASE: VERIFY", code: () => "PHASE: CODE", review: () => "PHASE: REVIEW", supersede: () => "PHASE: SUPERSEDE" },
      onSuccess: async () => {
        throw new Error("the reviewer always rejects, so the round must never succeed");
      },
    },
  );
  return { ...d, outcome, count, worktree: run.workspace!.path };
}

const readKept = (d: Done, file: string) => readFileSync(join(runFiles(d.store, d.id).evidence, file), "utf8");

describe("the last coder step of a follow-up round is kept at a stop", () => {
  // scenario: last-coder-step-kept-at-a-stop/follow-up-round-uses-up-its-retries
  it("keeps the last reply of a round that uses up its retries, and shows it in status", async () => {
    const r = await round({ reply: (n) => ({ output: `FOLLOW-REPLY-${n}` }), retries: 1 });
    expect(r.store.load(r.id)).toMatchObject({ state: "awaiting_human" });
    expect(r.count.n).toBe(2);
    expect(readKept(r, "follow-up-coder-last.txt")).toContain("FOLLOW-REPLY-2");
    expect(readKept(r, "follow-up-coder-last.txt")).not.toContain("FOLLOW-REPLY-1");
    expect(await statusOf(r)).toContain(`${claimLine("follow-up-coder-last.txt")}\n  FOLLOW-REPLY-2`);
    const trace = readFileSync(runFiles(r.store, r.id).events, "utf8") + readFileSync(join(runFiles(r.store, r.id).dir, "run.json"), "utf8");
    expect(trace).not.toContain("FOLLOW-REPLY-2");
  });

  // scenario: last-coder-step-kept-at-a-stop/budget-stop
  it("writes no coder file when the call budget runs out after the coder replied", async () => {
    const control = await round({ reply: () => ({ output: "ROUND-CONTROL" }), retries: 0 });
    expect(readKept(control, "follow-up-coder-last.txt")).toContain("ROUND-CONTROL");

    const r = await round({ reply: () => ({ output: "BUDGET-REPLY" }), retries: 3, tightBudget: true });
    expect(r.store.load(r.id)).toMatchObject({ state: "awaiting_human", reason: expect.stringContaining("call budget") });
    expect(r.count.n).toBe(1);
    expect(existsSync(join(runFiles(r.store, r.id).evidence, "follow-up-coder-last.txt"))).toBe(false);
    const text = await statusOf(r);
    expect(text).not.toContain("BUDGET-REPLY");
    expect(text).not.toContain(LABEL);
    expect(text).not.toContain("follow-up-coder-last.txt");
    expect(text).not.toContain("coder's last step");
  });
});

/** A done run whose pull request conflicts with its base: the branch and the base both change NOTES.md. */
async function mergeRound(reply: (n: number) => { output: string }) {
  const d = await doneRun();
  const run = d.store.load(d.id);
  const { branch, path: worktree } = run.workspace!;

  const person = async (on: string, text: string) => {
    const clone = realpathSync(mkdtempSync(join(tmpdir(), "person-")));
    await sh(clone, ["clone", "-q", "--branch", on, d.w.bare, "."]);
    await sh(clone, ["config", "user.email", "person@example.com"]);
    await sh(clone, ["config", "user.name", "Person"]);
    put(clone, "NOTES.md", text);
    await sh(clone, ["add", "-A"]);
    await sh(clone, ["commit", "-qm", `move ${on}`]);
    await sh(clone, ["push", "-q", "origin", on]);
    return sh(clone, ["rev-parse", "HEAD"]);
  };
  const pushed = await person(branch, "from the branch\n");
  await sh(worktree, ["fetch", "-q", "origin", branch]);
  await sh(worktree, ["merge", "-q", "--ff-only", pushed]);
  await person("main", "from the base\n");

  startFollowUp(d.store, d.id, { maxRounds: 3, log: d.log() });
  const LEFTOVER = "<<<<<<< LEFTOVER\nfrom the branch\n=======\nfrom the base\n>>>>>>> LEFTOVER\n";
  const count = { n: 0 };
  const base = d.w.env().adapters!;
  const claude: HarnessAdapter = {
    ...base.claude,
    run: async (req: StepRequest) => (req.system.includes(coreLayer("reviewer.triage" as PromptKey)) ? ok(JSON.stringify({ comments: [] })) : base.claude.run(req)),
  };
  const codex: HarnessAdapter = {
    ...base.codex,
    run: async (req: StepRequest) => {
      put(req.cwd, "NOTES.md", LEFTOVER);
      count.n++;
      return ok(reply(count.n).output);
    },
  };
  const env: CliEnv = d.w.env({
    adapters: { claude, codex },
    prClient: { ...d.w.env().prClient!, facts: async () => ({ state: "open", mergeable: "conflicting", threads: [], reviews: [], comments: [] }) },
  });
  d.w.clearOutput();
  await main(["resume", d.id], env);
  return { ...d, count, out: d.w.stdout() + d.w.stderr() };
}

describe("the last coder step of a base merge is kept at a stop", () => {
  // scenario: last-coder-step-kept-at-a-stop/base-merge-uses-up-its-retries
  it("keeps the last reply of a merge that uses up its retries, and shows it in status", async () => {
    const m = await mergeRound((n) => ({ output: `MERGE-REPLY-${n}` }));
    expect(m.store.load(m.id)).toMatchObject({ state: "awaiting_human" });
    expect(m.count.n).toBeGreaterThanOrEqual(2);
    const last = `MERGE-REPLY-${m.count.n}`;
    expect(readKept(m, "follow-up-merge-coder-last.txt")).toContain(last);
    expect(readKept(m, "follow-up-merge-coder-last.txt")).not.toContain(`MERGE-REPLY-${m.count.n - 1}`);
    expect(m.out).toContain(`${claimLine("follow-up-merge-coder-last.txt")}\n  ${last}`);
    expect(await statusOf(m)).toContain(`${claimLine("follow-up-merge-coder-last.txt")}\n  ${last}`);
  });
});
