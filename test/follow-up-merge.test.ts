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

// The base merge stage of a follow-up round, on real git conflicts: the base branch moves on the remote, the host
// reports a conflict, and the round is entered with startFollowUp and driven by `resume`. The coder is the codex
// stand-in; the reviewer is the claude stand-in, which resolves when it may write and judges when it is read-only.

import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { main } from "../src/cli.js";
import type { StepRequest, StepResult } from "../src/harness/types.js";
import { coreLayer, type PromptKey } from "../src/prompts/core.js";
import { startFollowUp } from "../src/run/follow-up.js";
import { RunStore } from "../src/run/store.js";
import { EventLog } from "../src/trace/log.js";
import { runFiles } from "../src/trace/paths.js";
import { factoryDir } from "../src/workspace/git.js";
import type { PullRequestClient } from "../src/workspace/ship.js";
import { put, sh } from "./support/git.js";
import { world } from "./support/e2e.js";

const PLAN_FILE = "openspec/changes/add-slugify/design.md";
const MARKERS = /^(<{7}|={7}|>{7})/m;

const read = (cwd: string, rel: string) => readFileSync(join(cwd, rel), "utf8");
const write = (cwd: string, rel: string, text: string) => writeFileSync(join(cwd, rel), text);

interface Agents {
  /** The coder's `n`th step of the round. */
  code?: (n: number, cwd: string) => void;
  /** The reviewer's `n`th step that may write files. */
  resolve?: (n: number, cwd: string) => void;
  /** Return the reason for rejecting, or nothing to approve. */
  review?: (n: number) => string | void;
}

type Phase = "triage" | "resolve" | "code" | "review";

/**
 * A done run whose pull request conflicts with its base. `branch` files are pushed to the pull request first, as a
 * person would; `base` files are then pushed to the base branch on the remote, leaving the local base branch stale.
 */
async function conflicted(files: { branch?: Record<string, string>; base: Record<string, string> }) {
  const w = await world();
  await sh(w.repo, ["push", "-q", "origin", "main"]);
  expect(await main(["run", "add a slugify helper"], w.env())).toBe(0);
  const store = new RunStore(join(await factoryDir(w.repo), "runs"));
  const id = store.list().at(-1)!;
  const run = store.load(id);
  expect(run).toMatchObject({ state: "done", pullRequestUrl: "https://example.test/pr/1" });
  const { branch, path: worktree } = run.workspace!;
  const log = new EventLog(runFiles(store, id).events, id, { factory: "0.0.0" });

  const person = async (on: string, changes: Record<string, string>) => {
    const clone = realpathSync(mkdtempSync(join(tmpdir(), "person-")));
    await sh(clone, ["clone", "-q", "--branch", on, w.bare, "."]);
    await sh(clone, ["config", "user.email", "person@example.com"]);
    await sh(clone, ["config", "user.name", "Person"]);
    for (const [file, text] of Object.entries(changes)) put(clone, file, text);
    await sh(clone, ["add", "-A"]);
    await sh(clone, ["commit", "-qm", `move ${on}`]);
    await sh(clone, ["push", "-q", "origin", on]);
    return sh(clone, ["rev-parse", "HEAD"]);
  };

  if (files.branch) {
    const pushed = await person(branch, files.branch);
    // The run's branch already has this commit, so the sync stage has nothing left to do with it.
    await sh(worktree, ["fetch", "-q", "origin", branch]);
    await sh(worktree, ["merge", "-q", "--ff-only", pushed]);
  }
  const baseHead = await person("main", files.base);

  const head = () => sh(worktree, ["rev-parse", "HEAD"]);
  const pushed = () => sh(w.bare, ["rev-parse", `refs/heads/${branch}`]);
  const headBefore = await head();
  const pushedBefore = await pushed();

  const steps: { phase: Phase; req: StepRequest }[] = [];
  /** HEAD of the run's branch each time the reviewer judged the resolution. */
  const headAtReview: string[] = [];
  const count = (phase: Phase) => steps.filter((s) => s.phase === phase).length;
  const done = (harness: "claude" | "codex", output: string): StepResult => ({ ok: true, output, exitCode: 0, timedOut: false, sessionRef: { harness, sessionId: `round${steps.length}` }, costUsd: 0.01, durationMs: 1, harnessVersion: "stub-1" });

  const round = async (agents: Agents = {}) => {
    const env = w.env();
    const adapters = {
      claude: {
        ...env.adapters!.claude,
        run: async (req: StepRequest) => {
          const phase: Phase = req.system.includes(coreLayer("reviewer.triage" as PromptKey)) ? "triage" : req.privilege === "read-only" ? "review" : "resolve";
          steps.push({ phase, req });
          if (phase === "triage") return done("claude", JSON.stringify({ comments: [] }));
          if (phase === "resolve") {
            agents.resolve?.(count("resolve"), req.cwd);
            return done("claude", "resolved");
          }
          headAtReview.push(await head());
          const rejection = agents.review?.(count("review"));
          return done("claude", JSON.stringify({ approve: !rejection, comments: rejection ?? "", concerns: [] }));
        },
      },
      codex: {
        ...env.adapters!.codex,
        run: async (req: StepRequest) => {
          steps.push({ phase: "code", req });
          agents.code?.(count("code"), req.cwd);
          return done("codex", "resolved");
        },
      },
    };
    const prClient: PullRequestClient = {
      ...env.prClient!,
      facts: async () => ({ state: "open", mergeable: "conflicting", threads: [], reviews: [], comments: [] }),
    };
    startFollowUp(store, id, { maxRounds: 3, log });
    w.clearOutput();
    expect(await main(["resume", id], w.env({ adapters, prClient }))).toBe(0);
    return store.load(id);
  };

  const contains = (ancestor: string) => sh(worktree, ["merge-base", "--is-ancestor", ancestor, "HEAD"]);
  /** The parents of each merge commit the round added. */
  const merges = async () =>
    (await sh(worktree, ["log", "--merges", "--format=%P", `${headBefore}..HEAD`])).split("\n").filter(Boolean).map((l) => l.split(" "));
  const status = () => sh(worktree, ["status", "--porcelain"]);

  /** Fails unless the round ended with the base merged into the run's branch and recorded as its base commit. */
  const expectMerged = async (after: Awaited<ReturnType<typeof round>>) => {
    expect(after.state).toBe("done");
    expect(after.followUp?.active).toBeUndefined();
    await contains(baseHead);
    await contains(headBefore);
    expect(await merges()).toEqual([[headBefore, baseHead]]);
    expect(after.workspace!.baseCommit).toBe(baseHead);
    expect(await status()).toBe("");
  };

  return { w, run, worktree, baseHead, headBefore, pushedBefore, steps, headAtReview, count, head, pushed, merges, status, round, expectMerged };
}

