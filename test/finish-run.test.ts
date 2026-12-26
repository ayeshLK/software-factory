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

// Finishing a run, as the orchestrator does it: removal of worktrees and local branches, the record, refusals,
// refs that keep commits, completion of an interrupted finish, and the watch list. The CLI and the dashboard are not tested here.

import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { main } from "../src/cli.js";
import { FinishRefusedError, finishRun } from "../src/orchestrator/finish.js";
import { acquireRunLock } from "../src/run/lock.js";
import { RunStore } from "../src/run/store.js";
import { RunSchema } from "../src/schemas/run.js";
import { enrolRun } from "../src/watch/registry.js";
import { runFiles } from "../src/trace/paths.js";
import { factoryDir } from "../src/workspace/git.js";
import type { PullRequestClient } from "../src/workspace/ship.js";
import { world, type World } from "./support/e2e.js";
import { put, sh } from "./support/git.js";
import { planFixture } from "./support/workspace.js";

const CLOCK = "2026-02-03T04:05:06.000Z";
const LATER = "2026-02-04T09:00:00.000Z";
const ZERO = "0".repeat(40);
const branchOf = (id: string) => `factory/${id}`;
const merged = () => ({ state: "merged" as const });
const open = () => ({ state: "open" as const });

async function storeOf(w: World): Promise<RunStore> {
  return new RunStore(join(await factoryDir(w.repo), "runs"));
}

/** The worktree paths git lists for a repository. */
async function worktrees(repo: string): Promise<string[]> {
  return (await sh(repo, ["worktree", "list", "--porcelain"]))
    .split("\n")
    .filter((line) => line.startsWith("worktree "))
    .map((line) => line.slice("worktree ".length));
}

async function hasBranch(repo: string, name: string): Promise<boolean> {
  return (await sh(repo, ["branch", "--list", name])) !== "";
}

const clientOf = (w: World): PullRequestClient => w.env().prClient!;

/** A code host that must never be asked: for runs that never opened a pull request. */
const noHost: PullRequestClient = {
  create: async () => {
    throw new Error("no pull request should be opened");
  },
  state: async () => {
    throw new Error("the code host should not be asked");
  },
  facts: async () => {
    throw new Error("the code host should not be asked");
  },
  permission: async () => "write",
  reply: async () => undefined,
};

/** The finish call's dependencies, with a fixed clock so the recorded time is known. */
function depsOf(repo: string, home: string, store: RunStore, prClient: PullRequestClient, at = CLOCK) {
  return { repo, home, store, prClient, clock: () => new Date(at) };
}

/** A pipeline run that reached done and opened its pull request on the stub host. */
async function doneRun(): Promise<{ w: World; store: RunStore; id: string; path: string }> {
  const w = await world();
  expect(await main(["run", "add a slugify helper"], w.env())).toBe(0);
  const store = await storeOf(w);
  const id = store.list().at(-1)!;
  const run = store.load(id);
  expect(run).toMatchObject({ state: "done", pullRequestUrl: "https://example.test/pr/1" });
  w.prState = merged;
  return { w, store, id, path: run.workspace!.path };
}

/** A run that failed before any pull request, with its plan committed so the worktree is clean. */
async function failedRunWithoutPr() {
  const f = await planFixture();
  await sh(f.ws.path, ["add", "-A"]);
  await sh(f.ws.path, ["commit", "-qm", "the approved plan"]);
  f.store.save({ ...f.run(), state: "failed", reason: "stopped by a person" });
  const home = mkdtempSync(join(tmpdir(), "finish-home-"));
  return { ...f, home };
}

/** What a refused finish must leave alone: the run file, the worktree and the branch. */
async function snapshot(store: RunStore, id: string, repo: string) {
  return {
    runJson: readFileSync(join(store.dir(id), "run.json"), "utf8"),
    worktree: existsSync(store.load(id).workspace!.path),
    branch: await hasBranch(repo, branchOf(id)),
  };
}

