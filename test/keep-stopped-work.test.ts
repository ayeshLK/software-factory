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

// A task built in parallel that ends without being done: its work is saved as a snapshot before the worktree is
// restored, everything is left in place when saving fails, and the person is told where the work is.

import { randomBytes } from "node:crypto";
import { symlinkSync, chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { Readable } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { main, type CliEnv } from "../src/cli.js";
import { handle } from "../src/control-plane/server.js";
import type { HarnessAdapter, StepRequest, StepResult } from "../src/harness/types.js";
import { restoreTests, type AcceptedTests } from "../src/pipeline/parallel.js";
import { saveFailure, saveSnapshot } from "../src/workspace/snapshot.js";
import { runTask } from "../src/pipeline/task.js";
import { runCommand } from "../src/platform/index.js";
import { parsePlanDir } from "../src/planning/format.js";
import { changeDir } from "../src/planning/planner.js";
import { showRunState } from "../src/run/coder-report.js";
import { RunStore } from "../src/run/store.js";
import { BudgetsSchema } from "../src/schemas/config.js";
import { RunSchema } from "../src/schemas/run.js";
import { EventLog } from "../src/trace/log.js";
import { runFiles } from "../src/trace/paths.js";
import { approvePlan } from "../src/verify/approval.js";
import { createWorkspace, factoryDir } from "../src/workspace/git.js";
import { CONFIG, SCENARIOS, world } from "./support/e2e.js";
import { initRepo, put, sh } from "./support/git.js";
import { APPROVE, BAD_IMPL, CODE_AT_FAULT, GOOD_IMPL, GOOD_TEST, TRIVIAL_TEST, write } from "./support/pipeline.js";
import { SLUG_FIXTURE } from "./support/workspace.js";

const INTERFACE = [{ path: "slug.js", exports: ["slugify"] }];
const TASKS = ["1.1", "1.2", "1.3"];
const REJECT = JSON.stringify({ approve: false, comments: "please rename the helper", concerns: [] });
const MARKER = "UNIQUE-WORK-MARKER-7316";
const NOT_SAVED = /not (be )?saved|could not save/i;

const ok = (output = ""): StepResult => ({ ok: true, output, exitCode: 0, timedOut: false, sessionRef: null, costUsd: 0, durationMs: 1, harnessVersion: "stub" });
const timedOut = (): StepResult => ({ ...ok(), ok: false, exitCode: 1, timedOut: true, error: "timed out" });
const pause = (ms: number) => new Promise((res) => setTimeout(res, ms));
const isTester = (req: StepRequest) => req.role === "tester" || req.prompt.startsWith("PHASE: VERIFY");

/** A run whose store sits where the CLI looks for it, so that `status`, `export` and `archive` read it. */
async function parallelRun(options: { spacedPath?: boolean } = {}) {
  let repo = await initRepo();
  if (options.spacedPath) {
    const spaced = join(realpathSync(mkdtempSync(join(tmpdir(), "spaced-"))), "my repo");
    renameSync(repo, spaced);
    repo = spaced;
  }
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
  const start = await sh(ws.path, ["rev-parse", "HEAD"]);

  let out = "";
  const sink = { write: (s: string) => (out += s) };
  const env = (): CliEnv => ({ cwd: repo, stdout: sink, stderr: sink, stdin: process.stdin, parentEnv: { SOFTWARE_FACTORY_HOME: home } });
  const cli = async (...args: string[]): Promise<string> => {
    out = "";
    expect(await main(args, env()), out).toBe(0);
    return out;
  };
  /** What a stop prints about the run. */
  const stopMessage = (): string => {
    const lines: string[] = [];
    showRunState(store, store.load(runId), (line) => lines.push(line));
    return lines.join("\n");
  };
  /** The run as the schema reads its file, so that fields the schema does not know are dropped. */
  const run = () => RunSchema.parse(JSON.parse(readFileSync(runFiles(store, runId).run, "utf8")));
  const snapshotEvents = () => log.read().filter((e) => (e.type as string) === "snapshot");
  const age = () => {
    const current = store.load(runId);
    store.save({ ...current, createdAt: new Date(new Date(current.createdAt).getTime() - 3_600_000).toISOString() });
  };
  /** Wait until the tester's tests have been checked red and so accepted, while the caller's step is still running. */
  const testsAccepted = async () => {
    for (let i = 0; i < 200 && !log.read().some((e) => e.gate === "red" && e.ok); i++) await pause(50);
    expect(log.read().some((e) => e.gate === "red" && e.ok)).toBe(true);
    await pause(500);
  };
  /** Put a regular file where the snapshots folder belongs, so that no snapshot can be written. */
  const blockSnapshots = async () => {
    const factory = await factoryDir(repo);
    mkdirSync(factory, { recursive: true });
    writeFileSync(join(factory, "snapshots"), "in the way\n");
  };
  return { env, repo, store, runId, ws, plan, log, start, cli, stopMessage, run, snapshotEvents, age, testsAccepted, blockSnapshots };
}

type Parallel = Awaited<ReturnType<typeof parallelRun>>;

interface Agents {
  tester?: (n: number, cwd: string) => void | Promise<void>;
  /** A returned string is the coder's reply; a returned result ends the step as it says. */
  coder?: (n: number, cwd: string) => void | string | StepResult | Promise<void | string | StepResult>;
  review?: (n: number, req: StepRequest) => string;
  judge?: string;
  supersede?: (cwd: string) => StepResult | Promise<StepResult>;
}

/** Build task 1.1 in parallel with stub agents. */
async function build(t: Parallel, agents: Agents, budgets: Record<string, number> = {}, iface: typeof INTERFACE = INTERFACE) {
  const count = { tester: 0, coder: 0, review: 0 };
  const prompts = { tester: [] as string[], coder: [] as string[], judge: [] as string[] };
  let testerDir = "";
  const coder: HarnessAdapter = {
    name: "codex",
    version: async () => "stub",
    canDenyRead: async () => true,
    run: async (req) => {
      prompts.coder.push(req.prompt);
      const out = await agents.coder?.(++count.coder, req.cwd);
      return typeof out === "object" ? out : ok(out || "");
    },
  };
  const reviewer: HarnessAdapter = {
    name: "claude",
    version: async () => "stub",
    canDenyRead: async () => true,
    run: async (req) => {
      if (req.prompt.startsWith("PHASE: JUDGE")) {
        prompts.judge.push(req.prompt);
        return ok(agents.judge ?? CODE_AT_FAULT);
      }
      if (req.prompt.startsWith("PHASE: SUPERSEDE")) return agents.supersede ? agents.supersede(req.cwd) : ok();
      if (isTester(req)) {
        testerDir = req.cwd;
        prompts.tester.push(req.prompt);
        await agents.tester?.(++count.tester, req.cwd);
        return ok("tests written");
      }
      return ok(agents.review?.(++count.review, req) ?? APPROVE);
    },
  };
  const outcome = await runTask({
    store: t.store, runId: t.runId, workspace: t.ws, plan: t.plan,
    task: { ...t.plan.tasks[0]!, interface: iface },
    coder: { adapter: coder, model: "gpt-6.2-sol" },
    reviewer: { adapter: reviewer, model: "sonnet" },
    budgets: BudgetsSchema.parse({ maxRetriesPerTask: 2, ...budgets }),
    log: t.log,
    evidenceDir: runFiles(t.store, t.runId).evidence,
  });
  return { outcome, count, testerDir, prompts };
}

const writesTest = (_n: number, cwd: string) => write(cwd, "test/slug.test.js", GOOD_TEST);
const writesImpl = (text: string) => (_n: number, cwd: string) => write(cwd, "slug.js", text);

/** The coder writes `files`, waits for the tests to be accepted, and its step then ends on the time budget. */
const timesOutAfterTests = (t: Parallel, files: Record<string, string>) => async (_n: number, cwd: string) => {
  for (const [path, text] of Object.entries(files)) write(cwd, path, text);
  await t.testsAccepted();
  t.age();
  return timedOut();
};

const TIME = { maxElapsedMs: 600_000 };
const porcelain = (dir: string) => sh(dir, ["status", "--porcelain", "--untracked-files=all"]);

/** The one snapshot of the run, and a clean checkout of its commit with the patch applied. */
async function theSnapshot(t: Parallel) {
  const snapshots = t.run().snapshots ?? [];
  expect(snapshots).toHaveLength(1);
  const snapshot = snapshots[0]!;
  expect(snapshot).toMatchObject({ taskId: "1.1", commit: t.start });
  expect(basename(snapshot.file)).toBe("1.1-1.patch");
  expect(existsSync(snapshot.file)).toBe(true);
  const dir = join(mkdtempSync(join(tmpdir(), "checkout-")), "repo");
  await sh(t.repo, ["clone", "-q", "--no-checkout", t.repo, dir]);
  await sh(dir, ["checkout", "-q", "--detach", snapshot.commit]);
  await sh(dir, ["apply", "--whitespace=nowarn", snapshot.file]);
  const changed = (await porcelain(dir)).split("\n").filter(Boolean).map((l) => l.trim().split(/\s+/)[1]!).sort();
  const read = (path: string) => readFileSync(join(dir, path), "utf8");
  return { ...snapshot, changed, read, dir };
}

/** The snapshot holds exactly these files, and the run's worktree is back at its last commit. */
async function expectSaved(t: Parallel, files: Record<string, string>) {
  const snapshot = await theSnapshot(t);
  expect(snapshot.changed).toEqual(Object.keys(files).sort());
  for (const [path, text] of Object.entries(files)) expect(snapshot.read(path), path).toBe(text);
  expect(snapshot.files).toBe(Object.keys(files).length);
  expect(await porcelain(t.ws.path)).toBe("");
  expect(await sh(t.ws.path, ["rev-parse", "HEAD"])).toBe(t.start);
  return snapshot;
}

/** A build whose reviewer rejects the only attempt, so the task stops at its retry limit with all its work. */
async function atRetryLimit(t: Parallel, agents: Agents = {}) {
  return build(t, { tester: writesTest, coder: writesImpl(GOOD_IMPL), review: () => REJECT, ...agents }, { maxRetriesPerTask: 0 });
}

describe("work is saved before a stop discards it", () => {
  // scenario: work-is-saved-before-a-stop-discards-it/retry-limit-after-the-merge
  it("saves the coder's files and the accepted tests at the retry limit, and restores the worktree", async () => {
    const t = await parallelRun();

    const r = await atRetryLimit(t);

    expect(r.outcome.status).toBe("escalated");
    await expectSaved(t, { "slug.js": GOOD_IMPL, "test/slug.test.js": GOOD_TEST });
    expect(existsSync(r.testerDir)).toBe(false);
    expect(t.run().unsavedWork).toBeUndefined();
  });

  // scenario: work-is-saved-before-a-stop-discards-it/budget-stop
  it("saves the work when the task stops on the call budget", async () => {
    const t = await parallelRun();

    // Tester, coder, review; the coder's next step is one call too many.
    await build(t, { tester: writesTest, coder: writesImpl(GOOD_IMPL), review: () => REJECT }, { maxCalls: 3 });

    expect(t.run().reason).toContain("call budget");
    await expectSaved(t, { "slug.js": GOOD_IMPL, "test/slug.test.js": GOOD_TEST });
  });

  // scenario: work-is-saved-before-a-stop-discards-it/budget-stop
  it("saves the work when the task stops on the time budget after the merge", async () => {
    const t = await parallelRun();

    await build(t, {
      tester: writesTest,
      coder: (n, cwd) => {
        write(cwd, "slug.js", n === 1 ? BAD_IMPL : GOOD_IMPL);
        if (n === 1) return;
        t.age();
        return timedOut();
      },
    }, TIME);

    expect(t.run().reason).toContain("time budget");
    await expectSaved(t, { "slug.js": GOOD_IMPL, "test/slug.test.js": GOOD_TEST });
  });

  // scenario: work-is-saved-before-a-stop-discards-it/accepted-tests-not-merged-yet, parallel-work-is-merged-and-checked-before-it-is-accepted/merge-touches-the-same-path
  it("saves accepted tests that were not merged yet, the tester's file winning over the coder's", async () => {
    const t = await parallelRun();

    const r = await build(t, {
      tester: writesTest,
      coder: timesOutAfterTests(t, { "slug.js": GOOD_IMPL, "test/slug.test.js": "// the coder's own version\n" }),
    }, TIME);

    expect(t.run().reason).toContain("time budget");
    expect(t.log.read().filter((e) => e.gate === "parallel-merge")).toEqual([]);
    await expectSaved(t, { "slug.js": GOOD_IMPL, "test/slug.test.js": GOOD_TEST });
    expect(existsSync(r.testerDir)).toBe(false);
  });

  // scenario: work-is-saved-before-a-stop-discards-it/tests-never-accepted, parallel-work-is-merged-and-checked-before-it-is-accepted/tests-pass-on-the-starting-commit
  it("leaves out tests that were only ever returned as non-discriminating", async () => {
    const t = await parallelRun();

    await build(t, {
      tester: (_n, cwd) => write(cwd, "test/slug.test.js", TRIVIAL_TEST),
      coder: writesImpl(GOOD_IMPL),
    }, { maxRetriesPerTask: 1 });

    expect(t.log.read().filter((e) => e.gate === "red").map((e) => e.ok)).toEqual([false, false]);
    await expectSaved(t, { "slug.js": GOOD_IMPL });
  });

  // scenario: work-is-saved-before-a-stop-discards-it/judgement-and-conflict-stops
  it("keeps the work in place for a judgement, with no snapshot, unlike a stop at the retry limit", async () => {
    const limit = await parallelRun();
    await atRetryLimit(limit);
    expect(limit.run().snapshots).toHaveLength(1);

    const t = await parallelRun();
    await build(t, { tester: writesTest, coder: writesImpl(BAD_IMPL), judge: JSON.stringify({ fault: "unsure", note: "", why: "stub" }) });

    expect(t.run()).toMatchObject({ state: "awaiting_human", judgement: { taskId: "1.1" } });
    expect(readFileSync(join(t.ws.path, "slug.js"), "utf8")).toBe(BAD_IMPL);
    expect(readFileSync(join(t.ws.path, "test/slug.test.js"), "utf8")).toBe(GOOD_TEST);
    expect(t.run().snapshots ?? []).toEqual([]);
    expect(t.snapshotEvents()).toEqual([]);
  });

  // scenario: work-is-saved-before-a-stop-discards-it/judgement-and-conflict-stops
  it("keeps the work in place for a conflict with the design, with no snapshot, unlike a stop at the retry limit", async () => {
    const limit = await parallelRun();
    await atRetryLimit(limit);
    expect(limit.run().snapshots).toHaveLength(1);

    const t = await parallelRun();
    await build(t, {
      tester: writesTest,
      coder: (n, cwd) => {
        if (n === 1) write(cwd, "slug.js", GOOD_IMPL);
        return n === 2 ? `CONFLICT: design.md, "Slugs are ASCII only."` : "done";
      },
      review: (n) => (n === 1 ? REJECT : JSON.stringify({ approve: false, comments: "", concerns: [], conflict: "insisted", request: "transliterate accents" })),
    });

    expect(t.run()).toMatchObject({ state: "awaiting_human", conflict: { taskId: "1.1" } });
    expect(readFileSync(join(t.ws.path, "slug.js"), "utf8")).toBe(GOOD_IMPL);
    expect(readFileSync(join(t.ws.path, "test/slug.test.js"), "utf8")).toBe(GOOD_TEST);
    expect(t.run().snapshots ?? []).toEqual([]);
    expect(t.snapshotEvents()).toEqual([]);
  });
});

describe("parallel work that stops is still checked as before, and its work saved", () => {
  // scenario: parallel-work-is-merged-and-checked-before-it-is-accepted/declared-module-absent-at-the-starting-commit
  it("counts the declared module's absence as red, and saves the tests accepted that way", async () => {
    const t = await parallelRun();

    await atRetryLimit(t);

    expect(t.log.read().filter((e) => e.gate === "red").map((e) => e.ok)).toEqual([true]);
    expect((await theSnapshot(t)).read("test/slug.test.js")).toBe(GOOD_TEST);
  });

  // scenario: parallel-work-is-merged-and-checked-before-it-is-accepted/unrelated-missing-dependency
  it("stops for a person on a missing dependency the interface does not name, saving the coder's files only", async () => {
    const t = await parallelRun();
    const missing = GOOD_TEST.replace(`require("../slug.js")`, `require("left-pad-that-does-not-exist")`);

    const r = await build(t, { tester: (_n, cwd) => write(cwd, "test/slug.test.js", missing), coder: writesImpl(GOOD_IMPL) });

    expect(r.outcome.status).toBe("stopped");
    expect(r.count.tester).toBe(1);
    expect(t.run().state).toBe("awaiting_human");
    await expectSaved(t, { "slug.js": GOOD_IMPL });
  });

  // scenario: parallel-work-is-merged-and-checked-before-it-is-accepted/merged-tree-is-green
  it("makes no snapshot when the merged tree is green, unlike when the task stops", async () => {
    const green = await parallelRun();
    const done = await build(green, { tester: writesTest, coder: writesImpl(GOOD_IMPL) });
    const stopped = await parallelRun();
    await atRetryLimit(stopped);

    expect(done.outcome.status).toBe("done");
    expect(green.run().snapshots ?? []).toEqual([]);
    expect(green.snapshotEvents()).toEqual([]);
    expect(stopped.run().snapshots).toHaveLength(1);
    expect(stopped.snapshotEvents()).toHaveLength(1);
  });

  // scenario: parallel-work-is-merged-and-checked-before-it-is-accepted/merged-tests-fail
  it("saves the merged tree's work when its failure uses up the retry limit", async () => {
    const t = await parallelRun();

    await build(t, { tester: writesTest, coder: writesImpl(BAD_IMPL) }, { maxRetriesPerTask: 0 });

    expect(t.log.read().filter((e) => e.gate === "verification").map((e) => e.ok)).toEqual([false]);
    await expectSaved(t, { "slug.js": BAD_IMPL, "test/slug.test.js": GOOD_TEST });
  });

  // scenario: parallel-work-is-merged-and-checked-before-it-is-accepted/declared-export-missing
  it("saves the work of an attempt that failed before the merge for a missing declared file", async () => {
    const t = await parallelRun();

    await build(t, {
      tester: writesTest,
      coder: async (_n, cwd) => {
        write(cwd, "other.js", GOOD_IMPL);
        await t.testsAccepted();
      },
    }, { maxRetriesPerTask: 0 });

    expect(t.log.read().filter((e) => e.gate === "interface").map((e) => e.ok)).toEqual([false]);
    await expectSaved(t, { "other.js": GOOD_IMPL, "test/slug.test.js": GOOD_TEST });
  });

  // scenario: parallel-work-is-merged-and-checked-before-it-is-accepted/red-and-green-failures-share-the-retry-limit
  it("stops at a limit used up by a red and a green failure, and saves the accepted tests, not the returned ones", async () => {
    const t = await parallelRun();

    const r = await build(t, {
      tester: (n, cwd) => write(cwd, "test/slug.test.js", n === 1 ? TRIVIAL_TEST : GOOD_TEST),
      coder: writesImpl(BAD_IMPL),
    }, { maxRetriesPerTask: 1 });

    expect(r.outcome.status).toBe("escalated");
    expect(r.count).toMatchObject({ tester: 2, coder: 1 });
    await expectSaved(t, { "slug.js": BAD_IMPL, "test/slug.test.js": GOOD_TEST });
  });

  // scenario: parallel-work-is-merged-and-checked-before-it-is-accepted/task-stops-while-both-roles-are-working
  it("saves the work, restores the worktree and deletes the tester's folder when both roles are working", async () => {
    const t = await parallelRun();
    let coderDone = false;

    const r = await build(t, {
      // The tester is still at work when the coder's step ends the task.
      tester: async (_n, cwd) => {
        write(cwd, "test/slug.test.js", TRIVIAL_TEST); // never accepted, however far its check gets
        for (let i = 0; i < 200 && !coderDone; i++) await pause(25);
        await pause(200);
      },
      coder: async (_n, cwd) => {
        write(cwd, "slug.js", `// ${MARKER}\n`);
        write(cwd, "README.md", "changed by the coder\n");
        await pause(200);
        t.age();
        coderDone = true;
        return timedOut();
      },
    }, TIME);

    expect(t.run().reason).toContain("time budget");
    await expectSaved(t, { "README.md": "changed by the coder\n", "slug.js": `// ${MARKER}\n` });
    expect(existsSync(r.testerDir)).toBe(false);
    expect(JSON.stringify(t.log.read())).not.toContain(MARKER);
  });
});

describe("parallel checks, seen through to the stop that saves the work", () => {
  /** The lines of a retry's prompt that the first prompt did not have: the feedback. */
  const feedback = (first: string, retry: string) => retry.split("\n").filter((line) => !first.split("\n").includes(line)).join("\n");

  // scenario: parallel-work-is-merged-and-checked-before-it-is-accepted/merge-touches-the-same-path
  it("keeps the tester's version of a path both wrote when it merges, and reports the path", async () => {
    const t = await parallelRun();

    await atRetryLimit(t, {
      coder: (_n, cwd) => {
        write(cwd, "slug.js", GOOD_IMPL);
        write(cwd, "test/slug.test.js", "// the coder's own version\n");
      },
    });

    const merges = t.log.read().filter((e) => e.gate === "parallel-merge");
    expect(merges.map((e) => e.ok)).toEqual([true]);
    expect(String(merges[0]!.data?.overwritten)).toContain("test/slug.test.js");
    await expectSaved(t, { "slug.js": GOOD_IMPL, "test/slug.test.js": GOOD_TEST });
  });

  // scenario: parallel-work-is-merged-and-checked-before-it-is-accepted/merged-tests-fail
  it("judges a merged failure, sends it to the coder alone, keeps the tests protected and counts the attempt", async () => {
    const t = await parallelRun();

    const r = await build(t, {
      tester: writesTest,
      coder: (n, cwd) => {
        write(cwd, "slug.js", BAD_IMPL);
        if (n > 1) write(cwd, "test/slug.test.js", TRIVIAL_TEST); // the accepted test is not the coder's to change
      },
    }, { maxRetriesPerTask: 1 });

    expect(r.outcome.status).toBe("escalated");
    expect(t.run().reason).toContain("retry limit reached");
    expect(r.count).toMatchObject({ tester: 1, coder: 2 });
    expect(r.prompts.judge.length).toBeGreaterThan(0);
    expect(r.prompts.judge[0]).toContain("FAILING CHECKS:");
    // What BAD_IMPL gives back appears only in the failed test's output.
    expect(r.prompts.coder[0]).not.toContain("hello, world!");
    expect(r.prompts.coder[1]).toContain("hello, world!");
    await expectSaved(t, { "slug.js": BAD_IMPL, "test/slug.test.js": GOOD_TEST });
  });

  // scenario: parallel-work-is-merged-and-checked-before-it-is-accepted/declared-export-missing
  it("fails a missing export before the merge, with feedback that names the path and the name", async () => {
    const t = await parallelRun();

    const r = await build(t, {
      tester: writesTest,
      coder: async (n, cwd) => {
        write(cwd, "slug.js", `${GOOD_IMPL}// attempt ${n}\n`);
        await t.testsAccepted();
      },
    }, { maxRetriesPerTask: 1 }, [{ path: "slug.js", exports: ["slugify", "parseSlugOption"] }]);

    expect(t.log.read().filter((e) => e.gate === "interface").map((e) => e.ok)).toEqual([false, false]);
    expect(t.log.read().filter((e) => e.gate === "parallel-merge")).toEqual([]);
    const told = feedback(r.prompts.coder[0]!, r.prompts.coder[1]!);
    expect(told).toContain("slug.js");
    expect(told).toContain("parseSlugOption");
    await expectSaved(t, { "slug.js": `${GOOD_IMPL}// attempt 2\n`, "test/slug.test.js": GOOD_TEST });
  });

  // scenario: parallel-work-is-merged-and-checked-before-it-is-accepted/merged-tree-is-green
  it("takes a green merged tree on to the diff review, after the pinned commands and acceptance tests passed", async () => {
    const t = await parallelRun();
    const before: { merge: (boolean | undefined)[]; verification: (boolean | undefined)[]; prompt: string }[] = [];

    const r = await atRetryLimit(t, {
      review: (_n, req) => {
        const gate = (name: string) => t.log.read().filter((e) => e.gate === name).map((e) => e.ok);
        before.push({ merge: gate("parallel-merge"), verification: gate("verification"), prompt: req.prompt });
        return REJECT;
      },
    });

    expect(r.count.review).toBe(1);
    expect(before[0]).toMatchObject({ merge: [true], verification: [true] });
    expect(before[0]!.prompt).toContain("slug.js");
    await expectSaved(t, { "slug.js": GOOD_IMPL, "test/slug.test.js": GOOD_TEST });
  });

  // scenario: parallel-work-is-merged-and-checked-before-it-is-accepted/unrelated-missing-dependency
  it("names an unrelated missing dependency as an environment error and does not ask the tester again", async () => {
    const t = await parallelRun();
    const missing = GOOD_TEST.replace(`require("../slug.js")`, `require("left-pad-that-does-not-exist")`);

    const r = await build(t, { tester: (_n, cwd) => write(cwd, "test/slug.test.js", missing), coder: writesImpl(GOOD_IMPL) });

    expect(r.outcome.status).toBe("stopped");
    expect(r.count.tester).toBe(1);
    expect(t.run().state).toBe("awaiting_human");
    expect(t.run().reason).toMatch(/environment/i);
    expect(t.run().reason).toMatch(/module|dependency/i);
    expect(t.stopMessage()).toContain(t.run().reason!.split("\n")[0]!);
    await expectSaved(t, { "slug.js": GOOD_IMPL });
  });

  // scenario: parallel-work-is-merged-and-checked-before-it-is-accepted/tests-pass-on-the-starting-commit
  it("returns non-discriminating tests to the tester while the coder's one attempt goes on", async () => {
    const t = await parallelRun();
    let retriedWhileCoding = false;
    let testerCalls = 0;

    const r = await build(t, {
      tester: (n, cwd) => {
        testerCalls = n;
        write(cwd, "test/slug.test.js", n === 1 ? TRIVIAL_TEST : GOOD_TEST);
      },
      coder: async (_n, cwd) => {
        write(cwd, "slug.js", GOOD_IMPL);
        for (let i = 0; i < 200 && testerCalls < 2; i++) await pause(50);
        retriedWhileCoding = testerCalls === 2;
        await t.testsAccepted();
      },
      review: () => REJECT,
    }, { maxRetriesPerTask: 1 });

    expect(retriedWhileCoding).toBe(true);
    expect(r.count).toMatchObject({ tester: 2, coder: 1 });
    expect(feedback(r.prompts.tester[0]!, r.prompts.tester[1]!)).toMatch(/discriminat|pass(es|ed)? (on|against|before|without)/i);
    await expectSaved(t, { "slug.js": GOOD_IMPL, "test/slug.test.js": GOOD_TEST });
  });
});

describe("work that cannot be saved is not discarded", () => {
  // scenario: work-that-cannot-be-saved-is-not-discarded/save-fails-at-the-retry-limit
  it("leaves the work in the worktree and says so, in the stop message and status", async () => {
    const t = await parallelRun();
    await t.blockSnapshots();

    const r = await atRetryLimit(t);

    expect(r.outcome.status).toBe("escalated");
    expect(t.run().state).toBe("awaiting_human");
    expect(t.run().reason).toContain("retry limit reached");
    expect(readFileSync(join(t.ws.path, "slug.js"), "utf8")).toBe(GOOD_IMPL);
    expect(readFileSync(join(t.ws.path, "test/slug.test.js"), "utf8")).toBe(GOOD_TEST);
    expect(t.run().snapshots ?? []).toEqual([]);
    const unsaved = t.run().unsavedWork!;
    expect(unsaved).toMatchObject({ taskId: "1.1" });
    expect(realpathSync(unsaved.worktree)).toBe(realpathSync(t.ws.path));
    expect(unsaved.reason).not.toBe("");
    for (const shown of [t.stopMessage(), await t.cli("status", t.runId)]) {
      expect(shown).toMatch(NOT_SAVED);
      expect(shown).toContain(unsaved.reason.split("\n")[0]!);
      expect(shown).toContain(unsaved.worktree);
    }
  });

  // scenario: work-that-cannot-be-saved-is-not-discarded/save-fails-with-tests-not-merged
  it("leaves the worktree and the tester's folder when accepted tests are not merged yet", async () => {
    const t = await parallelRun();
    await t.blockSnapshots();

    const r = await build(t, { tester: writesTest, coder: timesOutAfterTests(t, { "slug.js": GOOD_IMPL }) }, TIME);

    expect(t.run()).toMatchObject({ state: "failed", reason: expect.stringContaining("time budget exhausted") });
    expect(readFileSync(join(t.ws.path, "slug.js"), "utf8")).toBe(GOOD_IMPL);
    expect(readFileSync(join(r.testerDir, "test/slug.test.js"), "utf8")).toBe(GOOD_TEST);
    const unsaved = t.run().unsavedWork!;
    expect(realpathSync(unsaved.testsDir!)).toBe(realpathSync(r.testerDir));
    for (const shown of [t.stopMessage(), await t.cli("status", t.runId)]) {
      expect(shown).toMatch(NOT_SAVED);
      expect(shown).toContain(unsaved.worktree);
      expect(shown).toContain(unsaved.testsDir!);
    }
  });

  /** As above, but a command changes the accepted test in the tester's folder before the save is tried. */
  async function changedBeforeFailedSave(change: (file: string) => void) {
    const t = await parallelRun();
    await t.blockSnapshots();
    let testerDir = "";
    const timesOut = timesOutAfterTests(t, { "slug.js": GOOD_IMPL });

    await build(t, {
      tester: (_n, cwd) => {
        testerDir = cwd;
        write(cwd, "test/slug.test.js", GOOD_TEST);
      },
      coder: async (n, cwd) => {
        const result = await timesOut(n, cwd);
        change(join(testerDir, "test/slug.test.js")); // after the tests were accepted
        return result;
      },
    }, TIME);

    const unsaved = t.run().unsavedWork!;
    expect(unsaved).toMatchObject({ taskId: "1.1" });
    expect(realpathSync(unsaved.testsDir!)).toBe(realpathSync(testerDir));
    const shown = [t.stopMessage(), await t.cli("status", t.runId)];
    for (const text of shown) {
      expect(text).toMatch(NOT_SAVED);
      expect(text).toContain(unsaved.testsDir!);
    }
    return { file: join(testerDir, "test/slug.test.js"), shown };
  }

  // scenario: work-that-cannot-be-saved-is-not-discarded/save-fails-with-tests-not-merged
  it("leaves the accepted bytes in the tester's folder when a command changed the test there", async () => {
    const { file } = await changedBeforeFailedSave((path) => writeFileSync(path, "// left by a command\n"));

    expect(readFileSync(file, "utf8")).toBe(GOOD_TEST);
  });

  // scenario: work-that-cannot-be-saved-is-not-discarded/save-fails-with-tests-not-merged
  it("does not pass off a test it could not preserve as kept", async () => {
    const { file, shown } = await changedBeforeFailedSave((path) => {
      rmSync(path);
      mkdirSync(join(path, "in-the-way"), { recursive: true });
    });

    // Either the accepted bytes are back, or both messages name the test that is not there.
    if (existsSync(file) && statSync(file).isFile()) expect(readFileSync(file, "utf8")).toBe(GOOD_TEST);
    else for (const text of shown) expect(text).toContain("test/slug.test.js");
  });
});

describe("accepted tests put back into the tester's folder", () => {
  // Too long for the temporary file written beside it, though the file itself can be there and be removed.
  const LONG = `${"a".repeat(240)}.test.js`;
  const accepted = (path: string): AcceptedTests => new Map([[path, { bytes: Buffer.from("accepted\n"), mode: 0o644 }]]);

  // scenario: work-that-cannot-be-saved-is-not-discarded/save-fails-with-tests-not-merged
  it("keeps the file that is there when its replacement cannot be written", () => {
    const dir = mkdtempSync(join(tmpdir(), "tester-"));
    writeFileSync(join(dir, LONG), "accepted\n");

    // The file already holds what was accepted, so it is not reported as lost.
    expect(restoreTests(dir, accepted(LONG))).toEqual([]);

    expect(readFileSync(join(dir, LONG), "utf8")).toBe("accepted\n");
  });

  // scenario: work-that-cannot-be-saved-is-not-discarded/save-fails-with-tests-not-merged
  it("keeps an executable test that is already there with its accepted mode", () => {
    const dir = mkdtempSync(join(tmpdir(), "tester-"));
    writeFileSync(join(dir, LONG), "accepted\n");
    chmodSync(join(dir, LONG), 0o755);

    expect(restoreTests(dir, new Map([[LONG, { bytes: Buffer.from("accepted\n"), mode: 0o755 }]]))).toEqual([]);

    expect(statSync(join(dir, LONG)).mode & 0o111).not.toBe(0);
  });

  // scenario: work-that-cannot-be-saved-is-not-discarded/save-fails-with-tests-not-merged
  it.each([
    ["other bytes", "changed\n", 0o644],
    ["another executable mode", "accepted\n", 0o755],
  ])("reports a test that cannot be rewritten and has %s", (_how, text, mode) => {
    const dir = mkdtempSync(join(tmpdir(), "tester-"));
    writeFileSync(join(dir, LONG), text);
    chmodSync(join(dir, LONG), mode);

    expect(restoreTests(dir, accepted(LONG))).toEqual([LONG]);
  });

  // scenario: work-that-cannot-be-saved-is-not-discarded/save-fails-with-tests-not-merged
  it("does not take a link to a matching file for the accepted test", () => {
    const dir = mkdtempSync(join(tmpdir(), "tester-"));
    const target = join(mkdtempSync(join(tmpdir(), "elsewhere-")), "same.js");
    writeFileSync(target, "accepted\n");
    symlinkSync(target, join(dir, LONG));

    expect(restoreTests(dir, accepted(LONG))).toEqual([LONG]);

    expect(readFileSync(target, "utf8")).toBe("accepted\n");
  });

  // scenario: work-that-cannot-be-saved-is-not-discarded/save-fails-with-tests-not-merged
  it("does not take a matching file behind a linked folder for the accepted test", () => {
    const dir = mkdtempSync(join(tmpdir(), "tester-"));
    const elsewhere = mkdtempSync(join(tmpdir(), "elsewhere-"));
    writeFileSync(join(elsewhere, LONG), "accepted\n");
    symlinkSync(elsewhere, join(dir, "test"));

    // Whether the link is moved aside or left, nothing behind it counts as the test or is touched.
    expect(restoreTests(dir, accepted(`test/${LONG}`))).toEqual([`test/${LONG}`]);

    expect(readdirSync(elsewhere)).toEqual([LONG]);
    expect(readFileSync(join(elsewhere, LONG), "utf8")).toBe("accepted\n");
  });

  // scenario: work-that-cannot-be-saved-is-not-discarded/save-fails-with-tests-not-merged
  it("moves a folder that stands at a test's path aside, without emptying it", () => {
    const dir = mkdtempSync(join(tmpdir(), "tester-"));
    mkdirSync(join(dir, "a.test.js"));
    writeFileSync(join(dir, "a.test.js", "left"), "by a command\n");

    expect(restoreTests(dir, accepted("a.test.js"))).toEqual([]);

    expect(readFileSync(join(dir, "a.test.js"), "utf8")).toBe("accepted\n");
    const aside = readdirSync(dir).filter((name) => name.endsWith(".aside"));
    expect(aside).toHaveLength(1);
    expect(readFileSync(join(dir, aside[0]!, "left"), "utf8")).toBe("by a command\n");
  });

  // scenario: work-that-cannot-be-saved-is-not-discarded/save-fails-with-tests-not-merged
  it("moves a file standing where a test's folder belongs aside", () => {
    const dir = mkdtempSync(join(tmpdir(), "tester-"));
    writeFileSync(join(dir, "test"), "left by a command\n");

    expect(restoreTests(dir, accepted("test/a.test.js"))).toEqual([]);

    expect(readFileSync(join(dir, "test/a.test.js"), "utf8")).toBe("accepted\n");
    const aside = readdirSync(dir).filter((name) => name.endsWith(".aside"));
    expect(aside.map((name) => readFileSync(join(dir, name), "utf8"))).toEqual(["left by a command\n"]);
  });

  // scenario: work-that-cannot-be-saved-is-not-discarded/save-fails-with-tests-not-merged
  it("writes nothing through a tester's folder that became a link", () => {
    const elsewhere = mkdtempSync(join(tmpdir(), "elsewhere-"));
    const dir = join(mkdtempSync(join(tmpdir(), "tester-")), "copy");
    symlinkSync(elsewhere, dir);

    expect(restoreTests(dir, accepted("a.test.js"))).toEqual(["a.test.js"]);

    expect(readdirSync(elsewhere)).toEqual([]);
  });
});

describe("what a saved task's work holds", () => {
  // scenario: a-snapshot-holds-a-task-s-uncommitted-work/every-kind-of-change
  it("holds a merged test's accepted bytes and mode, whatever was done to the file since", async () => {
    const t = await parallelRun();
    const bytes = (last: number) => Buffer.concat([Buffer.from(`${GOOD_TEST}// `), Buffer.from([last, 10])]);

    await build(t, {
      tester: (_n, cwd) => {
        write(cwd, "test/slug.test.js", GOOD_TEST);
        writeFileSync(join(cwd, "test/slug.test.js"), bytes(0xff));
      },
      coder: (n, cwd) => {
        write(cwd, "slug.js", GOOD_IMPL);
        if (n === 1) return;
        // Both bytes read as the same text, so only the bytes themselves tell them apart.
        writeFileSync(join(cwd, "test/slug.test.js"), bytes(0xfe));
        chmodSync(join(cwd, "test/slug.test.js"), 0o755);
        t.age();
        return timedOut();
      },
      review: () => REJECT,
    }, TIME);

    const snapshot = await theSnapshot(t);
    const saved = join(snapshot.dir, "test/slug.test.js");
    expect(readFileSync(saved).equals(bytes(0xff))).toBe(true);
    expect(statSync(saved).mode & 0o111).toBe(0);
  });

  for (const [how, budget] of [["fails", {}], ["runs out of time", TIME]] as const) {
    // scenario: work-is-saved-before-a-stop-discards-it/budget-stop
    it(`leaves out a superseded test's edit when the tester's step ${how}`, async () => {
      const t = await parallelRun();
      put(t.ws.path, "test/old.test.js", 'import "node:test";\n');
      await sh(t.ws.path, ["add", "-A"]);
      await sh(t.ws.path, ["commit", "-qm", "an existing test"]);
      t.start = await sh(t.ws.path, ["rev-parse", "HEAD"]);

      await build(t, {
        tester: writesTest,
        coder: (_n, cwd) => {
          write(cwd, "slug.js", GOOD_IMPL);
          return "SUPERSEDED: test/old.test.js";
        },
        supersede: (cwd) => {
          write(cwd, "test/old.test.js", "// half written\n");
          if ("maxElapsedMs" in budget) t.age();
          return timedOut();
        },
        review: () => REJECT,
      }, { ...budget, maxRetriesPerTask: 0 });

      expect((await theSnapshot(t)).changed).toEqual(["slug.js", "test/slug.test.js"]);
    });
  }

  // scenario: snapshots-stay-local-and-out-of-the-trace
  it("records no output of git when saving fails", async () => {
    const t = await parallelRun();
    put(t.ws.path, ".gitattributes", "secret.txt filter=leak\n");
    await sh(t.ws.path, ["add", "-A"]);
    await sh(t.ws.path, ["commit", "-qm", "a filter"]);
    await sh(t.repo, ["config", "filter.leak.clean", "sh -c 'cat >&2; exit 1'"]);
    await sh(t.repo, ["config", "filter.leak.required", "true"]);
    put(t.ws.path, "secret.txt", "TOPSECRET\n");

    const error = await saveSnapshot(t.ws, t.runId, "1.1").then(() => undefined, (e: unknown) => e);

    expect((error as Error).message).toContain("TOPSECRET");
    expect(saveFailure(error)).toBe("git add failed");
  });
});

describe("the person is told where the work is", () => {
  /** The command in `shown` that starts as `start` does, as printed to the end of its line. */
  const printed = (shown: string, start: RegExp): string => {
    const at = shown.split("\n").map((line) => start.exec(line)).find(Boolean);
    expect(at, `${String(start)} in:\n${shown}`).toBeTruthy();
    return at!.input.slice(at!.index).replace(/`\s*$/, "").trim();
  };

  // scenario: the-person-is-told-where-the-work-is/stop-message
  it("shows the path, commit and both commands before it says how to approve or reject", async () => {
    const t = await parallelRun();
    await atRetryLimit(t);
    const { file, commit } = await theSnapshot(t);

    const shown = t.stopMessage();

    const approveAt = shown.indexOf(`approve ${t.runId}`);
    expect(approveAt).toBeGreaterThan(-1);
    expect(shown.slice(approveAt)).toContain("reject");
    const above = shown.slice(0, approveAt);
    expect(above).toContain(file);
    expect(above).toContain(commit.slice(0, 7));
    expect(printed(above, /\bless /)).toContain(file);
    const apply = printed(above, /\bgit (?:-c \S+ )*-C /);
    expect(apply).toContain("apply --whitespace=nowarn");
    expect(apply).toContain(file);

    const status = await t.cli("status", t.runId);
    expect(status).toContain("1.1");
    expect(status).toContain(file);
    expect(status).toContain(commit.slice(0, 7));
    expect(printed(status, /\bgit (?:-c \S+ )*-C /)).toContain(file);
  });

  // scenario: the-person-is-told-where-the-work-is/commands-work
  it("prints commands that work in a shell for a repository whose path has a space", async () => {
    const t = await parallelRun({ spacedPath: true });
    await atRetryLimit(t);
    const { file } = await theSnapshot(t);
    expect(file).toContain("my repo");
    const status = await t.cli("status", t.runId);
    const elsewhere = mkdtempSync(join(tmpdir(), "elsewhere-"));

    // `cat` stands in for the pager: the quoting of the path is what is checked.
    const show = await runCommand("sh", ["-c", printed(status, /\bless /).replace(/^less/, "cat")], { cwd: elsewhere });
    expect(show.code, show.stderr).toBe(0);
    expect(show.stdout).toContain("slug.js");

    const apply = await runCommand("sh", ["-c", printed(status, /\bgit (?:-c \S+ )*-C /)], { cwd: elsewhere });
    expect(apply.code, apply.stderr).toBe(0);
    expect(readFileSync(join(t.ws.path, "slug.js"), "utf8")).toBe(GOOD_IMPL);
    expect(readFileSync(join(t.ws.path, "test/slug.test.js"), "utf8")).toBe(GOOD_TEST);
  });

  // scenario: the-person-is-told-where-the-work-is/file-deleted-by-a-person
  it("lists a deleted snapshot as missing, without commands", async () => {
    const t = await parallelRun();
    await atRetryLimit(t);
    const { file } = await theSnapshot(t);
    rmSync(file);

    const status = await t.cli("status", t.runId);

    expect(status).toContain(file);
    expect(status).toMatch(/missing/i);
    expect(status).not.toContain("apply --whitespace");
    expect(status).not.toMatch(/\bless /);
  });
});

describe("snapshots stay local and out of the trace", () => {
  // scenario: snapshots-stay-local-and-out-of-the-trace/trace-holds-counts
  it("records a saved snapshot with its task and file count only", async () => {
    const t = await parallelRun();

    await atRetryLimit(t, { coder: writesImpl(`${GOOD_IMPL}// ${MARKER}\n`) });

    const events = t.snapshotEvents();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ ok: true, taskId: "1.1" });
    expect(events[0]!.data).toEqual({ files: 2 });
    const text = JSON.stringify(events[0]);
    for (const hidden of [".patch", "snapshots", "slug.js", t.repo, t.ws.path, MARKER]) expect(text).not.toContain(hidden);
  });

  // scenario: snapshots-stay-local-and-out-of-the-trace/trace-holds-counts
  it("records a failed save without data, path or error text", async () => {
    const t = await parallelRun();
    await t.blockSnapshots();

    await atRetryLimit(t);

    const events = t.snapshotEvents();
    expect(events.length).toBeGreaterThan(0);
    const reason = t.run().unsavedWork!.reason.split("\n")[0]!;
    for (const event of events) {
      expect(event).toMatchObject({ ok: false, taskId: "1.1" });
      expect(event.data).toBeUndefined();
      const text = JSON.stringify(event);
      for (const hidden of ["snapshots", "slug.js", t.repo, t.ws.path, reason]) expect(text).not.toContain(hidden);
    }
  });

  // scenario: snapshots-stay-local-and-out-of-the-trace/export-and-archive
  it("puts neither the snapshot's file nor its contents into an export or an archive", async () => {
    const t = await parallelRun();
    await build(t, { tester: writesTest, coder: timesOutAfterTests(t, { "notes.txt": `${MARKER}\n` }) }, TIME);
    expect(t.run().state).toBe("failed");
    const { file } = await theSnapshot(t);
    expect(readFileSync(file, "utf8")).toContain(MARKER);

    const bundle = join(mkdtempSync(join(tmpdir(), "bundle-")), "out");
    await t.cli("export", t.runId, "--out", bundle);
    await t.cli("archive", t.runId);

    for (const dir of [bundle, join(await factoryDir(t.repo), "archive", t.runId)]) {
      const files = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((f) => statSync(join(dir, f)).isFile());
      expect(files).toContain("run.json");
      for (const name of files) {
        expect(name).not.toMatch(/\.patch$/);
        expect(readFileSync(join(dir, name), "utf8"), name).not.toContain(MARKER);
      }
    }
    expect(existsSync(file)).toBe(true);
  });
});