// lib.js is created on both sides, so it conflicts. The base also brings a test that needs its half of the file.
const BASE_LIB = `exports.fromBase = () => "base";\n`;
const BASE_LIB_TEST = `const test = require("node:test");
const assert = require("node:assert");
test("from base", () => { assert.strictEqual(require("../lib.js").fromBase(), "base"); });
`;
const SOURCE_CONFLICT = { base: { "lib.js": BASE_LIB, "test/base.test.js": BASE_LIB_TEST } };

/** Keeps both sides of lib.js. */
const resolveLib = (ours: string) => (cwd: string) => write(cwd, "lib.js", `${ours}${BASE_LIB}`);

describe("a source file that conflicts with the base is resolved by the coder", () => {
  it("scenario: base-conflicts-are-resolved-by-a-merge/source-file-conflict - the branch gets a merge commit of the base", async () => {
    const d = await conflicted(SOURCE_CONFLICT);
    const ours = read(d.worktree, "lib.js");
    let seen = "";

    const after = await d.round({
      code: (_n, cwd) => {
        seen = read(cwd, "lib.js");
        resolveLib(ours)(cwd);
      },
    });

    expect(seen).toMatch(MARKERS); // the coder was given the real conflict
    expect(d.count("code")).toBe(1);
    expect(d.count("review")).toBe(1);
    expect(d.headAtReview).toEqual([d.headBefore]); // reviewed before it was committed
    expect(d.steps.find((s) => s.phase === "review")!.req.prompt).toContain("DESIGN (the plan's design.md):");
    await d.expectMerged(after);
    expect(read(d.worktree, "lib.js")).toBe(`${ours}${BASE_LIB}`);
    expect(read(d.worktree, "test/base.test.js")).toBe(BASE_LIB_TEST);
  });

  it("scenario: base-conflicts-are-resolved-by-a-merge/source-file-conflict - a resolution that fails the pinned commands is not committed", async () => {
    const d = await conflicted(SOURCE_CONFLICT);
    const ours = read(d.worktree, "lib.js");

    const after = await d.round({
      // The first resolution drops the base's side, which the base's own test needs.
      code: (n, cwd) => (n === 1 ? write(cwd, "lib.js", ours) : resolveLib(ours)(cwd)),
    });

    expect(d.count("code")).toBe(2);
    expect(d.count("review")).toBe(1);
    await d.expectMerged(after);
    expect(read(d.worktree, "lib.js")).toContain("fromBase");
  });

  it("scenario: base-conflicts-are-resolved-by-a-merge/source-file-conflict - a resolution the reviewer rejects is not committed", async () => {
    const d = await conflicted(SOURCE_CONFLICT);
    const ours = read(d.worktree, "lib.js");

    const after = await d.round({
      code: (n, cwd) => write(cwd, "lib.js", `${ours}${BASE_LIB}// try ${n}\n`),
      review: (n) => (n === 1 ? "keep the order of the base" : undefined),
    });

    expect(d.count("code")).toBe(2);
    expect(d.headAtReview).toEqual([d.headBefore, d.headBefore]);
    await d.expectMerged(after);
    expect(read(d.worktree, "lib.js")).toContain("// try 2");
  });
});

// test/t1.test.js is created by the run and, differently, on the base.
const BASE_T1 = `const test = require("node:test");
test("from base", () => {});
`;
const resolveT1 = (ours: string) => (cwd: string) => write(cwd, "test/t1.test.js", `${ours}test("from base", () => {});\n`);