/** The error a finish call throws, or a failure when it did not throw. */
async function refusal(finish: Promise<unknown>): Promise<Error> {
  try {
    await finish;
  } catch (error) {
    return error as Error;
  }
  throw new Error("the finish was not refused");
}

function trace(store: RunStore, id: string): { type: string; data?: Record<string, unknown> }[] {
  return readFileSync(runFiles(store, id).events, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { type: string; data?: Record<string, unknown> });
}

function watchedRunIds(home: string): string[] {
  const dir = join(home, "watch", "runs");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .map((name) => (JSON.parse(readFileSync(join(dir, name), "utf8")) as { runId: string }).runId);
}

describe("finishing removes a run's worktrees and local branches", () => {
  // scenario: finishing-removes-worktrees-and-local-branches/run-and-archive-worktrees-removed
  it("removes the run's worktree and the archive worktree with both branches, and leaves the run done", async () => {
    const { w, store, id, path } = await doneRun();
    const archive = `${path}-archive`;
    await sh(w.repo, ["worktree", "add", "-q", "-b", `${branchOf(id)}-archive`, archive]);
    expect(await worktrees(w.repo)).toEqual(expect.arrayContaining([path, archive]));

    await finishRun(depsOf(w.repo, w.home, store, clientOf(w)), id, { by: "ayesh", via: "cli" });

    expect(existsSync(path)).toBe(false);
    expect(existsSync(archive)).toBe(false);
    const listed = await worktrees(w.repo);
    expect(listed).not.toContain(path);
    expect(listed).not.toContain(archive);
    expect(await hasBranch(w.repo, branchOf(id))).toBe(false);
    expect(await hasBranch(w.repo, `${branchOf(id)}-archive`)).toBe(false);
    expect(store.load(id).state).toBe("done");
  });

  // scenario: finishing-removes-worktrees-and-local-branches/everything-else-is-kept
  it("leaves a second run, a git stash, the remote branch and every file of the finished run in place", async () => {
    const { w, store, id, path } = await doneRun();
    await sh(path, ["push", "-q", "origin", branchOf(id)]);
    const runDir = store.dir(id);
    const filesBefore = readdirSync(runDir, { recursive: true }).map(String);

    expect(await main(["run", "add a slugify helper"], w.env())).toBe(0);
    const second = store.list().at(-1)!;
    expect(second).not.toBe(id);
    const secondPath = store.load(second).workspace!.path;

    put(w.repo, "README.md", "changed in the stash\n");
    await sh(w.repo, ["stash", "push", "-q", "-m", "keep-me"]);

    await finishRun(depsOf(w.repo, w.home, store, clientOf(w)), id, { by: "ayesh", via: "cli" });

    expect(existsSync(secondPath)).toBe(true);
    expect(await hasBranch(w.repo, branchOf(second))).toBe(true);
    expect(await sh(w.repo, ["stash", "list"])).toContain("keep-me");
    expect(await hasBranch(w.bare, branchOf(id))).toBe(true);
    expect(existsSync(runDir)).toBe(true);
    for (const file of filesBefore) expect(existsSync(join(runDir, file))).toBe(true);
    expect(existsSync(runFiles(store, id).events)).toBe(true);
  });

  // scenario: finishing-removes-worktrees-and-local-branches/worktree-already-deleted-by-hand
  it("finishes a failed run whose worktree directory was already deleted, and removes its branch and stale entry", async () => {
    const f = await failedRunWithoutPr();
    rmSync(f.ws.path, { recursive: true, force: true });
    expect(await worktrees(f.ws.repo)).toContain(f.ws.path); // git still lists the missing folder

    await finishRun(depsOf(f.ws.repo, f.home, f.store, noHost), f.runId, { by: "ayesh", via: "cli" });

    expect(await hasBranch(f.ws.repo, branchOf(f.runId))).toBe(false);
    expect(await worktrees(f.ws.repo)).not.toContain(f.ws.path);
    expect(f.store.load(f.runId).finished?.completedAt).toBeDefined();
  });
});

