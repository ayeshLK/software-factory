// Copyright 2027 Ayesh Almeida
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

// A person answers a run that stopped because a command ran out of time. A plain approval of unchanged work runs the
// checks again with the limit the configuration holds then; --fault names a fault; changed work is set aside. Each run
// has one task and a second verification command whose behaviour a file outside the worktree chooses: it passes,
// fails, or sleeps. The stand-in agents' steps are recorded in order, to show which ran after the answer.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { main } from "../src/cli.js";
import { handle } from "../src/control-plane/server.js";
import type { StepRequest, StepResult } from "../src/harness/types.js";
import { coreLayer, type PromptKey } from "../src/prompts/core.js";
import { startFollowUp } from "../src/run/follow-up.js";
import { RunStore } from "../src/run/store.js";
import { readEvents } from "../src/trace/events.js";
import { EventLog } from "../src/trace/log.js";
import { runFiles } from "../src/trace/paths.js";
import { factoryDir } from "../src/workspace/git.js";
import type { PullRequestClient, PullRequestComment } from "../src/workspace/ship.js";
import { CONFIG, world, type World } from "./support/e2e.js";
import { put, sh } from "./support/git.js";

const LIMIT = 3000;
const RAISED = 60_000;
const SLEEP = 5;
const TIMEOUT = 120_000;

const ONE_TASK = () => "# Tasks\n\n## 1. Implementation\n\n- [ ] 1.1 Implement the helpers (covers: slugify-text, truncate-by-words)\n";
const config = (maxCommandMs: number, maxRetriesPerTask = 2) => ({ ...CONFIG, budgets: { ...CONFIG.budgets, maxRetriesPerTask, maxCommandMs } });

type Mode = "ok" | "slow" | "fail";
type Phase = "planner" | "triage" | "verify" | "code" | "review" | "judge" | "publisher";

interface Hooks {
  /** Runs before the stand-in agent does its work; `nth` counts the steps of this phase, from 1. */
  before?: (phase: Phase, nth: number, req: StepRequest) => void | Promise<void>;
}

/**
 * The files outside the worktree that steer and observe the second command. It runs only once there is code: it
 * counts its runs, records what the worktree holds if no record is there, and then passes, fails or sleeps.
 */
function control() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "sf-approve-")));
  const mode = (m: Mode) => writeFileSync(join(dir, "mode"), m);
  mode("slow");
  const seen = join(dir, "seen");
  const command =
    `if [ -f lib.js ]; then echo x >> ${dir}/runs; ` +
    `[ -f ${seen} ] || { git status --porcelain --untracked-files=all; echo ---; cat lib.js test/t1.test.js scratch.txt; echo ---; git stash list; } > ${seen}; ` +
    `case $(cat ${dir}/mode) in slow) echo SLOW-OUTPUT-41; sleep ${SLEEP};; fail) echo FAIL-OUTPUT-22; exit 1;; esac; fi`;
  const runs = () => (existsSync(join(dir, "runs")) ? readFileSync(join(dir, "runs"), "utf8").trim().split("\n").length : 0);
  return { command, mode, runs, seen: () => (existsSync(seen) ? readFileSync(seen, "utf8") : ""), forget: () => rmSync(seen, { force: true }) };
}

/** The world's environment with the second command in the planner's design, and every agent step recorded. */
function recording(w: World, command: string, hooks: Hooks = {}, denyRead = false) {
  const steps: { phase: Phase; req: StepRequest }[] = [];
  const record = async (phase: Phase, req: StepRequest) => {
    steps.push({ phase, req });
    await hooks.before?.(phase, steps.filter((s) => s.phase === phase).length, req);
  };
  const base = w.env().adapters!;
  const env = () => w.env({
    adapters: {
      claude: {
        ...base.claude!,
        ...(denyRead ? { canDenyRead: async () => true } : {}),
        run: async (req: StepRequest) => {
          const phase: Phase = req.role === "planner" ? "planner" : req.role === "publisher" ? "publisher"
            : req.prompt.startsWith("PHASE: JUDGE") ? "judge" : req.prompt.startsWith("PHASE: VERIFY") || req.role === "tester" ? "verify" : "review";
          await record(phase, req);
          const result = await base.claude!.run(req);
          if (phase === "planner") {
            const design = join(req.cwd, "openspec", "changes", "add-slugify", "design.md");
            writeFileSync(design, readFileSync(design, "utf8").replace("- test: `node --test`", `- test: \`node --test\`\n- check: \`${command}\``));
          }
          return result;
        },
      },
      codex: {
        ...base.codex!,
        run: async (req: StepRequest) => {
          await record("code", req);
          return base.codex!.run(req);
        },
      },
    },
  });
  /** The phases of the steps from index `from` on. */
  const phases = (from = 0) => steps.slice(from).map((s) => s.phase);
  return { env, steps, phases };
}