describe("a test file that conflicts with the base is resolved by the reviewer", () => {
  it("scenario: base-conflicts-are-resolved-by-a-merge/test-file-conflict - the reviewer resolves it", async () => {
    const d = await conflicted({ base: { "test/t1.test.js": BASE_T1 } });
    const ours = read(d.worktree, "test/t1.test.js");
    let seen = "";

    const after = await d.round({
      resolve: (_n, cwd) => {
        seen = read(cwd, "test/t1.test.js");
        resolveT1(ours)(cwd);
      },
    });

    expect(seen).toMatch(MARKERS);
    expect(d.count("resolve")).toBe(1);
    expect(d.count("review")).toBe(1);
    expect(d.headAtReview).toEqual([d.headBefore]);
    await d.expectMerged(after);
    expect(read(d.worktree, "test/t1.test.js")).toBe(`${ours}test("from base", () => {});\n`);
  });

  it("scenario: base-conflicts-are-resolved-by-a-merge/test-file-conflict - a change to it by the coder is rejected", async () => {
    const d = await conflicted({ base: { "lib.js": BASE_LIB, "test/t1.test.js": BASE_T1 } });
    const oursLib = read(d.worktree, "lib.js");
    const oursTest = read(d.worktree, "test/t1.test.js");

    const after = await d.round({
      code: (n, cwd) => {
        resolveLib(oursLib)(cwd);
        if (n === 1) write(cwd, "test/t1.test.js", `// weakened by the coder\n`);
      },
      resolve: (_n, cwd) => resolveT1(oursTest)(cwd),
    });

    expect(d.count("code")).toBe(2); // the attempt that touched the test failed
    expect(d.count("resolve")).toBeGreaterThanOrEqual(1);
    await d.expectMerged(after);
    expect(read(d.worktree, "test/t1.test.js")).toBe(`${oursTest}test("from base", () => {});\n`);
    expect(read(d.worktree, "lib.js")).toBe(`${oursLib}${BASE_LIB}`);
  });
});

// A text file, so that only the factory's own check can notice markers left in it: no command reads it.
const NOTES_CONFLICT = { branch: { "NOTES.md": "from the branch\n" }, base: { "NOTES.md": "from the base\n" } };
const RESOLVED_NOTES = "from the branch\nfrom the base\n";
const LEFTOVER = "<<<<<<< LEFTOVER\nfrom the branch\n=======\nfrom the base\n>>>>>>> LEFTOVER\n";

describe("conflict markers left behind fail the attempt", () => {
  it("scenario: base-conflicts-are-resolved-by-a-merge/conflict-markers-left-behind - the merge is tried again from the start", async () => {
    const d = await conflicted(NOTES_CONFLICT);
    const seen: string[] = [];

    const after = await d.round({
      code: (n, cwd) => {
        seen.push(read(cwd, "NOTES.md"));
        write(cwd, "NOTES.md", n === 1 ? LEFTOVER : RESOLVED_NOTES);
      },
    });

    expect(d.count("code")).toBe(2);
    expect(seen[1]).toMatch(MARKERS);
    expect(seen[1]).not.toContain("LEFTOVER"); // a fresh merge, not a repair of the half-merged tree
    await d.expectMerged(after);
    expect(read(d.worktree, "NOTES.md")).toBe(RESOLVED_NOTES);
  });

  it("scenario: base-conflicts-are-resolved-by-a-merge/conflict-markers-left-behind - when the retries run out the run waits for a person and nothing is committed", async () => {
    const d = await conflicted(NOTES_CONFLICT);

    const after = await d.round({ code: (_n, cwd) => write(cwd, "NOTES.md", LEFTOVER) });

    expect(after.state).toBe("awaiting_human");
    expect(after.followUp?.active).toBeDefined();
    expect(d.count("code")).toBe(4); // the first attempt and maxRetriesPerTask (3) more
    expect(await d.head()).toBe(d.headBefore);
    expect(await d.pushed()).toBe(d.pushedBefore);
    expect(after.workspace!.baseCommit).toBe(d.run.workspace!.baseCommit);
  });
});

describe("a conflict in the approved plan is left to a person", () => {
  it("scenario: base-conflicts-are-resolved-by-a-merge/plan-conflict - no agent runs and the plan is not edited", async () => {
    const d = await conflicted({ base: { [PLAN_FILE]: "a different design on the base\n", "lib.js": BASE_LIB } });
    const plan = read(d.worktree, PLAN_FILE);

    const after = await d.round();

    expect(after.state).toBe("awaiting_human");
    expect(after.reason).toMatch(/plan/i);
    expect(after.followUp?.active).toBeDefined();
    expect(d.steps).toEqual([]);
    expect(read(d.worktree, PLAN_FILE)).toBe(plan);
    expect(after.approval).toEqual(d.run.approval);
    expect(await d.head()).toBe(d.headBefore);
    expect(await d.pushed()).toBe(d.pushedBefore);
    expect(await d.status()).toBe(""); // no half-finished merge
  });
});