describe("the command line says where a parallel task's work is", () => {
  /** A whole run whose first task has an interface, so that it is built in parallel, with stub agents. */
  async function cliRun(budgets: Record<string, number>, age = false) {
    const w = await world({
      config: { ...CONFIG, budgets },
      tasks: (text) => text.replace(/^(- \[ \] 1\.1 .*)$/m, "$1 (interface: lib.js exports f1)"),
    });
    w.script.approveReview = () => false;
    const base = w.env().adapters!;
    const store = async () => new RunStore(join(await factoryDir(w.repo), "runs"));
    const codex: HarnessAdapter = {
      ...base.codex!,
      canDenyRead: async () => true,
      run: async (req) => {
        writeFileSync(join(req.cwd, "lib.js"), "exports.f1 = () => 1;\n");
        if (!age) return ok("implemented");
        const s = await store();
        const run = s.load(s.list().at(-1)!);
        s.save({ ...run, createdAt: new Date(new Date(run.createdAt).getTime() - 3_600_000).toISOString() });
        return timedOut();
      },
    };
    const env = () => w.env({ adapters: { claude: { ...base.claude!, canDenyRead: async () => true }, codex } });
    const code = await main(["run", "add a slugify helper"], env());
    const s = await store();
    const id = s.list().at(-1)!;
    const message = w.stdout() + w.stderr();
    w.clearOutput();
    expect(await main(["status", id], env())).toBe(0);
    const status = w.stdout();
    return { code, message, status, run: RunSchema.parse(JSON.parse(readFileSync(runFiles(s, id).run, "utf8"))) };
  }

  const expectShown = (r: Awaited<ReturnType<typeof cliRun>>) => {
    expect(r.run.snapshots).toHaveLength(1);
    const { file, commit, taskId } = r.run.snapshots![0]!;
    expect(taskId).toBe("1.1");
    expect(existsSync(file)).toBe(true);
    for (const shown of [r.message, r.status]) {
      expect(shown).toContain(file);
      expect(shown).toContain(commit.slice(0, 7));
      expect(shown).toContain("less ");
      expect(shown).toContain("apply --whitespace=nowarn");
    }
  };

  // scenario: the-person-is-told-where-the-work-is/stop-message, work-is-saved-before-a-stop-discards-it/retry-limit-after-the-merge
  it("at the retry limit", async () => {
    const r = await cliRun({ maxCalls: 60, maxRetriesPerTask: 0 });
    expect(r.run.state).toBe("awaiting_human");
    expectShown(r);
    expect(r.message.indexOf("apply --whitespace")).toBeLessThan(r.message.lastIndexOf("reject"));
  });

  // scenario: the-person-is-told-where-the-work-is/failed-run, work-is-saved-before-a-stop-discards-it/budget-stop
  it("when a run fails on the call budget", async () => {
    // Planner, tester, coder, review; the coder's next step is one call too many.
    const r = await cliRun({ maxCalls: 4, maxRetriesPerTask: 3 });
    expect(r.code).toBe(1);
    expect(r.run).toMatchObject({ state: "failed", reason: expect.stringContaining("call budget") });
    expectShown(r);
  });

  // scenario: the-person-is-told-where-the-work-is/failed-run, work-is-saved-before-a-stop-discards-it/budget-stop
  it("when a run fails on the time budget", async () => {
    const r = await cliRun({ maxCalls: 60, maxRetriesPerTask: 3, maxElapsedMs: 600_000 }, true);
    expect(r.run).toMatchObject({ state: "failed", reason: expect.stringContaining("time budget") });
    expectShown(r);
  });
});