describe("the finish record", () => {
  // scenario: finish-record/record-of-a-merged-run
  it("records who, when, the CLI, the merged pull request, the branch's last commit, its commits and the change size", async () => {
    const { w, store, id, path } = await doneRun();
    put(path, "notes/first.txt", "first\n");
    await sh(path, ["add", "-A"]);
    await sh(path, ["commit", "-qm", "finish record first"]);
    put(path, "notes/second.txt", "second\nthird\n");
    await sh(path, ["add", "-A"]);
    await sh(path, ["commit", "-qm", "finish record second"]);
    const real = realpathSync(path);
    const tip = await sh(w.repo, ["rev-parse", branchOf(id)]);
    const commits = (await sh(w.repo, ["log", "--reverse", "--format=%H%x1f%s", `main..${branchOf(id)}`]))
      .split("\n")
      .map((line) => {
        const [sha, subject] = line.split("\x1f");
        return { sha: sha!, subject: subject! };
      });
    const numstat = (await sh(w.repo, ["diff", "--numstat", "main", branchOf(id)])).split("\n").filter(Boolean);
    const diff = {
      files: numstat.length,
      insertions: numstat.reduce((sum, line) => sum + Number(line.split("\t")[0]), 0),
      deletions: numstat.reduce((sum, line) => sum + Number(line.split("\t")[1]), 0),
    };

    await finishRun(depsOf(w.repo, w.home, store, clientOf(w)), id, { by: "ayesh", via: "cli" });

    const finished = RunSchema.parse(JSON.parse(readFileSync(join(store.dir(id), "run.json"), "utf8"))).finished!;
    expect(finished).toMatchObject({ by: "ayesh", via: "cli", at: CLOCK, pullRequest: "merged" });
    expect(finished.branches).toEqual([{ name: branchOf(id), commit: tip, ref: `refs/factory/finished/${id}` }]);
    expect(commits.map((c) => c.subject)).toEqual(expect.arrayContaining(["finish record first", "finish record second"]));
    expect(finished.commits).toEqual(commits);
    expect(finished.diff).toEqual(diff);
    expect(finished.removed).toHaveLength(1);
    expect([path, real]).toContain(finished.removed[0]);
    expect(finished.freedBytes).toBeGreaterThan(0);
    expect(finished.completedAt).toBeDefined();
  });

  // scenario: finish-record/run-without-a-pull-request
  it("records the pull request as none for a run that never opened one, and never asks the code host", async () => {
    const f = await failedRunWithoutPr();
    const asked: string[] = [];
    const host: PullRequestClient = {
      create: async () => {
        throw new Error("no pull request should be opened");
      },
      state: async (url: string) => {
        asked.push(url);
        return { state: "unreadable", reason: "the code host was asked" };
      },
      facts: async () => {
        throw new Error("no pull request facts should be read");
      },
      permission: async () => "write",
      reply: async () => undefined,
    };

    await finishRun(depsOf(f.ws.repo, f.home, f.store, host), f.runId, { by: "ayesh", via: "cli" });

    expect(f.store.load(f.runId).finished).toMatchObject({ pullRequest: "none" });
    expect(asked).toEqual([]);
  });

  // scenario: finish-record/traced-as-metadata
  it("adds one run.finished event with the person, source, pull request state, branch count and bytes, and no commit subject or file path", async () => {
    const { w, store, id, path } = await doneRun();
    put(path, "secret-note.txt", "private text\n");
    await sh(path, ["add", "-A"]);
    await sh(path, ["commit", "-qm", "private commit subject"]);

    await finishRun(depsOf(w.repo, w.home, store, clientOf(w)), id, { by: "ayesh", via: "cli" });

    const events = trace(store, id).filter((e) => e.type === "run.finished");
    expect(events).toHaveLength(1);
    const text = JSON.stringify(events[0]);
    expect(text).not.toContain("private commit subject");
    expect(text).not.toContain("secret-note.txt");
    expect(text).not.toContain(path);
    const bytes = store.load(id).finished!.freedBytes;
    expect(Object.values(events[0]!.data ?? {})).toEqual(expect.arrayContaining(["ayesh", "cli", "merged", 1, bytes]));
  });
});

