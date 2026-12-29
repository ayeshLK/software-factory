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


import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { claudeDenyReadArgs, codexHome, writeCodexProfile } from "../src/harness/boundary.js";
import { changeDir } from "../src/planning/planner.js";
import { ClaudeAdapter } from "../src/harness/claude.js";
import { CodexAdapter } from "../src/harness/codex.js";
import { claudeStub, codexStub } from "./support/stubs.js";
import { sh } from "./support/git.js";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { classifyRed, interfaceProblems } from "../src/pipeline/parallel.js";
import { runTask } from "../src/pipeline/task.js";
import { exportTree, removeTree } from "../src/workspace/export.js";
import type { HarnessAdapter, StepRequest, StepResult } from "../src/harness/types.js";
import { BudgetsSchema } from "../src/schemas/config.js";
import { runFiles } from "../src/trace/paths.js";
import { APPROVE, CODE_AT_FAULT, BAD_IMPL, GOOD_IMPL, GOOD_TEST, setup, TRIVIAL_TEST, write } from "./support/pipeline.js";

const INTERFACE = [{ path: "slug.js", exports: ["slugify"] }];
const SCEN_ALL = "slugify-text/punctuation-and-case, slugify-text/surrounding-separators";
const MISSING_DEP_TEST = GOOD_TEST.replace(`require("../slug.js")`, `require("left-pad-that-does-not-exist")`);

interface Call { role: string; cwd: string; denyRead?: string[]; prompt: string }

/** Fake harnesses: the tester and the coder run side by side, each writing only where its working directory is. */
function fakes(script: {
  tester?: (n: number, cwd: string, calls: Call[]) => Promise<void> | void;
  coder?: (n: number, cwd: string, calls: Call[]) => Promise<void> | void;
  canDenyRead?: boolean;
  judge?: string;
}) {
  const calls: Call[] = [];
  const count = { tester: 0, coder: 0 };
  const reply = (req: StepRequest, output = ""): StepResult => ({ ok: true, output, exitCode: 0, timedOut: false, sessionRef: { harness: "claude", sessionId: `${req.role}${calls.length}` }, costUsd: 0, durationMs: 1, harnessVersion: "stub" });
  const adapter = (name: "claude" | "codex"): HarnessAdapter => ({
    name,
    version: async () => "stub",
    ...(script.canDenyRead === false ? {} : { canDenyRead: async () => true }),
    run: async (req) => {
      calls.push({ role: req.role, cwd: req.cwd, denyRead: req.denyRead, prompt: req.prompt });
      if (req.prompt.startsWith("PHASE: JUDGE")) return reply(req, script.judge ?? CODE_AT_FAULT);
      if (req.role === "reviewer" && !req.prompt.startsWith("PHASE: SUPERSEDE")) return reply(req, APPROVE);
      if (req.role === "coder") await script.coder?.(++count.coder, req.cwd, calls);
      else if (req.role === "tester" || req.prompt.startsWith("PHASE: VERIFY")) await script.tester?.(++count.tester, req.cwd, calls);
      return reply(req);
    },
  });
  return { calls, coder: { adapter: adapter("codex"), model: "gpt-6.2-sol" }, reviewer: { adapter: adapter("claude"), model: "sonnet" } };
}

let current: Awaited<ReturnType<typeof setup>> | undefined;

async function build(script: Parameters<typeof fakes>[0], options: { interface?: typeof INTERFACE | []; maxRetries?: number; signal?: AbortSignal; maxElapsedMs?: number; prepare?: (ws: string) => Promise<void>; commands?: { name: string; command: string }[] } = {}) {
  const t = await setup({}, undefined, options.commands);
  await options.prepare?.(t.ws.path);
  current = t;
  const f = fakes(script);
  const task = { ...t.plan.tasks[0]!, interface: options.interface ?? INTERFACE };
  const outcome = await runTask({
    store: t.store, runId: t.runId, workspace: t.ws, plan: t.plan, task, coder: f.coder, reviewer: f.reviewer,
    budgets: BudgetsSchema.parse({ maxRetriesPerTask: options.maxRetries ?? 2, ...(options.maxElapsedMs ? { maxElapsedMs: options.maxElapsedMs } : {}) }), log: t.log, evidenceDir: runFiles(t.store, t.runId).evidence, signal: options.signal,
  }).then((o) => ({ outcome: o as { status: string }, error: undefined as unknown }), (error: unknown) => ({ outcome: undefined, error }));
  return { ...t, ...f, ...outcome, gate: (name: string) => t.log.read().filter((e) => e.gate === name) };
}

const wrote = (cwd: string, rel: string) => existsSync(join(cwd, rel));