describe("finishing a run whose work could not be saved", () => {
  // scenario: finishing-deletes-saved-work/tester-s-folder-left-by-a-failed-save
  it("lists the tester's folder, deletes it with the worktree, and status no longer says work was not saved", async () => {
    const t = await parallelRun();
    await t.blockSnapshots();
    const r = await build(t, { tester: writesTest, coder: timesOutAfterTests(t, { "slug.js": GOOD_IMPL }) }, TIME);
    expect(t.run().state).toBe("failed");
    const { testsDir, worktree } = t.run().unsavedWork!;
    expect(existsSync(join(r.testerDir, "test/slug.test.js"))).toBe(true);
    expect(await t.cli("status", t.runId)).toMatch(NOT_SAVED);
    rmSync(join(await factoryDir(t.repo), "snapshots")); // what stood in the way of the save

    let out = "";
    let asked = "";
    const sink = { write: (s: string) => (out += s) };
    const input = Readable.from(
      (async function* () {
        asked = out;
        yield "y\n";
      })(),
    );
    const env: CliEnv = {
      cwd: t.repo,
      stdout: sink,
      stderr: sink,
      stdin: input as unknown as CliEnv["stdin"],
      terminal: true,
      parentEnv: { SOFTWARE_FACTORY_HOME: mkdtempSync(join(tmpdir(), "sf-home-")) },
    };
    expect(await main(["finish", t.runId, "--discard"], env), out).toBe(0);

    expect(asked).toContain(testsDir!);
    expect(existsSync(testsDir!)).toBe(false);
    expect(existsSync(worktree)).toBe(false);
    expect(await t.cli("status", t.runId)).not.toMatch(NOT_SAVED);
  });
});