/** A whole run of one task that stops because the second command ran out of time. */
async function stoppedRun(options: { hooks?: (c: ReturnType<typeof control>) => Hooks; denyRead?: boolean } = {}) {
  const c = control();
  const w = await world({ config: config(LIMIT), tasks: ONE_TASK });
  const r = recording(
    w,
    c.command,
    {
      before: async (phase, nth, req) => {
        // A second uncommitted file, which git does not track yet.
        if (phase === "code" && nth === 1) writeFileSync(join(req.cwd, "scratch.txt"), "SCRATCH\n");
        await options.hooks?.(c).before?.(phase, nth, req);
      },
    },
    options.denyRead,
  );
  expect(await main(["run", "add a slugify helper"], r.env()), w.stderr()).toBe(0);
  const store = new RunStore(join(await factoryDir(w.repo), "runs"));
  const id = store.list().at(-1)!;
  const run = () => store.load(id);
  expect(run(), w.stderr()).toMatchObject({ state: "awaiting_human", judgement: { taskId: "1.1", timedOut: true } });
  const worktree = run().workspace!.path;
  const read = (rel: string) => readFileSync(join(worktree, rel), "utf8");
  const events = () => readEvents(runFiles(store, id).events);
  const stoppedAt = r.steps.length;
  w.clearOutput();
  return {
    ...r, c, w, store, id, run, worktree, read, events,
    /** The phases of the agent steps since the stop. */
    after: () => r.phases(stoppedAt),
    firstStepAfter: () => r.steps[stoppedAt],
    raiseLimit: () => put(w.repo, ".software-factory/config.json", JSON.stringify(config(RAISED), null, 2)),
    approve: (...args: string[]) => main(["approve", id, ...args], r.env()),
  };
}

/** What the second command had done and found by the time the first agent step after the stop began. */
function atFirstStep() {
  let steering: ReturnType<typeof control> | undefined;
  let armed = false;
  let found: { phase: Phase; runs: number; seen: string } | undefined;
  return {
    hooks: (c: ReturnType<typeof control>): Hooks => {
      steering = c;
      return {
        before: (phase) => {
          if (armed) found ??= { phase, runs: c.runs(), seen: c.seen().trimStart() };
        },
      };
    },
    /** Call at the stop: from here on, a new record of the work is taken and the next agent step is noted. */
    arm: () => {
      steering!.forget();
      armed = true;
    },
    found: () => found,
  };
}

/** What the second command records of a stopped run's work when it finds it unchanged. */
async function keptWork(t: Awaited<ReturnType<typeof stoppedRun>>) {
  const work = await porcelain(t.worktree);
  return `${work.trimEnd()}\n---\n${t.read("lib.js")}${t.read("test/t1.test.js")}${t.read("scratch.txt")}---\n`.trimStart();
}

const porcelain = (dir: string) => sh(dir, ["status", "--porcelain", "--untracked-files=all"]);
const noBuildStep = (phases: Phase[]) => expect(phases.filter((p) => p === "verify" || p === "code" || p === "judge")).toEqual([]);