describe("commits stay reachable", () => {
  // scenario: commits-stay-reachable/ref-keeps-unmerged-work
  it("points a ref under refs/factory/finished at the branch's last commit, removes the branch, and names the ref in the record", async () => {
    const f = await failedRunWithoutPr();
    put(f.ws.path, "work.txt", "unmerged work\n");
    await sh(f.ws.path, ["add", "-A"]);
    await sh(f.ws.path, ["commit", "-qm", "unmerged work"]);
    const tip = await sh(f.ws.repo, ["rev-parse", branchOf(f.runId)]);

    await finishRun(depsOf(f.ws.repo, f.home, f.store, noHost), f.runId, { by: "ayesh", via: "cli" });

    expect(await sh(f.ws.repo, ["rev-parse", `refs/factory/finished/${f.runId}`])).toBe(tip);
    expect(await hasBranch(f.ws.repo, branchOf(f.runId))).toBe(false);
    expect(f.store.load(f.runId).finished!.branches).toEqual([
      { name: branchOf(f.runId), commit: tip, ref: `refs/factory/finished/${f.runId}` },
    ]);
  });
});

describe("refusals happen before anything is removed", () => {
  // scenario: refusals-before-anything-is-removed/run-still-in-progress
  for (const state of ["building", "awaiting_human"] as const) {
    it(`refuses a run in ${state}, names the state, and changes nothing`, async () => {
      const f = await failedRunWithoutPr();
      f.store.save({ ...f.store.load(f.runId), state, reason: state === "awaiting_human" ? "waiting" : undefined });
      const before = await snapshot(f.store, f.runId, f.ws.repo);

      const err = await refusal(finishRun(depsOf(f.ws.repo, f.home, f.store, noHost), f.runId, { by: "ayesh", via: "cli" }));

      expect(err).toBeInstanceOf(FinishRefusedError);
      expect(err.message).toContain(state);
      expect(await snapshot(f.store, f.runId, f.ws.repo)).toEqual(before);
    });
  }

  // scenario: refusals-before-anything-is-removed/run-in-use
  it("refuses a done run that a live process is driving, with a message that it is already running", async () => {
    const { w, store, id } = await doneRun();
    const before = await snapshot(store, id, w.repo);
    const release = acquireRunLock(store, id, "dashboard");
    try {
      const err = await refusal(finishRun(depsOf(w.repo, w.home, store, clientOf(w)), id, { by: "ayesh", via: "cli" }));
      expect(err.message).toMatch(/already running/);
      expect(await snapshot(store, id, w.repo)).toEqual(before);
    } finally {
      release();
    }
  });

  // scenario: refusals-before-anything-is-removed/pull-request-open
  for (const discard of [false, true]) {
    it(`refuses a done run whose pull request is open, with the address, even with discard=${discard}`, async () => {
      const { w, store, id } = await doneRun();
      w.prState = open;
      const before = await snapshot(store, id, w.repo);

      const err = await refusal(finishRun(depsOf(w.repo, w.home, store, clientOf(w)), id, { by: "ayesh", via: "cli", discard }));

      expect(err).toBeInstanceOf(FinishRefusedError);
      expect(err.message).toContain("https://example.test/pr/1");
      expect(await snapshot(store, id, w.repo)).toEqual(before);
    });
  }

  // scenario: refusals-before-anything-is-removed/pull-request-state-unreadable
  it("refuses with the reason when the code host cannot say whether the pull request is open", async () => {
    const { w, store, id } = await doneRun();
    w.prState = () => ({ state: "unreadable", reason: "gh: not signed in" });
    const before = await snapshot(store, id, w.repo);

    const err = await refusal(finishRun(depsOf(w.repo, w.home, store, clientOf(w)), id, { by: "ayesh", via: "cli" }));

    expect(err).toBeInstanceOf(FinishRefusedError);
    expect(err.message).toContain("gh: not signed in");
    expect(await snapshot(store, id, w.repo)).toEqual(before);
  });

  // scenario: refusals-before-anything-is-removed/worktree-on-another-branch
  for (const command of [["switch", "--detach"], ["checkout", "-q", "-b", "elsewhere"]]) {
    it(`refuses a run whose worktree was moved by "git ${command.join(" ")}", with the worktree's path`, async () => {
      const { w, store, id, path } = await doneRun();
      await sh(path, command);
      const before = await snapshot(store, id, w.repo);

      const err = await refusal(finishRun(depsOf(w.repo, w.home, store, clientOf(w)), id, { by: "ayesh", via: "cli" }));

      expect(err).toBeInstanceOf(FinishRefusedError);
      expect(err.message).toContain(path);
      expect(await snapshot(store, id, w.repo)).toEqual(before);
    });
  }

  // scenario: refusals-before-anything-is-removed/archive-branch-checked-out-elsewhere
  for (const discard of [false, true]) {
    it(`refuses when the archive branch is checked out in another folder, even with discard=${discard}`, async () => {
      const { w, store, id } = await doneRun();
      const elsewhere = join(realpathSync(mkdtempSync(join(tmpdir(), "elsewhere-"))), "checkout");
      await sh(w.repo, ["worktree", "add", "-q", "-b", `${branchOf(id)}-archive`, elsewhere]);
      const before = await snapshot(store, id, w.repo);

      const err = await refusal(finishRun(depsOf(w.repo, w.home, store, clientOf(w)), id, { by: "ayesh", via: "cli", discard }));

      expect(err).toBeInstanceOf(FinishRefusedError);
      expect(err.message).toContain(elsewhere);
      expect(existsSync(elsewhere)).toBe(true);
      expect(await hasBranch(w.repo, `${branchOf(id)}-archive`)).toBe(true);
      expect(await snapshot(store, id, w.repo)).toEqual(before);
    });
  }

  // scenario: refusals-before-anything-is-removed/branch-checked-out-elsewhere
  it("refuses when the run's branch is checked out in the user's main working tree", async () => {
    const { w, store, id, path } = await doneRun();
    await sh(w.repo, ["worktree", "remove", path]);
    await sh(w.repo, ["checkout", "-q", branchOf(id)]);
    const before = await snapshot(store, id, w.repo);

    const err = await refusal(finishRun(depsOf(w.repo, w.home, store, clientOf(w)), id, { by: "ayesh", via: "cli" }));

    expect(err).toBeInstanceOf(FinishRefusedError);
    expect(err.message).toContain(w.repo);
    expect(await hasBranch(w.repo, branchOf(id))).toBe(true);
    expect(readFileSync(join(store.dir(id), "run.json"), "utf8")).toBe(before.runJson);
  });
});