// scenario: finishing-deletes-saved-work/tester-s-folder-left-by-a-failed-save
describe("finishing counts the retained tester's folder", () => {
  it("includes its size in the preview, the completion total and freedBytes", async () => {
    const t = await parallelRun();
    await t.blockSnapshots();
    await build(t, { tester: writesTest, coder: timesOutAfterTests(t, { "slug.js": GOOD_IMPL }) }, TIME);
    const testsDir = t.run().unsavedWork!.testsDir!;
    const size = 4_000_000;
    writeFileSync(join(testsDir, "large.bin"), Buffer.alloc(size, 7));

    let out = "";
    let asked = "";
    const sink = { write: (s: string) => (out += s) };
    const input = Readable.from(
      (async function* () {
        asked = out;
        yield "y\n";
      })(),
    );
    const env: CliEnv = {
      cwd: t.repo,
      stdout: sink,
      stderr: sink,
      stdin: input as unknown as CliEnv["stdin"],
      terminal: true,
      parentEnv: { SOFTWARE_FACTORY_HOME: mkdtempSync(join(tmpdir(), "sf-home-")) },
    };
    expect(await main(["finish", t.runId, "--discard"], env), out).toBe(0);

    expect(asked).toContain(testsDir);
    expect(asked).toMatch(/removes \(about [\d.]+ Mi?B\)/);
    expect(out).toMatch(/about [\d.]+ Mi?B freed/);
    const freed = t.run().finished!.freedBytes;
    expect(freed).toBeGreaterThanOrEqual(size);
    expect(freed).toBeLessThan(size * 1.5);
    expect(existsSync(testsDir)).toBe(false);
  });
});

