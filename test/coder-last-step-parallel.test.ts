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

// The coder's last step of a task built in parallel. A task with a declared interface runs its tester and its coder
// side by side; when the tester uses up the retries, the coder's step is cancelled and its reply must not be kept.

import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { main, type CliEnv } from "../src/cli.js";
import type { HarnessAdapter, StepRequest, StepResult } from "../src/harness/types.js";
import { parsePlanDir } from "../src/planning/format.js";
import { changeDir } from "../src/planning/planner.js";
import { runTask } from "../src/pipeline/task.js";
import { RunStore } from "../src/run/store.js";
import { BudgetsSchema } from "../src/schemas/config.js";
import { EventLog } from "../src/trace/log.js";
import { runFiles } from "../src/trace/paths.js";
import { approvePlan } from "../src/verify/approval.js";
import { createWorkspace, factoryDir } from "../src/workspace/git.js";
import { CONFIG } from "./support/e2e.js";
import { initRepo, put } from "./support/git.js";
import { APPROVE, BAD_IMPL, GOOD_IMPL, GOOD_TEST } from "./support/pipeline.js";
import { SLUG_FIXTURE } from "./support/workspace.js";

const LABEL = "the coder's own claim, not checked by the factory";
const INTERFACE = [{ path: "slug.js", exports: ["slugify"] }];
const TASKS = ["1.1", "1.2", "1.3"];
const UNSURE = JSON.stringify({ fault: "unsure", note: "", why: "cannot tell" });
const ok = (output: string): StepResult => ({ ok: true, output, exitCode: 0, timedOut: false, sessionRef: null, costUsd: 0, durationMs: 1, harnessVersion: "stub" });

/**
 * A run whose store sits where the CLI looks for it (the repository's factory directory), so that `status` can read
 * the run a parallel task stopped. The plan is the slugify fixture, approved as the pipeline tests approve it.
 */
async function parallelRun() {
  const repo = await initRepo();
  put(repo, ".software-factory/config.json", JSON.stringify(CONFIG, null, 2));
  const home = mkdtempSync(join(tmpdir(), "sf-home-"));
  const store = new RunStore(join(await factoryDir(repo), "runs"));
  const runId = "run1";
  const ws = await createWorkspace(repo, runId);
  mkdirSync(join(ws.path, "openspec", "changes"), { recursive: true });
  cpSync(SLUG_FIXTURE, join(ws.path, "openspec", "changes", "add-slugify"), { recursive: true });
  store.create(runId, TASKS.map((id, i) => ({ id, dependsOn: i === 0 ? [] : [TASKS[i - 1]!] })));
  store.setWorkspace(runId, ws);
  store.move(runId, "awaiting_plan_approval");
  await approvePlan(store, runId, ws, "add-slugify", { approvedBy: "ayesh", commands: [{ name: "test", command: "node --test" }] });
  const plan = parsePlanDir(changeDir(ws.path, "add-slugify")).plan!;
  const log = new EventLog(runFiles(store, runId).events, runId, { factory: "0.0.0" });
  let out = "";
  let err = "";
  const env = (): CliEnv => ({ cwd: repo, stdout: { write: (s) => (out += s) }, stderr: { write: (s) => (err += s) }, stdin: process.stdin, parentEnv: { SOFTWARE_FACTORY_HOME: home } });
  const shownBy = async (): Promise<string> => {
    out = "";
    err = "";
    expect(await main(["status", runId], env())).toBe(0);
    return out + err;
  };
  return { repo, store, runId, ws, plan, log, env, shownBy, run: () => store.load(runId) };
}

/** One parallel task. The tester's tests claim the scenarios when `claims` is set; the coder replies after a pause. */
async function parallelTask(o: { claims: boolean; code: string; judge?: string; retries: number }) {
  const t = await parallelRun();
  /** Whether the coder's step ran, and whether it had been cancelled by the time it replied. */
  const coderStep = { started: false, cancelled: false };
  const coder: HarnessAdapter = {
    name: "codex",
    version: async () => "stub",
    canDenyRead: async () => true,
    run: async (req: StepRequest) => {
      coderStep.started = true;
      // Where the tester will give up, the step waits for its cancellation: a fixed delay could end first on a busy
      // machine. Otherwise it replies after a pause, once the tester is done.
      if (o.claims) await new Promise((res) => setTimeout(res, 1500));
      else if (!req.signal?.aborted) await new Promise((res) => req.signal!.addEventListener("abort", res, { once: true }));
      coderStep.cancelled = req.signal?.aborted === true;
      try {
        put(req.cwd, "slug.js", o.code);
      } catch {
        // the step was cancelled and its tree removed
      }
      return ok("STEP-REPLY-7");
    },
  };
  const claude: HarnessAdapter = {
    name: "claude",
    version: async () => "stub",
    canDenyRead: async () => true,
    run: async (req: StepRequest) => {
      if (req.prompt.startsWith("PHASE: JUDGE")) return ok(o.judge ?? UNSURE);
      if (req.role === "tester" || req.prompt.startsWith("PHASE: VERIFY")) {
        put(req.cwd, "test/slug.test.js", o.claims ? GOOD_TEST : "// no claim here\n");
        return ok("tests written");
      }
      return ok(APPROVE);
    },
  };
  const outcome = await runTask({
    store: t.store, runId: t.runId, workspace: t.ws, plan: t.plan,
    task: { ...t.plan.tasks[0]!, interface: INTERFACE },
    coder: { adapter: coder, model: "gpt-6.2-sol" },
    reviewer: { adapter: claude, model: "sonnet" },
    budgets: BudgetsSchema.parse({ maxRetriesPerTask: o.retries }),
    log: t.log,
    evidenceDir: runFiles(t.store, t.runId).evidence,
  });
  return { ...t, outcome, coderStep };
}

describe("a parallel task's coder step is kept only when it was not cancelled", () => {
  // scenario: last-coder-step-kept-at-a-stop/coder-step-cancelled
  it("writes no coder file, and shows no coder report in status or the reason, when the tester's retries run out first", async () => {
    const control = await parallelTask({ claims: true, code: BAD_IMPL, judge: UNSURE, retries: 0 });
    expect(control.run()).toMatchObject({ state: "awaiting_human" });
    expect(readFileSync(join(runFiles(control.store, control.runId).evidence, "1.1-coder-last.txt"), "utf8")).toContain("STEP-REPLY-7");
    expect(await control.shownBy()).toContain(`${LABEL} (evidence/1.1-coder-last.txt):\n  STEP-REPLY-7`);

    const t = await parallelTask({ claims: false, code: GOOD_IMPL, retries: 0 });
    // The step this is about did start, and was cancelled: without that, finding no file would prove nothing.
    expect(t.coderStep).toEqual({ started: true, cancelled: true });
    expect(t.run()).toMatchObject({ state: "awaiting_human" });
    expect(existsSync(join(runFiles(t.store, t.runId).evidence, "1.1-coder-last.txt"))).toBe(false);
    const reason = t.run().reason ?? "";
    expect(reason).not.toContain("STEP-REPLY-7");
    expect(reason).not.toContain("coder's last step");
    expect(reason).not.toContain("coder-last.txt");

    const shown = await t.shownBy();
    expect(shown).not.toContain("STEP-REPLY-7");
    expect(shown).not.toContain(LABEL); // the claim label
    expect(shown).not.toContain("coder's last step"); // neither the empty-reply line
    expect(shown).not.toContain("coder-last.txt"); // nor a missing-file line that names the coder file
    expect(shown).not.toContain("the error of the coder's last step");
  });
});