describe.concurrent("approving a timeout stop runs the checks again", () => {
  // scenario: approving-a-timeout-stop-runs-the-checks-again/checks-pass
  it("runs the checks with the raised limit and carries on to the pull request, with no coder or tester step", async () => {
    const first = atFirstStep();
    const t = await stoppedRun({ hooks: first.hooks });
    const runs = t.c.runs();
    const kept = await keptWork(t);
    first.arm();
    t.raiseLimit();

    expect(await t.approve(), t.w.stderr()).toBe(0);

    noBuildStep(t.after());
    expect(t.after()[0]).toBe("review");
    // The command, which sleeps past the old limit, had run again on the kept work when the review began. The run in
    // the final checks comes later and does not count.
    expect(first.found()).toEqual({ phase: "review", runs: runs + 1, seen: kept });
    expect(t.run()).toMatchObject({ state: "done" });
    expect(t.run().judgement).toBeUndefined();
    expect(t.w.prs).toHaveLength(1);
    expect(t.read("scratch.txt")).toBe("SCRATCH\n");
    expect(t.read("lib.js")).toContain("exports.f1");
  }, TIMEOUT);

  // scenario: approving-a-timeout-stop-runs-the-checks-again/checks-time-out-again
  it("stops for the timeout again, with no agent step and the work still in the worktree", async () => {
    const t = await stoppedRun();
    const runs = t.c.runs();
    const work = await porcelain(t.worktree);
    const lib = t.read("lib.js");

    expect(await t.approve(), t.w.stderr()).toBe(0);

    expect(t.after()).toEqual([]);
    expect(t.c.runs()).toBe(runs + 1);
    expect(t.run()).toMatchObject({ state: "awaiting_human", judgement: { taskId: "1.1", timedOut: true } });
    expect(t.run().reason).toMatch(/\bcheck\b.*timed out/);
    expect(t.run().reason).toContain(`${LIMIT} ms`);
    expect(t.run().reason).toContain("budgets.maxCommandMs");
    expect(await porcelain(t.worktree)).toBe(work);
    expect(t.read("lib.js")).toBe(lib);
  }, TIMEOUT);

  // scenario: approving-a-timeout-stop-runs-the-checks-again/checks-fail-for-another-reason
  it("has a command's failure judged and gives the coder the task's full number of retries", async () => {
    // Before the stop one retry is used: the first code fails its check and the second hangs. After the approval the
    // check fails, and passes only at the second retry, which is the last one the setting allows.
    let stopped = false;
    let retries = 0;
    const t = await stoppedRun({
      hooks: (c) => ({
        before: (phase, nth) => {
          if (phase !== "code") return;
          if (!stopped) c.mode(nth === 1 ? "fail" : "slow");
          else if (++retries === 2) c.mode("ok");
        },
      }),
    });
    stopped = true;
    expect(t.phases().filter((p) => p === "code")).toHaveLength(2);
    t.c.mode("fail");

    expect(await t.approve(), t.w.stderr()).toBe(0);

    expect(t.after().slice(0, 2)).toEqual(["judge", "code"]);
    expect(t.after().filter((p) => p === "code")).toHaveLength(2);
    expect(t.after()).not.toContain("verify");
    expect(t.firstStepAfter()!.req.prompt).toContain("FAIL-OUTPUT-22");
    expect(t.run()).toMatchObject({ state: "done" });
  }, TIMEOUT);

  // scenario: approving-a-timeout-stop-runs-the-checks-again/approved-from-the-dashboard
  it("runs the checks again on the kept work after the dashboard's approval and a resume without a prompt", async () => {
    const first = atFirstStep();
    const t = await stoppedRun({ hooks: first.hooks });
    const runs = t.c.runs();
    const kept = await keptWork(t);
    first.arm();
    t.raiseLimit();

    const token = "b".repeat(64);
    const port = 43214;
    const launched: string[] = [];
    const launch = (runId: string) => {
      launched.push(runId);
      return { pid: undefined, exited: new Promise(() => {}), stop() {} };
    };
    const response = (await handle(
      { method: "POST", path: `/api/runs/${t.id}/approve`, headers: { host: `127.0.0.1:${port}`, authorization: `Bearer ${token}`, origin: `http://127.0.0.1:${port}`, "content-type": "application/json" }, body: JSON.stringify({ name: "Ada" }) } as never,
      { store: t.store, token, port, launch } as never,
    )) as unknown as { status: number };
    expect(response.status).toBe(200);
    expect(launched).toEqual([t.id]);
    expect(t.after()).toEqual([]);

    expect(await main(["resume", t.id, "--no-prompt"], t.env()), t.w.stderr()).toBe(0);

    noBuildStep(t.after());
    expect(t.after()[0]).toBe("review");
    expect(first.found()).toEqual({ phase: "review", runs: runs + 1, seen: kept });
    expect(t.c.runs()).toBeGreaterThan(runs);
    expect(t.run().state).not.toBe("awaiting_human");
    expect(t.read("scratch.txt")).toBe("SCRATCH\n");
  }, TIMEOUT);

  // scenario: approving-a-timeout-stop-runs-the-checks-again/decision-recorded
  it("records one human decision, and the report counts no judgement and no answer to one", async () => {
    const t = await stoppedRun();
    const before = t.events().length;

    // The checks time out again, so that no later approval joins this one in the trace.
    expect(await t.approve(), t.w.stderr()).toBe(0);

    expect(t.after()).toEqual([]);
    const added = t.events().slice(before);
    expect(added.filter((e) => e.type === "approval")).toEqual([
      expect.objectContaining({ gate: "human", ok: true, data: expect.objectContaining({ via: "cli", automated: false }) }),
    ]);
    expect(t.events().filter((e) => e.gate === "judge" || e.gate === "judge-answer")).toEqual([]);
    t.w.clearOutput();
    expect(await main(["report", "--all"], t.env()), t.w.stderr()).toBe(0);
    expect(t.w.stdout()).toContain("Judged failures: none; answered by a person: 0, overruling the judge: 0");
  }, TIMEOUT);

  // scenario: approving-a-timeout-stop-runs-the-checks-again/follow-up-round
  it("keeps a follow-up round's work, runs no coder or tester step before the review and continues the round", async () => {
    const comment: PullRequestComment = { id: "IC_one", body: "Could you take care of this?", url: "https://example.test/pr/1#comment-IC_one", createdAt: "2026-01-01T00:00:00Z", author: { login: "someone", bot: false } };
    const c = control();
    c.mode("ok");
    const w = await world({ config: config(LIMIT), tasks: ONE_TASK });
    await sh(w.repo, ["push", "-q", "origin", "main"]);
    const first = recording(w, c.command);
    expect(await main(["run", "add a slugify helper"], first.env()), w.stderr()).toBe(0);
    const store = new RunStore(join(await factoryDir(w.repo), "runs"));
    const id = store.list().at(-1)!;
    expect(store.load(id)).toMatchObject({ state: "done" });
    const branch = store.load(id).workspace!.branch;
    const pushed = () => sh(w.bare, ["rev-parse", `refs/heads/${branch}`]);
    const pushedBefore = await pushed();

    const phases: Phase[] = [];
    const atReview: { runs: number; seen: string }[] = [];
    const done = (harness: "claude" | "codex", output: string): StepResult => ({ ok: true, output, exitCode: 0, timedOut: false, sessionRef: { harness, sessionId: `round${phases.length}` }, costUsd: 0.01, durationMs: 1, harnessVersion: "stub-1" });
    const base = first.env();
    const adapters = {
      claude: {
        ...base.adapters!.claude!,
        run: async (req: StepRequest) => {
          if (req.system.includes(coreLayer("reviewer.triage" as PromptKey))) {
            phases.push("triage");
            return done("claude", JSON.stringify({ comments: [{ id: comment.id, decision: "fix", kind: "other", request: "Tidy the helpers.", explanation: "asked for" }] }));
          }
          if (req.privilege === "read-only") {
            phases.push("review");
            atReview.push({ runs: c.runs(), seen: c.seen().trimStart() });
            return done("claude", JSON.stringify({ approve: true, comments: "", concerns: [] }));
          }
          phases.push("verify");
          return done("claude", "tests written");
        },
      },
      codex: {
        ...base.adapters!.codex!,
        run: async (req: StepRequest) => {
          phases.push("code");
          const lib = join(req.cwd, "lib.js");
          writeFileSync(lib, `${readFileSync(lib, "utf8")}// TIDIED-BY-THE-ROUND\n`);
          c.mode("slow");
          return done("codex", "implemented");
        },
      },
    };
    const prClient: PullRequestClient = {
      ...base.prClient!,
      facts: async () => ({ state: "open", mergeable: "mergeable", threads: [], reviews: [], comments: [comment] }),
      reply: async () => undefined,
    };
    const env = () => w.env({ adapters, prClient });
    startFollowUp(store, id, { maxRounds: 3, log: new EventLog(runFiles(store, id).events, id, { factory: "0.0.0" }) });
    expect(await main(["resume", id], env()), w.stderr()).toBe(0);
    expect(store.load(id), w.stderr()).toMatchObject({ state: "awaiting_human", judgement: { timedOut: true } });
    expect(phases).toEqual(["triage", "code"]);
    const stoppedAt = phases.length;
    const runs = c.runs();
    const worktree = store.load(id).workspace!.path;
    const work = await porcelain(worktree);
    const lib = readFileSync(join(worktree, "lib.js"), "utf8");
    expect(lib).toContain("TIDIED-BY-THE-ROUND");
    c.forget();
    put(w.repo, ".software-factory/config.json", JSON.stringify(config(RAISED), null, 2));

    expect(await main(["approve", id], env()), w.stderr()).toBe(0);

    const after = phases.slice(stoppedAt);
    noBuildStep(after);
    expect(after[0]).toBe("review");
    // The command had run again, on the round's uncommitted work, when the review began: not only in the final checks.
    expect(atReview[0]?.runs).toBe(runs + 1);
    expect(atReview[0]?.seen.startsWith(`${work.trimEnd()}\n---\n${lib}`.trimStart()), atReview[0]?.seen).toBe(true);
    expect(c.runs()).toBeGreaterThan(runs);
    expect(store.load(id)).toMatchObject({ state: "done" });
    expect(await pushed()).not.toBe(pushedBefore);
    expect(await sh(w.bare, ["show", `refs/heads/${branch}:lib.js`])).toContain("TIDIED-BY-THE-ROUND");
  }, TIMEOUT);
});