// scenario: finishing-deletes-saved-work/tester-s-folder-left-by-a-failed-save
describe("a finish interrupted after saved work was recorded as removed, before it was deleted", () => {
  // Root ignores folder permissions, which are what make the deletion fail here.
  it.skipIf(process.getuid?.() === 0)("deletes what remains on the retry, counts it once, and completes only when the deletion succeeds", async () => {
    const t = await parallelRun();
    await t.blockSnapshots();
    await build(t, { tester: writesTest, coder: timesOutAfterTests(t, { "slug.js": GOOD_IMPL }) }, TIME);
    const testsDir = t.run().unsavedWork!.testsDir!;
    rmSync(join(await factoryDir(t.repo), "snapshots")); // what stood in the way of the save

    // A large snapshot and a large file in the tester's folder, so that counting either twice, or not at all, shows.
    const size = 4_000_000;
    writeFileSync(join(testsDir, "large.bin"), Buffer.alloc(size, 7));
    const work = join(t.ws.path, "large.bin");
    writeFileSync(work, randomBytes(size)); // does not compress
    const saved = (await saveSnapshot(t.ws, t.runId, "1.1"))!;
    rmSync(work);
    t.store.save({ ...t.store.load(t.runId), snapshots: [{ taskId: "1.1", ...saved, at: new Date().toISOString() }] });
    const snapshotSize = statSync(saved.file).size;

    let out = "";
    const sink = { write: (s: string) => (out += s) };
    const env: CliEnv = { cwd: t.repo, stdout: sink, stderr: sink, stdin: process.stdin, parentEnv: { SOFTWARE_FACTORY_HOME: mkdtempSync(join(tmpdir(), "sf-home-")) } };
    const finish = () => main(["finish", t.runId, "--yes", "--discard"], env);

    // Stop the finish at its first record of itself, before anything of the saved work is deleted.
    const save = RunStore.prototype.save;
    const spy = vi.spyOn(RunStore.prototype, "save").mockImplementation(function (this: RunStore, run) {
      const next = save.call(this, run);
      if (run.finished) throw new Error("interrupted");
      return next;
    });
    try {
      expect(await finish(), out).not.toBe(0);
    } finally {
      spy.mockRestore();
    }
    expect(existsSync(saved.file)).toBe(true);
    expect(existsSync(testsDir)).toBe(true);

    // Leave the record as one made ahead of the deletion: both paths listed as removed and their bytes already counted.
    const stopped = t.store.load(t.runId);
    const finished = stopped.finished!;
    expect(finished.completedAt).toBeUndefined();
    const added = [saved.file, testsDir].filter((path) => !(finished.removed ?? []).includes(path));
    const uncounted = (added.includes(saved.file) ? snapshotSize : 0) + (added.includes(testsDir) ? size : 0);
    t.store.save({ ...stopped, finished: { ...finished, removed: [...(finished.removed ?? []), ...added], freedBytes: (finished.freedBytes ?? 0) + uncounted } });

    const folder = dirname(saved.file);
    chmodSync(folder, 0o500); // the snapshot cannot be unlinked
    try {
      expect(await finish(), out).not.toBe(0);
    } finally {
      chmodSync(folder, 0o700);
    }
    expect(existsSync(saved.file)).toBe(true);
    expect(t.run().finished!.completedAt).toBeUndefined();

    expect(await finish(), out).toBe(0);

    expect(existsSync(saved.file)).toBe(false);
    expect(existsSync(testsDir)).toBe(false);
    const done = t.run().finished!;
    expect(done.completedAt).toBeDefined();
    expect(done.removed).toEqual(expect.arrayContaining([saved.file, testsDir]));
    expect(done.freedBytes).toBeGreaterThanOrEqual(snapshotSize + size);
    expect(done.freedBytes).toBeLessThan((snapshotSize + size) * 1.5);
  });
});