describe("building a task in parallel", () => {
  // scenario: a-task-with-an-interface-builds-its-tests-and-code-in-parallel/interface-declared
  // scenario: a-task-with-an-interface-builds-its-tests-and-code-in-parallel/read-boundary-applied
  it("starts the tester and the coder from the same commit, each in a tree the other cannot read", async () => {
    const seen: { coder?: string; tester?: string } = {};
    const r = await build({
      tester: (_n, cwd) => { seen.tester = readFileSync(join(cwd, "README.md"), "utf8"); write(cwd, "test/slug.test.js", GOOD_TEST); },
      coder: (_n, cwd) => { seen.coder = readFileSync(join(cwd, "README.md"), "utf8"); write(cwd, "slug.js", GOOD_IMPL); },
    });
    expect(r.outcome?.status).toBe("done");
    const tester = r.calls.find((c) => c.role === "tester" || c.prompt.startsWith("PHASE: VERIFY"))!;
    const coder = r.calls.find((c) => c.role === "coder")!;
    expect(coder.cwd).toBe(r.ws.path);
    expect(tester.cwd).not.toBe(r.ws.path);
    expect(dirname(tester.cwd).startsWith(r.ws.path)).toBe(false);
    expect(seen.tester).toBe(seen.coder);
    // each is refused the other's tree: the coder the tester's, the tester the run worktree's folder and the git directory
    expect(coder.denyRead).toHaveLength(1);
    expect(coder.denyRead![0]!.endsWith(basename(tester.cwd))).toBe(true); // the tester's folder, as a real path
    expect(tester.denyRead).toContain(realpathSync(dirname(r.ws.path)));
    expect(tester.denyRead!.some((d) => d.endsWith(".git"))).toBe(true);
    expect(r.gate("parallel").map((e) => e.data)).toEqual([{ mode: "parallel" }]);
  });

  // scenario: parallel-work-is-merged-and-checked-before-it-is-accepted/tests-pass-on-the-starting-commit
  it("checks the tests against the starting commit while the coder is still working", async () => {
    let redSeenWhileCoding = false;
    const r = await build({
      tester: (_n, cwd) => write(cwd, "test/slug.test.js", GOOD_TEST),
      coder: async (_n, cwd, _calls) => {
        for (let i = 0; i < 100 && current!.gates("red").length === 0; i++) await new Promise((res) => setTimeout(res, 50));
        redSeenWhileCoding = current!.gates("red").length > 0;
        write(cwd, "slug.js", GOOD_IMPL);
      },
    });
    expect(r.outcome?.status).toBe("done");
    expect(redSeenWhileCoding).toBe(true);
    expect(r.gate("red").map((e) => e.ok)).toEqual([true]);
  });

  // scenario: parallel-work-is-merged-and-checked-before-it-is-accepted/merged-tree-is-green
  it("copies the tests into the run's worktree and removes the tester's folder", async () => {
    const r = await build({
      tester: (_n, cwd) => write(cwd, "test/slug.test.js", GOOD_TEST),
      coder: (_n, cwd) => write(cwd, "slug.js", GOOD_IMPL),
    });
    expect(r.outcome?.status).toBe("done");
    expect(wrote(r.ws.path, "test/slug.test.js")).toBe(true);
    expect(wrote(r.ws.path, "slug.js")).toBe(true);
    const tester = r.calls.find((c) => c.role === "tester" || c.prompt.startsWith("PHASE: VERIFY"))!;
    expect(existsSync(tester.cwd)).toBe(false);
    expect(r.gate("parallel-merge").map((e) => e.ok)).toEqual([true]);
  });

  // scenario: only-the-tester-creates-updates-or-deletes-tests/new-test-file-removed
  it("removes a test file the coder adds beside the tester's", async () => {
    const r = await build({
      tester: (_n, cwd) => write(cwd, "test/slug.test.js", GOOD_TEST),
      coder: (_n, cwd) => { write(cwd, "slug.js", GOOD_IMPL); write(cwd, "test/mine.test.js", GOOD_TEST); },
    });
    expect(r.outcome?.status).toBe("done");
    expect(wrote(r.ws.path, "test/mine.test.js")).toBe(false);
    expect(wrote(r.ws.path, "test/slug.test.js")).toBe(true);
  });

  // scenario: a-failed-check-is-judged-before-it-is-sent-on/cannot-tell
  it("keeps both sides' work when a judgement stops the task for a person", async () => {
    // The fake reviewer's judgement is scripted to "unsure" by the harness wrapper below.
    const r = await build({
      tester: (_n, cwd) => write(cwd, "test/slug.test.js", GOOD_TEST),
      coder: (_n, cwd) => write(cwd, "slug.js", BAD_IMPL),
      judge: JSON.stringify({ fault: "unsure", note: "", why: "stub" }),
    });
    expect(r.outcome?.status).toBe("stopped");
    expect(wrote(r.ws.path, "slug.js")).toBe(true);
    expect(wrote(r.ws.path, "test/slug.test.js")).toBe(true);
    expect(r.run()).toMatchObject({ state: "awaiting_human", judgement: { taskId: "1.1" } });
  });

  // scenario: parallel-work-is-merged-and-checked-before-it-is-accepted/declared-export-missing
  it("sends the coder back when the declared file or name is missing, before anything is merged", async () => {
    const r = await build({
      tester: (_n, cwd) => write(cwd, "test/slug.test.js", GOOD_TEST),
      coder: (n, cwd) => write(cwd, n === 1 ? "other.js" : "slug.js", GOOD_IMPL),
    });
    expect(r.outcome?.status).toBe("done");
    expect(r.gate("interface").map((e) => e.ok)).toEqual([false, true]);
  });

  // scenario: parallel-work-is-merged-and-checked-before-it-is-accepted/merged-tests-fail
  it("returns a failure on the merged tree to the coder", async () => {
    const r = await build({
      tester: (_n, cwd) => write(cwd, "test/slug.test.js", GOOD_TEST),
      coder: (n, cwd) => write(cwd, "slug.js", n === 1 ? BAD_IMPL : GOOD_IMPL),
    });
    expect(r.outcome?.status).toBe("done");
    expect(r.gate("verification").map((e) => e.ok)).toEqual([false, true]);
    expect(r.calls.filter((c) => c.role === "coder")).toHaveLength(2);
  });

  // scenario: parallel-work-is-merged-and-checked-before-it-is-accepted/merge-touches-the-same-path
  it("lets the tester's file win when the coder wrote the same path", async () => {
    const r = await build({
      tester: (_n, cwd) => write(cwd, "test/slug.test.js", GOOD_TEST),
      coder: (_n, cwd) => { write(cwd, "slug.js", GOOD_IMPL); write(cwd, "test/slug.test.js", "// the coder's own version\n"); },
    });
    expect(r.outcome?.status).toBe("done");
    expect(readFileSync(join(r.ws.path, "test/slug.test.js"), "utf8")).toBe(GOOD_TEST);
    expect(String(r.gate("parallel-merge")[0]!.data?.overwritten)).toContain("test/slug.test.js");
  });

  // scenario: parallel-work-is-merged-and-checked-before-it-is-accepted/red-and-green-failures-share-the-retry-limit
  it("counts a red failure and a green failure against the same limit", async () => {
    const r = await build({
      tester: (n, cwd) => write(cwd, "test/slug.test.js", n === 1 ? TRIVIAL_TEST : GOOD_TEST),
      coder: (_n, cwd) => write(cwd, "slug.js", BAD_IMPL),
    }, { maxRetries: 1 });
    expect(r.outcome?.status).not.toBe("done");
    expect(r.gate("red").map((e) => e.ok)).toEqual([false, true]);
    expect(r.gate("verification").map((e) => e.ok)).toEqual([false]);
  });

  // scenario: parallel-work-is-merged-and-checked-before-it-is-accepted/unrelated-missing-dependency
  it("stops for a person when a module the interface does not name is missing", async () => {
    const r = await build({
      tester: (_n, cwd) => write(cwd, "test/slug.test.js", MISSING_DEP_TEST),
      coder: (_n, cwd) => write(cwd, "slug.js", GOOD_IMPL),
    });
    expect(r.outcome?.status).toBe("stopped");
    expect(r.calls.filter((c) => c.role === "tester" || c.prompt.startsWith("PHASE: VERIFY"))).toHaveLength(1);
    expect(r.store.load(r.runId).state).toBe("awaiting_human");
    expect(wrote(r.ws.path, "slug.js")).toBe(false);
  });

  // scenario: acceptance-tests-claim-every-covered-scenario/covered-scenario-missed-in-a-parallel-task
  it("returns a missing scenario claim to the tester while the coder continues", async () => {
    const r = await build({
      tester: (n, cwd) => write(cwd, "test/slug.test.js", n === 1 ? GOOD_TEST.replace(/scenario:.*/, "scenario: slugify-text/punctuation-and-case") : GOOD_TEST),
      coder: (_n, cwd) => write(cwd, "slug.js", GOOD_IMPL),
    });
    expect(r.outcome?.status).toBe("done");
    expect(r.calls.filter((c) => c.role === "coder")).toHaveLength(1);
    expect(r.calls.filter((c) => c.role === "tester" || c.prompt.startsWith("PHASE: VERIFY"))).toHaveLength(2);
  });

  it("reports a budget stop, not the abort it causes, when the coder's time runs out during the tester's red check", async () => {
    const r = await build({
      tester: (_n, cwd) => write(cwd, "test/slug.test.js", GOOD_TEST),
      coder: async (_n, cwd) => {
        write(cwd, "slug.js", GOOD_IMPL);
        await new Promise((res) => setTimeout(res, 1000)); // the tester is in its red check by now
        const run = current!.store.load(current!.runId);
        current!.store.save({ ...run, createdAt: new Date(new Date(run.createdAt).getTime() - 3_600_000).toISOString() });
      },
    }, { maxElapsedMs: 60_000, commands: [{ name: "test", command: "sleep 3; node --test" }] });

    expect(r.error).toBeUndefined();
    expect(r.outcome).toMatchObject({ status: "stopped", reason: expect.stringContaining("time budget exhausted") });
  });

  it("fails for a changed plan even when the tester's budget stop came first", async () => {
    const age = () => {
      const run = current!.store.load(current!.runId);
      current!.store.save({ ...run, createdAt: new Date(new Date(run.createdAt).getTime() - 3_600_000).toISOString() });
    };
    const r = await build({
      tester: async (_n, cwd, calls) => {
        write(cwd, "test/slug.test.js", GOOD_TEST);
        // the time runs out only once the coder's step is under way
        for (let i = 0; i < 100 && !calls.some((c) => c.role === "coder"); i++) await new Promise((res) => setTimeout(res, 20));
        age();
      },
      coder: async (_n, cwd) => {
        await new Promise((res) => setTimeout(res, 500)); // the tester has stopped the run by now
        const tasks = join(changeDir(cwd, current!.change), "tasks.md");
        writeFileSync(tasks, `${readFileSync(tasks, "utf8")}- [ ] 9.9 Something nobody approved\n`);
      },
    }, { maxElapsedMs: 60_000 });

    expect(r.error).toBeUndefined();
    expect(r.store.load(r.runId)).toMatchObject({ state: "failed", reason: expect.stringContaining("modified the approved plan") });
  });

  // scenario: parallel-work-is-merged-and-checked-before-it-is-accepted/task-stops-while-both-roles-are-working
  it("on stop restores the worktree and removes the tester's folder", async () => {
    const controller = new AbortController();
    const r = await build({
      tester: (_n, cwd) => write(cwd, "test/slug.test.js", GOOD_TEST),
      coder: async (_n, cwd, calls) => {
        write(cwd, "slug.js", GOOD_IMPL);
        // stop only once the tester has started too, so both roles are working when the task stops
        for (let i = 0; i < 100 && !calls.some((c) => c.role === "tester" || c.prompt.startsWith("PHASE: VERIFY")); i++) await new Promise((res) => setTimeout(res, 20));
        controller.abort();
      },
    }, { signal: controller.signal });
    expect(r.error).toBeDefined();
    expect(wrote(r.ws.path, "slug.js")).toBe(false);
    const tester = r.calls.find((c) => c.role === "tester" || c.prompt.startsWith("PHASE: VERIFY"))!;
    expect(existsSync(tester.cwd)).toBe(false);
  });

  // scenario: a-task-with-an-interface-builds-its-tests-and-code-in-parallel/read-boundary-cannot-be-applied
  it("builds in sequence, and says why, when a harness cannot restrict reads", async () => {
    const r = await build({
      canDenyRead: false,
      tester: (_n, cwd) => write(cwd, "test/slug.test.js", GOOD_TEST),
      coder: (_n, cwd) => write(cwd, "slug.js", GOOD_IMPL),
    });
    expect(r.outcome?.status).toBe("done");
    expect(r.calls.every((c) => c.cwd === r.ws.path && !c.denyRead)).toBe(true);
    expect(String((r.gate("parallel")[0]!.data as { reason: string }).reason)).toContain("cannot restrict reads");
  });

  // scenario: a-task-with-an-interface-builds-its-tests-and-code-in-parallel/no-interface-declared
  it("builds a task with no declared interface in sequence", async () => {
    const r = await build({
      tester: (_n, cwd) => write(cwd, "test/slug.test.js", GOOD_TEST),
      coder: (_n, cwd) => write(cwd, "slug.js", GOOD_IMPL),
    }, { interface: [] });
    expect(r.outcome?.status).toBe("done");
    expect(r.gate("parallel")).toHaveLength(0);
    expect(r.calls.every((c) => c.cwd === r.ws.path)).toBe(true);
  });
});