describe.concurrent("a fault can be named at a timeout stop", () => {
  // scenario: a-fault-can-be-named-at-a-timeout-stop/code-named-for-a-hang
  it("carries on with the coder on the same work, given the timed-out command's output and the note", async () => {
    let stopped = false;
    let found: string | undefined;
    const t = await stoppedRun({
      hooks: (c) => ({
        before: (phase, _nth, req) => {
          if (phase !== "code" || !stopped) return;
          found = readFileSync(join(req.cwd, "lib.js"), "utf8") + readFileSync(join(req.cwd, "scratch.txt"), "utf8");
          c.mode("ok");
        },
      }),
    });
    stopped = true;
    const work = t.read("lib.js") + t.read("scratch.txt");

    expect(await t.approve("--fault", "code", "--note", "FROM-THE-PERSON"), t.w.stderr()).toBe(0);

    expect(t.after()[0]).toBe("code");
    expect(t.after()).not.toContain("verify");
    const prompt = t.firstStepAfter()!.req.prompt;
    expect(prompt).toContain("SLOW-OUTPUT-41");
    expect(prompt).toContain("FROM-THE-PERSON");
    expect(found).toBe(work);
    expect(t.run()).toMatchObject({ state: "done" });
  }, TIMEOUT);

  // scenario: a-fault-can-be-named-at-a-timeout-stop/tests-named
  it("asks the tester in its private copy when the tests are named", async () => {
    const t = await stoppedRun({ denyRead: true });

    expect(await t.approve("--fault", "test", "--note", "FROM-THE-PERSON"), t.w.stderr()).toBe(0);

    const first = t.firstStepAfter()!;
    expect(first.phase).toBe("verify");
    expect(first.req.prompt).toContain("says these tests are at fault");
    expect(first.req.prompt).toContain("FROM-THE-PERSON");
    expect(first.req.cwd).not.toBe(t.worktree);
    expect(first.req.denyRead).toContain(t.worktree);
  }, TIMEOUT);
});