describe("uncommitted changes are protected, but ignored files are not", () => {
  // scenario: uncommitted-changes-are-protected/ignored-files-do-not-block
  it("finishes a done run whose worktree holds only an ignored node_modules directory, and removes the directory", async () => {
    const { w, store, id, path } = await doneRun();
    put(path, ".gitignore", "node_modules/\n");
    await sh(path, ["add", "-A"]);
    await sh(path, ["commit", "-qm", "ignore dependencies"]);
    put(path, "node_modules/left-pad/index.js", "module.exports = 1;\n");

    await finishRun(depsOf(w.repo, w.home, store, clientOf(w)), id, { by: "ayesh", via: "cli" });

    expect(existsSync(join(path, "node_modules"))).toBe(false);
    expect(existsSync(path)).toBe(false);
    expect(store.load(id).finished?.completedAt).toBeDefined();
  });
});

describe("an interrupted finish can be completed", () => {
  // scenario: an-interrupted-finish-can-be-completed/completed-on-the-second-try
  it("finishes again after the branch deletion failed, keeping the first person, time, commits and change size", async () => {
    const { w, store, id, path } = await doneRun();
    const branch = branchOf(id);
    const flag = join(w.home, "fail-branch-delete");
    const hook = join(w.repo, ".git", "hooks", "reference-transaction");
    mkdirSync(dirname(hook), { recursive: true });
    // While the flag exists, git refuses to delete this run's branch: the removal stops after the worktree is gone.
    writeFileSync(
      hook,
      `#!/bin/sh\n[ "$1" = prepared ] || exit 0\n[ -e "${flag}" ] || exit 0\nwhile read old new ref; do\n  if [ "$ref" = "refs/heads/${branch}" ] && [ "$new" = "${ZERO}" ]; then exit 1; fi\ndone\nexit 0\n`,
    );
    chmodSync(hook, 0o755);
    writeFileSync(flag, "");

    await expect(finishRun(depsOf(w.repo, w.home, store, clientOf(w)), id, { by: "ayesh", via: "cli" })).rejects.toThrow();
    const first = store.load(id).finished!;
    expect(first.completedAt).toBeUndefined();
    expect(existsSync(path)).toBe(false);
    expect(await hasBranch(w.repo, branch)).toBe(true);

    rmSync(flag);
    await finishRun(depsOf(w.repo, w.home, store, clientOf(w), LATER), id, { by: "maria", via: "dashboard" });

    expect(await hasBranch(w.repo, branch)).toBe(false);
    const done = store.load(id).finished!;
    expect(done.completedAt).toBeDefined();
    expect(done).toMatchObject({ by: "ayesh", via: "cli", at: first.at, commits: first.commits, diff: first.diff });
  });

  // scenario: an-interrupted-finish-can-be-completed/plan-archived-after-finishing
  it("removes the archive worktree and branch that archive-plan created after the run was finished, and records both branches", async () => {
    const { w, store, id, path } = await doneRun();
    await finishRun(depsOf(w.repo, w.home, store, clientOf(w)), id, { by: "ayesh", via: "cli" });
    const archive = `${path}-archive`;
    const archiveBranch = `${branchOf(id)}-archive`;
    await sh(w.repo, ["worktree", "add", "-q", "-b", archiveBranch, archive]);
    const archiveCommit = await sh(w.repo, ["rev-parse", archiveBranch]);

    await finishRun(depsOf(w.repo, w.home, store, clientOf(w), LATER), id, { by: "maria", via: "dashboard" });

    expect(existsSync(archive)).toBe(false);
    expect(await worktrees(w.repo)).not.toContain(archive);
    expect(await hasBranch(w.repo, archiveBranch)).toBe(false);
    const finished = store.load(id).finished!;
    expect(finished.branches.map((b) => b.name)).toEqual(expect.arrayContaining([branchOf(id), archiveBranch]));
    const kept = finished.branches.find((b) => b.name === archiveBranch)!;
    expect(kept.commit).toBe(archiveCommit);
    expect(await sh(w.repo, ["rev-parse", kept.ref])).toBe(archiveCommit);
  });
});

describe("a finished run stays closed to the watcher", () => {
  // scenario: a-finished-run-stays-closed/watcher-drops-the-run
  it("takes a finished run off the watch list", async () => {
    const { w, store, id } = await doneRun();
    enrolRun(w.home, w.repo, id);
    expect(watchedRunIds(w.home)).toContain(id);

    await finishRun(depsOf(w.repo, w.home, store, clientOf(w)), id, { by: "ayesh", via: "cli" });

    expect(watchedRunIds(w.home)).not.toContain(id);
    expect(store.load(id).finished?.completedAt).toBeDefined();
  });
});