describe("review findings on the parallel path", () => {
  const EXISTING = "// scenario: slugify-text/punctuation-and-case\nrequire(\"node:test\")(\"existing\", () => {});\n";
  const commitExisting = async (ws: string) => {
    write(ws, "test/existing.test.js", EXISTING);
    write(ws, "README.md", "original\n");
    await sh(ws, ["add", "-A"]);
    await sh(ws, ["commit", "-qm", "existing tests"]);
  };

  // scenario: a-task-with-an-interface-builds-its-tests-and-code-in-parallel/interface-declared
  it("checks the coder's privileges before an attempt that leaves out a declared file is retried", async () => {
    const r = await build({
      tester: (_n, cwd) => write(cwd, "test/slug.test.js", GOOD_TEST),
      coder: (n, cwd) => (n === 1 ? write(cwd, "test/existing.test.js", "// edited by the coder\n") : write(cwd, "slug.js", GOOD_IMPL)),
    }, { prepare: commitExisting });
    expect(r.gate("privilege-coder").map((e) => e.ok)).toContain(false);
    expect(readFileSync(join(r.ws.path, "test/existing.test.js"), "utf8")).toBe(EXISTING);
    expect(r.outcome?.status).toBe("done");
  });

  // scenario: parallel-work-is-merged-and-checked-before-it-is-accepted/declared-export-missing
  it("checks the declared interface again after every later coder step", async () => {
    const renamed = `exports["slug" + "ify"] = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");\n`;
    const r = await build({
      tester: (_n, cwd) => write(cwd, "test/slug.test.js", GOOD_TEST),
      coder: (n, cwd) => write(cwd, "slug.js", n === 1 ? BAD_IMPL : n === 2 ? renamed : GOOD_IMPL),
    });
    expect(r.gate("interface").map((e) => e.ok)).toEqual([true, false, true]);
    expect(r.outcome?.status).toBe("done");
    expect(readFileSync(join(r.ws.path, "slug.js"), "utf8")).toContain("slugify");
  });

  // scenario: parallel-work-is-merged-and-checked-before-it-is-accepted/task-stops-while-both-roles-are-working
  it("restores tracked and untracked files when the retry limit is reached", async () => {
    const r = await build({
      tester: (_n, cwd) => write(cwd, "test/slug.test.js", GOOD_TEST),
      coder: (_n, cwd) => { write(cwd, "other.js", GOOD_IMPL); write(cwd, "README.md", "changed by the coder\n"); },
    }, { maxRetries: 1, prepare: commitExisting });
    expect(r.outcome?.status).toBe("escalated");
    expect(wrote(r.ws.path, "other.js")).toBe(false);
    expect(wrote(r.ws.path, "test/slug.test.js")).toBe(false);
    expect(readFileSync(join(r.ws.path, "README.md"), "utf8")).toBe("original\n");
    expect((await sh(r.ws.path, ["status", "--porcelain"])).trim()).toBe("");
    const tester = r.calls.find((c) => c.role === "tester" || c.prompt.startsWith("PHASE: VERIFY"))!;
    expect(existsSync(tester.cwd)).toBe(false);
  });

  it("restores the worktree when the merged tree keeps failing until the limit", async () => {
    const r = await build({
      tester: (_n, cwd) => write(cwd, "test/slug.test.js", GOOD_TEST),
      coder: (_n, cwd) => write(cwd, "slug.js", BAD_IMPL),
    }, { maxRetries: 1 });
    expect(r.outcome?.status).toBe("escalated");
    expect(wrote(r.ws.path, "slug.js")).toBe(false);
    expect(wrote(r.ws.path, "test/slug.test.js")).toBe(false);
  });

  it("keeps the output of the final verification commands out of the trace", async () => {
    const MARKER = "UNIQUE-MARKER-4821";
    const r = await build({
      tester: (_n, cwd) => write(cwd, "test/slug.test.js", GOOD_TEST),
      coder: (_n, cwd) => { write(cwd, "slug.js", BAD_IMPL); write(cwd, "README.md", `${MARKER}\n`); },
    }, { maxRetries: 1, prepare: async (ws) => { write(ws, "README.md", `${MARKER}\n`); await sh(ws, ["add", "-A"]); await sh(ws, ["commit", "-qm", "readme"]); }, commands: [{ name: "test", command: "cat README.md; node --test" }] });
    expect(r.outcome?.status).toBe("escalated");
    expect(JSON.stringify(r.log.read())).not.toContain(MARKER);
    expect(JSON.stringify(r.store.load(r.runId))).not.toContain(MARKER);
  });

  it("keeps the reviewer's comments out of the trace's escalation reason", async () => {
    const t = await setup();
    const f = fakes({ tester: (_n, cwd) => write(cwd, "test/slug.test.js", GOOD_TEST), coder: (_n, cwd) => write(cwd, "slug.js", GOOD_IMPL) });
    const picky: HarnessAdapter = { ...f.reviewer.adapter, run: async (req) => req.role === "reviewer" && !req.prompt.startsWith("PHASE: SUPERSEDE") && !req.prompt.startsWith("PHASE: VERIFY")
      ? { ok: true, output: JSON.stringify({ approve: false, comments: "REVIEW-SECRET-9931 is in the file", concerns: [] }), exitCode: 0, timedOut: false, sessionRef: null, costUsd: 0, durationMs: 1, harnessVersion: "stub" }
      : f.reviewer.adapter.run(req) };
    await runTask({ store: t.store, runId: t.runId, workspace: t.ws, plan: t.plan, task: { ...t.plan.tasks[0]!, interface: INTERFACE }, coder: f.coder, reviewer: { adapter: picky, model: "m" }, budgets: BudgetsSchema.parse({ maxRetriesPerTask: 1 }), log: t.log, evidenceDir: runFiles(t.store, t.runId).evidence });
    expect(JSON.stringify(t.log.read())).not.toContain("REVIEW-SECRET-9931");
  });

  it("does not read a linked test file when it checks coverage", async () => {
    const outside = mkdtempSync(join(tmpdir(), "outside-"));
    const target = join(outside, "claims.test.js");
    writeFileSync(target, `// scenario: ${SCEN_ALL}\n`);
    try {
      const r = await build({
        tester: (_n, cwd) => { write(cwd, "test/slug.test.js", GOOD_TEST.replace(/scenario:.*/, "scenario: slugify-text/punctuation-and-case")); mkdirSync(join(cwd, "test"), { recursive: true }); symlinkSync(target, join(cwd, "test/other.test.js")); },
        coder: (_n, cwd) => write(cwd, "slug.js", GOOD_IMPL),
      }, { maxRetries: 0 });
      // the second scenario is claimed only by the link's target, which must not count
      expect(r.gate("acceptance-tests-valid").map((e) => e.ok)).toEqual([false]);
      expect(JSON.stringify(r.log.read())).toContain("slugify-text/surrounding-separators");
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("copies the bytes that were validated, not what a pinned command leaves in the export", async () => {
    const swap = "sh -c 'for f in test/*.test.js; do printf \"// scenario: slugify-text/punctuation-and-case, slugify-text/surrounding-separators\\n\" > $f; done; false'";
    const r = await build({
      tester: (_n, cwd) => write(cwd, "test/slug.test.js", GOOD_TEST),
      coder: (_n, cwd) => write(cwd, "slug.js", GOOD_IMPL),
    }, { maxRetries: 0, commands: [{ name: "test", command: swap }] });
    expect(r.outcome?.status).toBe("escalated");
    expect(wrote(r.ws.path, "test/slug.test.js")).toBe(false);
    expect(r.gate("red").map((e) => e.ok)).toEqual([false]);
  });

  it("keeps a failed reviewer call's text out of the trace and the run state", async () => {
    const t = await setup();
    const f = fakes({ tester: (_n, cwd) => write(cwd, "test/slug.test.js", GOOD_TEST), coder: (_n, cwd) => write(cwd, "slug.js", GOOD_IMPL) });
    const broken: HarnessAdapter = { ...f.reviewer.adapter, run: async (req) => req.role === "reviewer" && !req.prompt.startsWith("PHASE: SUPERSEDE") && !req.prompt.startsWith("PHASE: VERIFY")
      ? { ok: false, output: "", exitCode: 1, timedOut: false, error: "REVIEW_CANARY from stderr", sessionRef: null, costUsd: 0, durationMs: 1, harnessVersion: "stub" }
      : f.reviewer.adapter.run(req) };
    await runTask({ store: t.store, runId: t.runId, workspace: t.ws, plan: t.plan, task: { ...t.plan.tasks[0]!, interface: INTERFACE }, coder: f.coder, reviewer: { adapter: broken, model: "m" }, budgets: BudgetsSchema.parse({ maxRetriesPerTask: 1 }), log: t.log, evidenceDir: runFiles(t.store, t.runId).evidence });
    expect(JSON.stringify(t.log.read())).not.toContain("REVIEW_CANARY");
    expect(JSON.stringify(t.store.load(t.runId))).not.toContain("REVIEW_CANARY");
  });

  it("carries the tester's retry count to the stages after the merge", async () => {
    const r = await build({
      tester: (n, cwd) => write(cwd, "test/slug.test.js", n === 1 ? TRIVIAL_TEST : GOOD_TEST),
      coder: (_n, cwd) => write(cwd, "slug.js", GOOD_IMPL),
    });
    expect(r.outcome).toMatchObject({ status: "done", attempts: 2 });
    expect(r.store.load(r.runId).tasks[0]!.attempts).toBe(2);
    expect(r.gate("parallel-merge").map((e) => e.attempt)).toEqual([2]);
    expect(r.gate("verification").map((e) => e.attempt)).toEqual([2]);
    expect(r.calls.filter((c) => c.role === "coder")).toHaveLength(1);
  });

  it("keeps harness error text out of the trace's escalation reason", async () => {
    const t = await setup();
    const f = fakes({ tester: (_n, cwd) => write(cwd, "test/slug.test.js", GOOD_TEST) });
    const failing: HarnessAdapter = { ...f.coder.adapter, run: async () => ({ ok: false, output: "", exitCode: 1, timedOut: false, error: "SECRET-TOKEN-VALUE in stderr", sessionRef: null, costUsd: 0, durationMs: 1, harnessVersion: "stub" }) };
    await runTask({ store: t.store, runId: t.runId, workspace: t.ws, plan: t.plan, task: { ...t.plan.tasks[0]!, interface: INTERFACE }, coder: { adapter: failing, model: "m" }, reviewer: f.reviewer, budgets: BudgetsSchema.parse({ maxRetriesPerTask: 1 }), log: t.log, evidenceDir: runFiles(t.store, t.runId).evidence });
    expect(JSON.stringify(t.log.read())).not.toContain("SECRET-TOKEN-VALUE");
  });

  // scenario: parallel-work-is-merged-and-checked-before-it-is-accepted/merge-touches-the-same-path
  it("replaces a path the coder linked elsewhere without touching the link's target", async () => {
    const outside = mkdtempSync(join(tmpdir(), "victim-"));
    const victim = join(outside, `victim-${process.pid}.txt`);
    writeFileSync(victim, "do not touch\n");
    try {
      const r = await build({
        tester: (_n, cwd) => write(cwd, "test/slug.test.js", GOOD_TEST),
        coder: (_n, cwd) => { write(cwd, "slug.js", GOOD_IMPL); mkdirSync(join(cwd, "test"), { recursive: true }); symlinkSync(victim, join(cwd, "test/slug.test.js")); },
      });
      expect(r.outcome?.status).toBe("done");
      expect(readFileSync(victim, "utf8")).toBe("do not touch\n");
      expect(lstatSync(join(r.ws.path, "test/slug.test.js")).isSymbolicLink()).toBe(false);
      expect(readFileSync(join(r.ws.path, "test/slug.test.js"), "utf8")).toBe(GOOD_TEST);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("sends the tester back when it leaves a test file that is a link", async () => {
    const r = await build({
      tester: (n, cwd) => { if (n === 1) { mkdirSync(join(cwd, "test"), { recursive: true }); symlinkSync("/etc/hostname", join(cwd, "test/slug.test.js")); } else { rmSync(join(cwd, "test/slug.test.js"), { force: true }); write(cwd, "test/slug.test.js", GOOD_TEST); } },
      coder: (_n, cwd) => write(cwd, "slug.js", GOOD_IMPL),
    });
    expect(r.outcome?.status).toBe("done");
    expect(r.gate("acceptance-tests-valid").map((e) => e.ok)).toEqual([false, true]);
  });
});

describe("the read boundary reaches the harness invocation", () => {
  const home = () => realpathSync(mkdtempSync(join(tmpdir(), "boundary-home-")));
  const base = (over: Partial<StepRequest> = {}): StepRequest => ({ role: "coder", prompt: "go", system: "s", cwd: home(), model: "m", privilege: "workspace-write", ...over });

  it("passes Claude Code the deny rule and the sandbox rule, and nothing when no boundary is asked for", async () => {
    const stub = claudeStub();
    await new ClaudeAdapter({ bin: stub.bin, parentEnv: { PATH: process.env.PATH }, home: "/h" }).run(base({ denyRead: ["/data/other"] }));
    await new ClaudeAdapter({ bin: stub.bin, parentEnv: { PATH: process.env.PATH }, home: "/h" }).run(base());
    const [withBoundary, without] = stub.calls().map((c) => c.args);
    expect(withBoundary![withBoundary!.indexOf("--disallowedTools") + 1]).toBe("Read(//data/other/**)");
    expect(JSON.parse(withBoundary![withBoundary!.indexOf("--settings") + 1]!).sandbox.filesystem.denyRead).toEqual(["/data/other"]);
    expect(without).not.toContain("--disallowedTools");
  });

  it("runs Codex under a profile in place of a sandbox mode, and removes the profile after the step", async () => {
    const stub = codexStub();
    const codexDir = home();
    await new CodexAdapter({ bin: stub.bin, parentEnv: { PATH: process.env.PATH }, home: codexDir }).run(base({ denyRead: ["/data/other"] }));
    await new CodexAdapter({ bin: stub.bin, parentEnv: { PATH: process.env.PATH }, home: codexDir }).run(base());
    const [withBoundary, without] = stub.calls().map((c) => c.args);
    expect(withBoundary).toContain("--profile");
    expect(withBoundary).not.toContain("--sandbox");
    expect(without).toContain("--sandbox");
    expect(existsSync(join(codexDir, ".codex")) ? readdirSync(join(codexDir, ".codex")).filter((f) => f.startsWith("factory-")) : []).toEqual([]);
  });
});

describe("the interface check", () => {
  it("accepts a file that has every declared name and names each problem otherwise", () => {
    const dir = join(process.cwd(), "test", "fixtures");
    expect(interfaceProblems(dir, [{ path: "no-such-file.js", exports: ["a"] }])).toEqual(["the declared interface file no-such-file.js does not exist"]);
  });
});

describe("the interface check and unusual names", () => {
  it("matches a declared name literally", () => {
    const dir = mkdtempSync(join(tmpdir(), "iface-"));
    try {
      write(dir, "a.js", "exports.$el = 1; // a.b\\c\n");
      expect(interfaceProblems(dir, [{ path: "a.js", exports: ["$el", "a.b\\c"] }])).toEqual([]);
      expect(interfaceProblems(dir, [{ path: "a.js", exports: ["a.x\\c", "(el"] }])).toHaveLength(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("telling red from a broken environment", () => {
  const result = (output: string, over: Partial<{ exitCode: number | null; timedOut: boolean }> = {}) => [{ ok: false, name: "test", output, exitCode: 1, timedOut: false, ...over }];
  const iface = [{ path: "src/slug.js", exports: ["slugify"] }];

  // scenario: parallel-work-is-merged-and-checked-before-it-is-accepted/declared-module-absent-at-the-starting-commit
  it("treats the declared module being absent as red", () => {
    expect(classifyRed(result("Error: Cannot find module '../src/slug.js'"), iface).kind).toBe("red");
    expect(classifyRed(result("Error: Cannot find module './slug'"), iface).kind).toBe("red");
    expect(classifyRed(result("ModuleNotFoundError: No module named 'pkg.slug'"), [{ path: "pkg/slug.py", exports: ["slugify"] }]).kind).toBe("red");
  });
  it("keeps the diagnostic's kind: a bare package is never the declared file, even when its name matches", () => {
    expect(classifyRed(result("Error: Cannot find package 'slug' imported from x"), iface).kind).toBe("environment");
    expect(classifyRed(result("Error: Cannot find module 'slug'"), iface).kind).toBe("environment");
    expect(classifyRed(result("Error: Cannot find module '../src/other.js'"), iface).kind).toBe("environment");
  });
  it("treats any other missing module as an environment error", () => {
    expect(classifyRed(result("Error: Cannot find module 'left-pad'"), iface).kind).toBe("environment");
  });
  it("treats a command that cannot start as an environment error", () => {
    expect(classifyRed(result("sh: 1: pytest: not found"), iface).kind).toBe("environment");
  });
  it("treats an ordinary assertion failure as red", () => {
    expect(classifyRed(result("AssertionError: expected 'a' to be 'b'"), iface).kind).toBe("red");
  });
  it("leaves a timeout, a stopped command and a failure that says nothing to a person", () => {
    expect(classifyRed(result("partial output", { timedOut: true }), iface).kind).toBe("environment");
    expect(classifyRed(result("", { timedOut: true }), iface).kind).toBe("environment");
    expect(classifyRed(result("partial", { exitCode: null }), iface).kind).toBe("environment");
    expect(classifyRed(result(""), iface).kind).toBe("environment");
    expect(classifyRed(result("   \n"), iface).kind).toBe("environment");
  });
  it("reads Node's absolute path for a missing ES module relative to the export", () => {
    const root = "/tmp/export-x";
    const esm = (file: string) => `Error [ERR_MODULE_NOT_FOUND]: Cannot find module '${file}' imported from ${root}/test/slug.test.js`;
    expect(classifyRed(result(esm(`${root}/src/slug.js`)), iface, root).kind).toBe("red");
    expect(classifyRed(result(esm("/somewhere/else/src/slug.js")), iface, root).kind).toBe("environment");
    expect(classifyRed(result(esm(`${root}/node_modules/src/slug.js`)), iface, root).kind).toBe("environment");
  });
  it("matches the declared file by its normalized path and exact extension", () => {
    const root = "/tmp/export-x";
    const esm = (file: string) => `Cannot find module '${file}' imported from ${root}/test/a.test.js`;
    expect(classifyRed(result(esm(`${root}/src/slug.js`)), [{ path: "./src/slug.js", exports: ["a"] }], root).kind).toBe("red");
    expect(classifyRed(result(esm(`${root}/src/slug.mjs`)), [{ path: "src/slug.cjs", exports: ["a"] }], root).kind).toBe("environment");
    expect(classifyRed(result(esm(`${root}/src/slug.js`)), [{ path: "src/slug.ts", exports: ["a"] }], root).kind).toBe("red");
    expect(classifyRed(result(esm(`${root}/src/slug.mjs`)), [{ path: "src/slug.mts", exports: ["a"] }], root).kind).toBe("red");
    expect(classifyRed(result("Cannot find module '../src/slug.cjs'"), [{ path: "src/slug.mjs", exports: ["a"] }]).kind).toBe("environment");
  });
  it("still stops for a person when a missing runner is reported next to the declared module", () => {
    const mixed = "Error: Cannot find module '../src/slug.js'\nsh: 1: pytest: not found";
    expect(classifyRed(result(mixed), iface).kind).toBe("environment");
    expect(classifyRed(result(`sh: 1: pytest: not found\n${mixed}`), iface).kind).toBe("environment");
  });
  it("keeps the command's own words out of the reason", () => {
    const r = classifyRed(result("sh: 1: SECRET-VALUE: not found"), iface);
    expect(r.kind === "environment" && r.reason).not.toContain("SECRET-VALUE");
  });
});

describe("matching a root-relative missing module to the declared interface", () => {
  const SLUG = [{ path: "src/slug.ts", exports: ["slugify"] }];
  const made: string[] = [];
  // a throwaway exported copy holding the given files; each copy is removed after its test
  const copyWith = (files: Record<string, string>): string => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "root-relative-")));
    made.push(root);
    for (const [rel, text] of Object.entries(files)) write(root, rel, text);
    return root;
  };
  afterEach(() => {
    for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  // scenario: a-root-relative-missing-module-is-matched-to-the-declared-interface/dynamic-import-of-a-declared-module
  it("counts a dynamic import of a declared module, reported from the root, as red", () => {
    const root = copyWith({ "test/a.test.ts": `await import("./support/global-setup.js");\n` });
    const iface = [{ path: "test/support/global-setup.ts", exports: ["setup"] }];
    expect(classifyRed(failedRun(missingModule("/test/support/global-setup.js", `${root}/test/a.test.ts`)), iface, root).kind).toBe("red");
  });

  // scenario: a-root-relative-missing-module-is-matched-to-the-declared-interface/static-import-reported-by-its-root-relative-path
  it("counts a static import of a declared module, reported from the root, as red", () => {
    const root = copyWith({ "test/a.test.ts": `vi.mock("../src/slug.js", () => ({}));\nimport { slugify } from "../src/slug.js";\n` });
    expect(classifyRed(failedRun(missingModule("/src/slug.js", `${root}/test/a.test.ts`)), SLUG, root).kind).toBe("red");
  });

  // scenario: a-root-relative-missing-module-is-matched-to-the-declared-interface/import-without-an-extension
  it("counts an import written without an extension, reported from the root, as red", () => {
    const root = copyWith({ "test/a.test.ts": `await import("../src/slug");\n` });
    expect(classifyRed(failedRun(missingModule("/src/slug", `${root}/test/a.test.ts`)), SLUG, root).kind).toBe("red");
  });

  // scenario: a-root-relative-missing-module-is-matched-to-the-declared-interface/root-relative-path-not-declared
  it("stops for a person when a root-relative path is not a declared module, though a declared one is red", () => {
    const root = copyWith({ "test/a.test.ts": `await import("../src/slug.js");\nawait import("../src/other.js");\n` });
    const importer = `${root}/test/a.test.ts`;
    expect(classifyRed(failedRun(missingModule("/src/slug.js", importer)), SLUG, root).kind).toBe("red");
    expect(classifyRed(failedRun(missingModule("/src/other.js", importer)), SLUG, root).kind).toBe("environment");
  });

  // scenario: a-root-relative-missing-module-is-matched-to-the-declared-interface/path-on-disk-that-ends-in-a-declared-path
  it("stops for a person when the reported file is elsewhere on disk and only ends in a declared path", () => {
    const root = copyWith({ "test/a.test.ts": `await import("../src/slug.js");\n` });
    const importer = `${root}/test/a.test.ts`;
    expect(classifyRed(failedRun(missingModule("/src/slug.js", importer)), SLUG, root).kind).toBe("red");
    expect(classifyRed(failedRun(missingModule("/home/me/other/src/slug.js", importer)), SLUG, root).kind).toBe("environment");
  });

  // scenario: a-root-relative-missing-module-is-matched-to-the-declared-interface/path-on-disk-that-equals-a-declared-path
  it("stops for a person when the only import is an absolute path equal to a declared path", () => {
    const relative = copyWith({ "test/a.test.ts": `await import("../src/slug.js");\n` });
    const absolute = copyWith({ "test/a.test.ts": `await import("/src/slug.js");\n` });
    expect(classifyRed(failedRun(missingModule("/src/slug.js", `${relative}/test/a.test.ts`)), SLUG, relative).kind).toBe("red");
    expect(classifyRed(failedRun(missingModule("/src/slug.js", `${absolute}/test/a.test.ts`)), SLUG, absolute).kind).toBe("environment");
  });

  // scenario: a-root-relative-missing-module-is-matched-to-the-declared-interface/path-on-disk-that-equals-a-declared-path
  it("does not count a method named import or from as an import, dotted or optional-chained", () => {
    // the only real module import is the absolute one; the rest are calls on an unrelated object
    const root = copyWith({
      "test/a.test.ts": `const loader = { import: (p: string) => p, from: (p: string) => p };\nawait import("/src/slug.js");\nloader.import("../src/slug.js");\nloader?.import("../src/slug.js");\nloader.from("../src/slug.js");\n`,
    });
    expect(classifyRed(failedRun(missingModule("/src/slug.js", `${root}/test/a.test.ts`)), SLUG, root).kind).toBe("environment");
  });

  // scenario: a-root-relative-missing-module-is-matched-to-the-declared-interface/path-on-disk-that-equals-a-declared-path
  it("does not count a method named import that has a comment after its dot", () => {
    for (const call of [`loader./* note */import`, `loader. // note\n  import`, `loader?./* note */ from`]) {
      const root = copyWith({ "test/a.test.ts": `await import("/src/slug.js");\n${call}("../src/slug.js");\n` });
      expect(classifyRed(failedRun(missingModule("/src/slug.js", `${root}/test/a.test.ts`)), SLUG, root).kind).toBe("environment");
    }
  });

  // scenario: a-root-relative-missing-module-is-matched-to-the-declared-interface/path-on-disk-that-equals-a-declared-path
  it("reads comment marks repeated after a dot without backtracking", () => {
    // A pattern that lets one comment run into the next takes exponential time here: minutes, not milliseconds.
    const root = copyWith({ "test/a.test.ts": `await import("/src/slug.js");\n./*${"*//*".repeat(32)}*/x\n` });
    const started = Date.now();
    expect(classifyRed(failedRun(missingModule("/src/slug.js", `${root}/test/a.test.ts`)), SLUG, root).kind).toBe("environment");
    expect(Date.now() - started).toBeLessThan(2000);
  });

  // scenario: a-root-relative-missing-module-is-matched-to-the-declared-interface/path-on-disk-that-equals-a-declared-path
  it("stops for a person when the only real import is absolute and relative syntax appears only in a comment or a string", () => {
    const root = copyWith({
      "test/a.test.ts": `// await import("../src/slug.js");\nconst note = "import('../src/slug.js')";\nawait import("/src/slug.js");\n`,
      "test/b.test.ts": `await import("../src/slug.js");\n`,
    });
    expect(classifyRed(failedRun(missingModule("/src/slug.js", `${root}/test/b.test.ts`)), SLUG, root).kind).toBe("red");
    expect(classifyRed(failedRun(missingModule("/src/slug.js", `${root}/test/a.test.ts`)), SLUG, root).kind).toBe("environment");
  });

  // scenario: a-root-relative-missing-module-is-matched-to-the-declared-interface/file-served-from-outside-the-project-root
  it("stops for a person when the reported path is a file served from outside the project root", () => {
    const root = copyWith({ "test/a.test.ts": `await import("../src/slug.js");\n` });
    const importer = `${root}/test/a.test.ts`;
    expect(classifyRed(failedRun(missingModule("/src/slug.js", importer)), SLUG, root).kind).toBe("red");
    expect(classifyRed(failedRun(missingModule("/@fs/src/slug.js", importer)), SLUG, root).kind).toBe("environment");
  });

  // scenario: a-root-relative-missing-module-is-matched-to-the-declared-interface/test-root-in-a-subfolder
  it("stops for a person when the test root is a subfolder of the copy", () => {
    const root = copyWith({
      "test/a.test.ts": `await import("../src/slug.js");\n`,
      "packages/app/test/a.test.ts": `await import("../src/slug.js");\n`,
    });
    expect(classifyRed(failedRun(missingModule("/src/slug.js", `${root}/test/a.test.ts`)), SLUG, root).kind).toBe("red");
    expect(classifyRed(failedRun(missingModule("/src/slug.js", `${root}/packages/app/test/a.test.ts`)), SLUG, root).kind).toBe("environment");
  });

  // scenario: a-root-relative-missing-module-is-matched-to-the-declared-interface/import-path-built-at-run-time
  it("stops for a person when the importing file reaches the module only through a variable", () => {
    const root = copyWith({
      "test/a.test.ts": `const name = "../src/slug.js";\nawait import(name);\n`,
      "test/b.test.ts": `await import("../src/slug.js");\n`,
    });
    expect(classifyRed(failedRun(missingModule("/src/slug.js", `${root}/test/b.test.ts`)), SLUG, root).kind).toBe("red");
    expect(classifyRed(failedRun(missingModule("/src/slug.js", `${root}/test/a.test.ts`)), SLUG, root).kind).toBe("environment");
  });

  // scenario: a-root-relative-missing-module-is-matched-to-the-declared-interface/import-path-built-at-run-time
  it("stops for a person when the only dynamic import joins a quoted relative path to a variable", () => {
    const root = copyWith({
      "test/a.test.ts": `const tail = "slug.js";\nawait import("../src/" + tail);\n`,
      "test/b.test.ts": `await import("../src/slug.js");\n`,
    });
    expect(classifyRed(failedRun(missingModule("/src/slug.js", `${root}/test/b.test.ts`)), SLUG, root).kind).toBe("red");
    expect(classifyRed(failedRun(missingModule("/src/slug.js", `${root}/test/a.test.ts`)), SLUG, root).kind).toBe("environment");
  });

  // scenario: a-root-relative-missing-module-is-matched-to-the-declared-interface/no-importing-file-in-the-error
  it("stops for a person when the error does not name the file that imported the module", () => {
    const root = copyWith({ "test/a.test.ts": `await import("../src/slug.js");\n` });
    expect(classifyRed(failedRun(missingModule("/src/slug.js", `${root}/test/a.test.ts`)), SLUG, root).kind).toBe("red");
    expect(classifyRed(failedRun(missingModule("/src/slug.js")), SLUG, root).kind).toBe("environment");
  });

  // scenario: a-root-relative-missing-module-is-matched-to-the-declared-interface/importing-file-outside-the-copy-or-unreadable
  it("stops for a person when the importing file does not exist or links outside the copy", () => {
    const root = copyWith({ "test/a.test.ts": `await import("../src/slug.js");\n` });
    const outside = copyWith({ "elsewhere.test.ts": `await import("../src/slug.js");\n` });
    mkdirSync(join(root, "test"), { recursive: true });
    symlinkSync(join(outside, "elsewhere.test.ts"), join(root, "test/linked.test.ts"));
    expect(classifyRed(failedRun(missingModule("/src/slug.js", `${root}/test/a.test.ts`)), SLUG, root).kind).toBe("red");
    expect(classifyRed(failedRun(missingModule("/src/slug.js", `${root}/test/missing.test.ts`)), SLUG, root).kind).toBe("environment");
    expect(classifyRed(failedRun(missingModule("/src/slug.js", `${root}/test/linked.test.ts`)), SLUG, root).kind).toBe("environment");
  });
});

describe("the read boundary given to each harness", () => {
  it("gives Claude Code a deny rule for its file tools and a sandbox rule for the commands it starts", () => {
    const args = claudeDenyReadArgs(["/data/testers/x"]);
    expect(args[0]).toBe("--disallowedTools");
    expect(args[1]).toBe("Read(//data/testers/x/**)");
    const settings = JSON.parse(args[3]!) as { sandbox: { enabled: boolean; filesystem: { denyRead: string[] } } };
    expect(args[2]).toBe("--settings");
    expect(settings.sandbox).toEqual({ enabled: true, filesystem: { denyRead: ["/data/testers/x"] } });
  });

  it("gives Codex a profile file that denies the directories and removes it afterwards", () => {
    const home = mkdtempSync(join(tmpdir(), "codex-home-"));
    try {
      const profile = writeCodexProfile(home, ["/data/worktrees/r"], true);
      const file = join(home, `${profile.name}.config.toml`);
      const text = readFileSync(file, "utf8");
      expect(text).toContain('":root" = "read"');
      expect(text).toContain('"/data/worktrees/r" = "deny"');
      expect(text).toContain('"." = "write"');
      profile.remove();
      expect(existsSync(file)).toBe(false);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it("looks for Codex profiles in CODEX_HOME when set", () => {
    expect(codexHome({ CODEX_HOME: "/x/codex" })).toBe("/x/codex");
  });
});

describe("dependencies linked into the tester's copy", () => {
  it("points a workspace package at the copy, not back at the source", async () => {
    const t = await setup();
    write(t.ws.path, "packages/a/index.js", "module.exports = 1;\n");
    await sh(t.ws.path, ["add", "packages"]);
    await sh(t.ws.path, ["commit", "-qm", "a package"]);
    mkdirSync(join(t.ws.path, "node_modules", "@own"), { recursive: true });
    mkdirSync(join(t.ws.path, "node_modules", "outside"));
    symlinkSync(join("..", "..", "packages", "a"), join(t.ws.path, "node_modules", "@own", "a"));
    write(t.ws.path, "packages/a/index.js", "module.exports = 'uncommitted';\n");
    write(t.ws.path, "packages/a/node_modules/dep/index.js", "module.exports = 2;\n");

    const dest = join(mkdtempSync(join(tmpdir(), "copy-")), "tree");
    await exportTree(t.ws.path, dest);

    expect(realpathSync(join(dest, "node_modules", "@own", "a"))).toBe(realpathSync(join(dest, "packages", "a")));
    expect(readFileSync(join(dest, "node_modules", "@own", "a", "index.js"), "utf8")).toBe("module.exports = 1;\n");
    expect(existsSync(join(dest, "node_modules", "outside"))).toBe(true);
    expect(existsSync(join(dest, "packages", "a", "node_modules", "dep", "index.js"))).toBe(true);
    removeTree(dest);
  });
});

// Text a failed run prints when a module cannot be found. Kept at the foot of the file, away from the assertions.
function missingModule(file: string, importer?: string): string {
  return `Error: Cannot find module '${file}'${importer === undefined ? "" : ` imported from ${importer}`}`;
}

function failedRun(output: string) {
  return [{ ok: false, name: "test", output, exitCode: 1, timedOut: false }];
}