/** A person edits the stopped run's work. */
const editByHand = (worktree: string) => writeFileSync(join(worktree, "lib.js"), `${readFileSync(join(worktree, "lib.js"), "utf8")}// EDITED-BY-HAND\n`);

/** Put a regular file where the snapshots folder belongs, so that no snapshot can be written. */
async function blockSnapshots(w: World) {
  const factory = await factoryDir(w.repo);
  mkdirSync(factory, { recursive: true });
  writeFileSync(join(factory, "snapshots"), "in the way\n");
}

describe.concurrent("work changed during a timeout stop is set aside, not checked", () => {
  // scenario: work-changed-during-a-timeout-stop-is-set-aside-not-checked/changed-worktree-of-a-plan-task
  it("says the worktree changed, saves the edited work and starts the task again from the last commit", async () => {
    let stopped = false;
    let atTester: { work: string; runs: number } | undefined;
    let runsNow = () => 0;
    const t = await stoppedRun({
      hooks: () => ({
        before: async (phase, _nth, req) => {
          if (phase !== "verify" || !stopped || atTester) return;
          const runs = runsNow();
          atTester = { work: await porcelain(req.cwd), runs };
        },
      }),
    });
    stopped = true;
    runsNow = t.c.runs;
    editByHand(t.worktree);
    const runs = t.c.runs();
    t.c.mode("ok");

    expect(await t.approve(), t.w.stderr()).toBe(0);

    const output = t.w.stdout() + t.w.stderr();
    expect(output).toMatch(/worktree\b[^\n]*\bchanged|\bchanged\b[^\n]*worktree/i);
    expect(output).toMatch(/\b(re)?start(s|ed|ing)?\b[^\n]*\b(again|over)\b|\brestart/i);
    expect(t.after()[0]).toBe("verify");
    // Nothing was checked on the edited work, and the tester found the last commit.
    expect(atTester).toEqual({ work: "", runs });
    expect(t.run().snapshots).toHaveLength(1);
    const patch = readFileSync(t.run().snapshots![0]!.file, "utf8");
    expect(patch).toContain("EDITED-BY-HAND");
    expect(patch).toContain("exports.f1");
    expect(patch).toContain("SCRATCH");
  }, TIMEOUT);

  // scenario: work-changed-during-a-timeout-stop-is-set-aside-not-checked/work-cannot-be-saved
  it("refuses the approval with the reason and leaves the run, its worktree and its stop as they were", async () => {
    const t = await stoppedRun();
    editByHand(t.worktree);
    await blockSnapshots(t.w);
    t.c.mode("ok");
    const before = t.run();
    const work = await porcelain(t.worktree);
    const lib = t.read("lib.js");
    const events = t.events().length;
    const runs = t.c.runs();

    expect(await t.approve()).not.toBe(0);

    expect(t.w.stderr()).toMatch(/snapshot|sav/i);
    expect(t.after()).toEqual([]);
    expect(t.c.runs()).toBe(runs);
    expect(t.run()).toMatchObject({ state: "awaiting_human", resumeTo: "building", reason: before.reason });
    expect(t.run().judgement).toEqual(before.judgement);
    expect(t.run().tasks).toEqual(before.tasks);
    expect(t.run().snapshots ?? []).toEqual([]);
    expect(t.events().slice(events).filter((e) => e.type === "approval")).toEqual([]);
    expect(await porcelain(t.worktree)).toBe(work);
    expect(t.read("lib.js")).toBe(lib);
    expect(await sh(t.worktree, ["stash", "list"])).toBe("");
  }, TIMEOUT);

  // scenario: work-changed-during-a-timeout-stop-is-set-aside-not-checked/unchanged-worktree-is-left-alone
  it("makes no snapshot and no stash, and the checks find every uncommitted file as it was", async () => {
    const t = await stoppedRun();
    // What the command found when it first ran at the stop is what it must find when it runs again.
    t.c.forget();
    const work = await porcelain(t.worktree);
    const expected = `${work.trimEnd()}\n---\n${t.read("lib.js")}${t.read("test/t1.test.js")}${t.read("scratch.txt")}---\n`;

    expect(await t.approve(), t.w.stderr()).toBe(0);

    expect(t.after()).toEqual([]);
    // `git status` lines may start with a space, which the helper's output is trimmed of.
    expect(t.c.seen().trimStart()).toBe(expected.trimStart());
    expect(t.run().snapshots ?? []).toEqual([]);
    expect(existsSync(join(await factoryDir(t.w.repo), "snapshots", t.id))).toBe(false);
    expect(await sh(t.worktree, ["stash", "list"])).toBe("");
  }, TIMEOUT);

  // scenario: work-changed-during-a-timeout-stop-is-set-aside-not-checked/fault-named-on-changed-work
  it("refuses a named fault on changed work and leaves the run waiting", async () => {
    const t = await stoppedRun();
    editByHand(t.worktree);
    const before = t.run();
    const lib = t.read("lib.js");
    const runs = t.c.runs();

    expect(await t.approve("--fault", "code")).not.toBe(0);

    expect(t.w.stderr()).toContain("changed while it waited");
    expect(t.after()).toEqual([]);
    expect(t.c.runs()).toBe(runs);
    expect(t.run()).toMatchObject({ state: "awaiting_human", reason: before.reason });
    expect(t.run().judgement).toEqual(before.judgement);
    expect(t.run().snapshots ?? []).toEqual([]);
    expect(t.read("lib.js")).toBe(lib);
  }, TIMEOUT);
});