/** The dashboard's approve request. It needs no agents: the run is only let on. */
async function dashboardApprove(t: Parallel): Promise<number> {
  const token = "b".repeat(64);
  const port = 43214;
  const r = (await handle(
    { method: "POST", path: `/api/runs/${t.runId}/approve`, headers: { host: `127.0.0.1:${port}`, authorization: `Bearer ${token}`, origin: `http://127.0.0.1:${port}`, "content-type": "application/json" }, body: JSON.stringify({ name: "Ada" }) } as never,
    { store: t.store, token, port, launch: () => ({ pid: undefined, exited: new Promise(() => {}), stop() {} }) } as never,
  )) as unknown as { status: number };
  return r.status;
}

/** A clean checkout of the snapshot's commit with the snapshot applied. */
async function checkout(repo: string, snapshot: { commit: string; file: string }): Promise<string> {
  const dir = join(mkdtempSync(join(tmpdir(), "checkout-")), "repo");
  await sh(repo, ["clone", "-q", "--no-checkout", repo, dir]);
  await sh(dir, ["checkout", "-q", "--detach", snapshot.commit]);
  await sh(dir, ["apply", "--whitespace=nowarn", snapshot.file]);
  return dir;
}

describe("a save that fails after merged tests were changed", () => {
  const TEST = "test/slug.test.js";

  // scenario: work-that-cannot-be-saved-is-not-discarded/save-fails-with-tests-not-merged, approving-saves-the-work-it-sets-aside/earlier-save-failed
  it.each(["approved", "finished"])("keeps the accepted entries in a folder of their own, until the run is %s", async (then) => {
    const t = await parallelRun();
    await t.blockSnapshots();
    const changed = `${GOOD_TEST}// changed after it was accepted\n`;

    await build(t, {
      tester: writesTest,
      coder: (n, cwd) => {
        write(cwd, "slug.js", GOOD_IMPL);
        if (n === 1) return;
        writeFileSync(join(cwd, TEST), changed); // the merged test
        chmodSync(join(cwd, TEST), 0o755);
        t.age();
        return timedOut();
      },
      review: () => REJECT,
    }, TIME);

    expect(t.run().state).toBe("failed");
    const unsaved = t.run().unsavedWork!;
    expect(unsaved.testsDir).toBeDefined();
    const testsDir = unsaved.testsDir!;
    expect(realpathSync(testsDir)).not.toBe(realpathSync(t.ws.path));
    expect(JSON.stringify(unsaved.tests)).toContain(TEST);
    expect(readFileSync(join(testsDir, TEST), "utf8")).toBe(GOOD_TEST);
    expect(statSync(join(testsDir, TEST)).mode & 0o111).toBe(0);
    // The worktree is left as it was.
    expect(readFileSync(join(t.ws.path, TEST), "utf8")).toBe(changed);
    expect(statSync(join(t.ws.path, TEST)).mode & 0o111).not.toBe(0);
    expect(readFileSync(join(t.ws.path, "slug.js"), "utf8")).toBe(GOOD_IMPL);
    for (const shown of [t.stopMessage(), await t.cli("status", t.runId)]) expect(shown).toContain(testsDir);
    rmSync(join(await factoryDir(t.repo), "snapshots"));

    if (then === "finished") {
      await t.cli("finish", t.runId, "--discard", "--yes");
      expect(existsSync(testsDir)).toBe(false);
      return;
    }
    await t.cli("reopen", t.runId);
    expect(await dashboardApprove(t)).toBe(200);
    const snapshot = t.run().snapshots!.at(-1)!;
    const dir = await checkout(t.repo, snapshot);
    expect(readFileSync(join(dir, TEST), "utf8")).toBe(GOOD_TEST);
    expect(statSync(join(dir, TEST)).mode & 0o111).toBe(0);
    expect(existsSync(testsDir)).toBe(false);
    expect(t.run().unsavedWork).toBeUndefined();
  });

  // scenario: approving-saves-the-work-it-sets-aside/earlier-save-failed
  it("keeps an accepted deletion, so that a later approval saves it", async () => {
    const t = await parallelRun();
    put(t.ws.path, "test/old.test.js", 'import "node:test";\n');
    await sh(t.ws.path, ["add", "-A"]);
    await sh(t.ws.path, ["commit", "-qm", "an existing test"]);
    t.start = await sh(t.ws.path, ["rev-parse", "HEAD"]);
    await t.blockSnapshots();

    await build(t, {
      tester: writesTest,
      coder: (n, cwd) => {
        write(cwd, "slug.js", GOOD_IMPL);
        if (n === 1) return "SUPERSEDED: test/old.test.js";
        write(cwd, "test/old.test.js", "// back again\n"); // after its deletion was accepted
        t.age();
        return timedOut();
      },
      supersede: (cwd) => {
        rmSync(join(cwd, "test/old.test.js"));
        return ok();
      },
      review: () => REJECT,
    }, TIME);

    expect(t.run().state).toBe("failed");
    const unsaved = t.run().unsavedWork!;
    expect(unsaved.testsDir).toBeDefined();
    expect(JSON.stringify(unsaved.tests)).toContain("test/old.test.js");
    expect(readFileSync(join(t.ws.path, "test/old.test.js"), "utf8")).toBe("// back again\n");
    rmSync(join(await factoryDir(t.repo), "snapshots"));

    await t.cli("reopen", t.runId);
    expect(await dashboardApprove(t)).toBe(200);

    const dir = await checkout(t.repo, t.run().snapshots!.at(-1)!);
    expect(existsSync(join(dir, "test/old.test.js"))).toBe(false);
    expect(readFileSync(join(dir, TEST), "utf8")).toBe(GOOD_TEST);
  });
});

