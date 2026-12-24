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


import { existsSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { claudeDenyReadArgs, codexHome, writeCodexProfile } from "../src/harness/boundary.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { classifyRed, interfaceProblems } from "../src/pipeline/parallel.js";
import { runTask } from "../src/pipeline/task.js";
import type { HarnessAdapter, StepRequest, StepResult } from "../src/harness/types.js";
import { BudgetsSchema } from "../src/schemas/config.js";
import { runFiles } from "../src/trace/paths.js";
import { APPROVE, BAD_IMPL, GOOD_IMPL, GOOD_TEST, setup, TRIVIAL_TEST, write } from "./support/pipeline.js";

const INTERFACE = [{ path: "slug.js", exports: ["slugify"] }];
const MISSING_DEP_TEST = GOOD_TEST.replace(`require("../slug.js")`, `require("left-pad-that-does-not-exist")`);

interface Call { role: string; cwd: string; denyRead?: string[]; prompt: string }

/** Fake harnesses: the tester and the coder run side by side, each writing only where its working directory is. */
function fakes(script: {
  tester?: (n: number, cwd: string) => void;
  coder?: (n: number, cwd: string, calls: Call[]) => Promise<void> | void;
  canDenyRead?: boolean;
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
      if (req.role === "reviewer" && !req.prompt.startsWith("PHASE: SUPERSEDE")) return reply(req, APPROVE);
      if (req.role === "coder") await script.coder?.(++count.coder, req.cwd, calls);
      else if (req.role === "tester" || req.prompt.startsWith("PHASE: VERIFY")) script.tester?.(++count.tester, req.cwd);
      return reply(req);
    },
  });
  return { calls, coder: { adapter: adapter("codex"), model: "gpt-6.2-sol" }, reviewer: { adapter: adapter("claude"), model: "sonnet" } };
}

let current: Awaited<ReturnType<typeof setup>> | undefined;

async function build(script: Parameters<typeof fakes>[0], options: { interface?: typeof INTERFACE | []; maxRetries?: number; signal?: AbortSignal } = {}) {
  const t = await setup();
  current = t;
  const f = fakes(script);
  const task = { ...t.plan.tasks[0]!, interface: options.interface ?? INTERFACE };
  const outcome = await runTask({
    store: t.store, runId: t.runId, workspace: t.ws, plan: t.plan, task, coder: f.coder, reviewer: f.reviewer,
    budgets: BudgetsSchema.parse({ maxRetriesPerTask: options.maxRetries ?? 2 }), log: t.log, evidenceDir: runFiles(t.store, t.runId).evidence, signal: options.signal,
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

  // scenario: parallel-work-is-merged-and-checked-before-it-is-accepted/task-stops-while-both-roles-are-working
  it("on stop restores the worktree and removes the tester's folder", async () => {
    const controller = new AbortController();
    const r = await build({
      tester: (_n, cwd) => write(cwd, "test/slug.test.js", GOOD_TEST),
      coder: (_n, cwd) => { write(cwd, "slug.js", GOOD_IMPL); controller.abort(); },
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
  // scenario: parallel-work-is-merged-and-checked-before-it-is-accepted/declared-module-absent-at-the-starting-commit
  const out = (output: string) => [{ ok: false, name: "test", output }];
  const iface = [{ path: "src/slug.js", exports: ["slugify"] }];
  it("treats the declared module being absent as red", () => {
    expect(classifyRed(out("Error: Cannot find module '../src/slug.js'"), iface).kind).toBe("red");
    expect(classifyRed(out("ModuleNotFoundError: No module named 'pkg.slug'"), [{ path: "pkg/slug.py", exports: ["slugify"] }]).kind).toBe("red");
  });
  it("treats any other missing module as an environment error", () => {
    expect(classifyRed(out("Error: Cannot find module 'left-pad'"), iface).kind).toBe("environment");
  });
  it("treats a command that cannot start as an environment error", () => {
    expect(classifyRed(out("sh: 1: pytest: not found"), iface).kind).toBe("environment");
  });
  it("treats an ordinary assertion failure as red", () => {
    expect(classifyRed(out("AssertionError: expected 'a' to be 'b'"), iface).kind).toBe("red");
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