describe("finishing a tester's folder that a failed save left", () => {
  // scenario: finishing-deletes-saved-work/tester-s-folder-left-by-a-failed-save
  // Root ignores folder permissions, which are what make the deletion fail here.
  it.skipIf(process.getuid?.() === 0)("keeps the folder pending when its deletion fails, and counts its original size on the retry", async () => {
    const t = await parallelRun();
    await t.blockSnapshots();
    await build(t, { tester: writesTest, coder: timesOutAfterTests(t, { "slug.js": GOOD_IMPL }) }, TIME);
    const testsDir = t.run().unsavedWork!.testsDir!;
    rmSync(join(await factoryDir(t.repo), "snapshots"));
    const large = join(testsDir, "large.bin");
    const size = 4_000_000;
    writeFileSync(large, randomBytes(size));
    const locked = join(testsDir, "locked");
    mkdirSync(locked);
    writeFileSync(join(locked, "held.txt"), "held\n");
    const finish = () => main(["finish", t.runId, "--discard", "--yes"], t.env()).catch(() => 1);

    chmodSync(locked, 0o500); // its file cannot be unlinked
    try {
      expect(await finish()).not.toBe(0);
    } finally {
      chmodSync(locked, 0o700);
    }

    expect(existsSync(testsDir)).toBe(true);
    const stopped = t.run().finished;
    expect(stopped?.completedAt).toBeUndefined();
    // The folder is not recorded as removed, or counted as freed, before it was deleted.
    expect(stopped?.removed ?? []).not.toContain(testsDir);
    expect(stopped?.freedBytes ?? 0).toBeLessThan(size);
    expect(await t.cli("status", t.runId)).toContain(testsDir);

    rmSync(large, { force: true }); // the interrupted deletion got this far, at least
    await t.cli("finish", t.runId, "--discard", "--yes");

    expect(existsSync(testsDir)).toBe(false);
    expect(t.run().finished!.completedAt).toBeDefined();
    expect(t.run().finished!.removed).toContain(testsDir);
    expect(t.run().finished!.freedBytes).toBeGreaterThanOrEqual(size);
    expect(t.run().finished!.freedBytes).toBeLessThan(size * 1.5);
  });
});

describe("accepted tests across a judgement", () => {
  const TEST = "test/t1.test.js";
  const MARK = "ACCEPTED-BYTES-MARKER-5521";

  /**
   * A whole run whose task 1.1, built in parallel, stops for a judgement. Its accepted test ends in a byte that is not
   * valid UTF-8 and is executable. Once `resumed`, the coder changes the test in a way that reads as the same text.
   */
  async function judgementStop() {
    const w = await world({
      config: { ...CONFIG, budgets: { maxCalls: 60, maxRetriesPerTask: 0 } },
      tasks: (text) => text.replace(/^(- \[ \] 1\.1 .*)$/m, "$1 (interface: lib.js exports f1)"),
    });
    // Only the first judgement stops the run; after it the code is at fault, so the retry limit ends the task.
    w.script.judge = (call) => (call === 1 ? JSON.stringify({ fault: "unsure", note: "", why: "stub" }) : CODE_AT_FAULT);
    w.script.badCode = () => true;
    const bytes = (original: Buffer, last: number) => Buffer.concat([original, Buffer.from(`// ${MARK} `), Buffer.from([last, 10])]);
    let plain = Buffer.alloc(0);
    let resumed = false;
    const base = w.env().adapters!;
    const env = () => w.env({
      adapters: {
        claude: {
          ...base.claude!,
          canDenyRead: async () => true,
          run: async (req) => {
            const result = await base.claude!.run(req);
            if (req.prompt.startsWith("PHASE: VERIFY") && plain.length === 0) {
              plain = readFileSync(join(req.cwd, TEST));
              writeFileSync(join(req.cwd, TEST), bytes(plain, 0xff));
              chmodSync(join(req.cwd, TEST), 0o755);
            }
            return result;
          },
        },
        codex: {
          ...base.codex!,
          canDenyRead: async () => true,
          run: async (req) => {
            const result = await base.codex!.run(req);
            // A parallel coder can start before the tester, when the fake has not yet counted task 1.
            writeFileSync(join(req.cwd, "lib.js"), "exports.f1 = () => -1;\n");
            if (resumed) {
              writeFileSync(join(req.cwd, TEST), bytes(plain, 0xfe));
              chmodSync(join(req.cwd, TEST), 0o644);
            }
            return result;
          },
        },
      },
    });
    await main(["run", "add a slugify helper"], env());
    const store = new RunStore(join(await factoryDir(w.repo), "runs"));
    const id = store.list().at(-1)!;
    expect(store.load(id), w.stderr()).toMatchObject({ state: "awaiting_human", judgement: { taskId: "1.1" } });
    const worktree = store.load(id).workspace!.path;
    const accepted = bytes(plain, 0xff);
    expect(readFileSync(join(worktree, TEST)).equals(accepted)).toBe(true);
    const approve = () => {
      resumed = true;
      return main(["approve", id, "--fault", "code"], env());
    };
    const expectAcceptedSaved = async () => {
      const snapshot = store.load(id).snapshots!.at(-1)!;
      expect(snapshot.taskId).toBe("1.1");
      const saved = join(await checkout(w.repo, snapshot), TEST);
      expect(readFileSync(saved).equals(accepted)).toBe(true);
      expect(statSync(saved).mode & 0o111).not.toBe(0);
      expect(readFileSync(runFiles(store, id).events, "utf8")).not.toContain(MARK);
    };
    return { w, store, id, approve, expectAcceptedSaved };
  }

  // scenario: a-snapshot-holds-a-task-s-uncommitted-work/text-that-is-not-utf-8, a-person-settles-a-conflict-with-the-design/taken-change-breaks-a-protected-test
  it("saves the accepted bytes and mode when the coder changes the test after the recovery", async () => {
    const t = await judgementStop();

    expect(await t.approve(), t.w.stderr()).toBe(0);

    await t.expectAcceptedSaved();
  });
});

describe("the printed command restores symbolic links", () => {
  // scenario: the-person-is-told-where-the-work-is/commands-work
  it("gets a saved link back as a link where the repository has core.symlinks off", async () => {
    const t = await parallelRun();
    await sh(t.repo, ["config", "core.symlinks", "false"]);
    await atRetryLimit(t, {
      coder: (_n, cwd) => {
        write(cwd, "slug.js", GOOD_IMPL);
        rmSync(join(cwd, "alias.js"), { force: true });
        symlinkSync("slug.js", join(cwd, "alias.js"));
      },
    });
    const status = await t.cli("status", t.runId);
    const command = status.split("\n").map((line) => /\bgit (?:-c \S+ )*-C .*/.exec(line)?.[0]).find(Boolean)!;

    const apply = await runCommand("sh", ["-c", command], { cwd: t.repo });

    expect(apply.code, apply.stderr).toBe(0);
    expect(command).toMatch(/core\.symlinks=true/);
    expect(lstatSync(join(t.ws.path, "alias.js")).isSymbolicLink()).toBe(true);
    expect(readlinkSync(join(t.ws.path, "alias.js"))).toBe("slug.js");
  });

  // scenario: the-person-is-told-where-the-work-is/commands-work
  it("is documented with core.symlinks forced on", () => {
    const docs = readFileSync(join(__dirname, "..", "docs", "configuration.md"), "utf8");
    const examples = docs.split("\n").filter((line) => /^git .*apply --whitespace=nowarn/.test(line));

    expect(examples.length).toBeGreaterThan(0);
    for (const line of examples) expect(line).toMatch(/core\.symlinks=true/);
  });
});

describe("the warning that approving starts a task again", () => {
  const WARNING = /approving starts .*again/i;

  // scenario: the-person-is-told-where-the-work-is/stop-message
  it("is shown when approving restarts an unfinished task", async () => {
    const t = await parallelRun();
    await atRetryLimit(t);

    expect(t.stopMessage()).toMatch(WARNING);
    expect(await t.cli("status", t.runId)).toMatch(WARNING);
  });

  // scenario: the-person-is-told-where-the-work-is/stop-message
  it("is left out when every task is done and approving reruns the final checks, with the snapshot still listed", async () => {
    const w = await world();
    const flag = join(mkdtempSync(join(tmpdir(), "flag-")), "fail");
    // The second task's test fails once the flag is there, which the last review puts there: only the final checks see it.
    w.script.testSource = (n) =>
      n === 1
        ? undefined
        : `// scenario: ${SCENARIOS}\nconst test = require("node:test");\nconst assert = require("node:assert");\ntest("f${n}", () => { assert.ok(!require("node:fs").existsSync(${JSON.stringify(flag)})); assert.strictEqual(require("../lib.js").f${n}(), ${n}); });\n`;
    const tasks = 3;
    w.script.approveReview = (call) => {
      if (call === tasks) writeFileSync(flag, "fail\n");
      return true;
    };
    await main(["run", "add a slugify helper"], w.env());
    const store = new RunStore(join(await factoryDir(w.repo), "runs"));
    const id = store.list().at(-1)!;
    const run = store.load(id);
    expect(run.state, w.stderr()).toBe("awaiting_human");
    expect(run.tasks.map((task) => task.status)).toEqual(run.tasks.map(() => "done"));
    const work = join(run.workspace!.path, "left.txt");
    writeFileSync(work, "unfinished work\n");
    const saved = (await saveSnapshot(run.workspace!, id, "1.1"))!;
    rmSync(work);
    store.save({ ...run, snapshots: [{ taskId: "1.1", ...saved, at: new Date().toISOString() }] });

    w.clearOutput();
    expect(await main(["status", id], w.env()), w.stderr()).toBe(0);
    const lines: string[] = [];
    showRunState(store, store.load(id), (line) => lines.push(line));

    for (const shown of [w.stdout(), lines.join("\n")]) {
      expect(shown).toContain(saved.file);
      expect(shown).not.toMatch(WARNING);
    }
  });
});

describe("a judgement stop after an accepted test was damaged", () => {
  const TEST = "test/t1.test.js";

  const damage: [string, (path: string) => void][] = [
    ["deleted", (path) => rmSync(path)],
    ["replaced by other content", (path) => writeFileSync(path, "// something else\n")],
    [
      "replaced by a folder",
      (path) => {
        rmSync(path);
        mkdirSync(path);
      },
    ],
    ["made unreadable", (path) => chmodSync(path, 0o000)],
  ];
  const cases = (["sequential", "parallel"] as const).flatMap((kind) => damage.map(([how, apply]) => [kind, how, apply] as const));

  // scenario: a-person-settles-a-conflict-with-the-design/taken-change-breaks-a-protected-test, work-is-saved-before-a-stop-discards-it/judgement-and-conflict-stops
  it.each(cases)("awaits the person for a %s task whose accepted test was %s, and keeps the accepted test", async (kind, _how, apply) => {
    const w = await world({
      config: { ...CONFIG, budgets: { maxCalls: 60, maxRetriesPerTask: 0 } },
      ...(kind === "parallel" ? { tasks: (text: string) => text.replace(/^(- \[ \] 1\.1 .*)$/m, "$1 (interface: lib.js exports f1)") } : {}),
    });
    w.script.judge = (call) => (call === 1 ? JSON.stringify({ fault: "unsure", note: "", why: "stub" }) : CODE_AT_FAULT);
    w.script.badCode = () => true;
    const store = new RunStore(join(await factoryDir(w.repo), "runs"));
    let accepted: Buffer | undefined;
    let damaged = false;
    const base = w.env().adapters!;
    const env = () => w.env({
      adapters: {
        claude: {
          ...base.claude!,
          canDenyRead: async () => true,
          run: async (req) => {
            const result = await base.claude!.run(req);
            if (req.prompt.startsWith("PHASE: VERIFY") && accepted === undefined) {
              chmodSync(join(req.cwd, TEST), 0o755);
              accepted = readFileSync(join(req.cwd, TEST));
            }
            if (req.prompt.startsWith("PHASE: JUDGE") && !damaged) {
              damaged = true;
              apply(join(store.load(store.list().at(-1)!).workspace!.path, TEST));
            }
            return result;
          },
        },
        codex: {
          ...base.codex!,
          canDenyRead: async () => true,
          run: async (req) => {
            const result = await base.codex!.run(req);
            // A parallel coder can start before the tester, when the fake has not yet counted task 1.
            if (kind === "parallel") writeFileSync(join(req.cwd, "lib.js"), "exports.f1 = () => -1;\n");
            return result;
          },
        },
      },
    });

    await main(["run", "add a slugify helper"], env());

    const id = store.list().at(-1)!;
    expect(damaged).toBe(true);
    expect(store.load(id), w.stderr()).toMatchObject({ state: "awaiting_human", judgement: { taskId: "1.1" } });

    expect(await main(["approve", id, "--fault", "code"], env()), w.stderr()).toBe(0);

    // A parallel task's work goes into a snapshot when it stops; a sequential task's stays in the worktree.
    const run = store.load(id);
    const dir = kind === "parallel" ? await checkout(w.repo, run.snapshots!.at(-1)!) : run.workspace!.path;
    expect(readFileSync(join(dir, TEST)).equals(accepted!)).toBe(true);
    expect(statSync(join(dir, TEST)).mode & 0o111).not.toBe(0);
  });
});

describe("newly staged ignored files at a parallel stop", () => {
  const TEST = "test/slug.test.js";

  /** The coder leaves `draft.local` ignored by an uncommitted rule, and staged all the same. */
  const stagesIgnored = async (cwd: string) => {
    writeFileSync(join(cwd, ".gitignore"), "draft.local\n", { flag: "a" });
    write(cwd, "draft.local", "mine\n");
    await sh(cwd, ["add", "-f", "--", "draft.local"]);
  };

  /** Nothing was published or discarded, and the failure is on record. */
  async function expectPreserved(t: Parallel, testsDir: string) {
    expect(t.run().snapshots ?? []).toEqual([]);
    expect(t.snapshotEvents().map((e) => e.ok)).toEqual([false]);
    expect(readFileSync(join(t.ws.path, "draft.local"), "utf8")).toBe("mine\n");
    expect(await sh(t.ws.path, ["ls-files", "--", "draft.local"])).toBe("draft.local");
    const unsaved = t.run().unsavedWork!;
    expect(unsaved).toMatchObject({ taskId: "1.1" });
    expect(unsaved.reason).toContain("draft.local");
    expect(realpathSync(unsaved.testsDir!)).toBe(realpathSync(testsDir));
    expect(readFileSync(join(testsDir, TEST), "utf8")).toBe(GOOD_TEST);
    for (const shown of [t.stopMessage(), await t.cli("status", t.runId)]) {
      expect(shown).toMatch(NOT_SAVED);
      expect(shown).toContain(unsaved.worktree);
      expect(shown).toContain(testsDir);
    }
  }

  // scenario: work-that-cannot-be-saved-is-not-discarded/save-fails-with-tests-not-merged
  it("discards nothing when the task stops on the time budget", async () => {
    const t = await parallelRun();
    const timesOut = timesOutAfterTests(t, { "slug.js": GOOD_IMPL });

    const r = await build(t, {
      tester: writesTest,
      coder: async (n, cwd) => {
        await stagesIgnored(cwd);
        return timesOut(n, cwd);
      },
    }, TIME);

    expect(t.run()).toMatchObject({ state: "failed", reason: expect.stringContaining("time budget exhausted") });
    expect(readFileSync(join(t.ws.path, "slug.js"), "utf8")).toBe(GOOD_IMPL);
    await expectPreserved(t, r.testerDir);
  });

  // scenario: work-that-cannot-be-saved-is-not-discarded/save-fails-at-the-retry-limit
  it("discards nothing when the task stops at its retry limit", async () => {
    const t = await parallelRun();

    const r = await build(t, {
      tester: writesTest,
      coder: async (_n, cwd) => {
        write(cwd, "other.js", GOOD_IMPL); // the declared file is missing, so the attempt fails before the merge
        await stagesIgnored(cwd);
        await t.testsAccepted();
      },
    }, { maxRetriesPerTask: 0 });

    expect(r.outcome.status).toBe("escalated");
    expect(t.run()).toMatchObject({ state: "awaiting_human", reason: expect.stringContaining("retry limit reached") });
    expect(readFileSync(join(t.ws.path, "other.js"), "utf8")).toBe(GOOD_IMPL);
    await expectPreserved(t, r.testerDir);
  });
});

describe("an accepted test that is intact but cannot be rewritten", () => {
  const TEST = "test/slug.test.js";

  // scenario: approving-saves-the-work-it-sets-aside/earlier-save-failed
  // Root ignores folder permissions, which are what make the rewrite fail here.
  it.skipIf(process.getuid?.() === 0)("stays in the recovery list, so that a later approval saves it", async () => {
    const t = await parallelRun();
    await t.blockSnapshots();
    let folder = "";
    const timesOut = timesOutAfterTests(t, { "slug.js": GOOD_IMPL });

    try {
      await build(t, {
        tester: (_n, cwd) => {
          folder = join(cwd, "test");
          write(cwd, TEST, GOOD_TEST);
        },
        coder: async (n, cwd) => {
          const result = await timesOut(n, cwd);
          chmodSync(folder, 0o500); // the accepted test is as it was, but nothing can be written beside it
          return result;
        },
      }, TIME);
    } finally {
      if (folder && existsSync(folder)) chmodSync(folder, 0o700);
    }

    expect(t.run().state).toBe("failed");
    expect(JSON.stringify(t.run().unsavedWork!.tests)).toContain(TEST);
    rmSync(join(await factoryDir(t.repo), "snapshots"));

    await t.cli("reopen", t.runId);
    expect(await dashboardApprove(t)).toBe(200);

    const dir = await checkout(t.repo, t.run().snapshots!.at(-1)!);
    expect(readFileSync(join(dir, TEST), "utf8")).toBe(GOOD_TEST);
    expect(readFileSync(join(dir, "slug.js"), "utf8")).toBe(GOOD_IMPL);
  });
});

describe("files that an uncommitted ignore rule hides at a parallel stop", () => {
  // scenario: work-is-saved-before-a-stop-discards-it/retry-limit-after-the-merge, a-snapshot-holds-a-task-s-uncommitted-work/ignored-files
  it.each(["a committed", "a new"])("are left in place when the rule is added to %s .gitignore", async (which) => {
    const t = await parallelRun();
    if (which === "a committed") {
      writeFileSync(join(t.ws.path, ".gitignore"), "*.log\n", { flag: "a" });
      await sh(t.ws.path, ["add", ".gitignore"]);
      await sh(t.ws.path, ["commit", "-qm", "ignore logs"]);
      t.start = await sh(t.ws.path, ["rev-parse", "HEAD"]);
    }
    const ignore = which === "a committed" ? ".gitignore" : "local/.gitignore";
    const hidden = which === "a committed" ? "notes.local" : "local/notes.local";

    await atRetryLimit(t, {
      coder: (_n, cwd) => {
        write(cwd, "slug.js", GOOD_IMPL);
        mkdirSync(dirname(join(cwd, ignore)), { recursive: true });
        writeFileSync(join(cwd, ignore), "notes.local\n", { flag: "a" });
        write(cwd, hidden, "mine\n");
      },
    });

    expect(readFileSync(join(t.ws.path, hidden), "utf8")).toBe("mine\n");
    expect((await theSnapshot(t)).changed).not.toContain(hidden);
    expect(readFileSync(t.run().snapshots![0]!.file, "utf8")).not.toContain("+mine");
    // Everything the snapshot holds is gone from the worktree; only the file it left out remains.
    expect(await porcelain(t.ws.path)).toBe(`?? ${hidden}`);
    expect(existsSync(join(t.ws.path, "slug.js"))).toBe(false);
    expect(t.run().unsavedWork).toBeUndefined();
  });
});
