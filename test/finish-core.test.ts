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

import { existsSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { finishRun, FinishRefusedError, inspectFinish, type FinishDeps } from "../src/orchestrator/finish.js";
import { acquireRunLock, RunBusyError } from "../src/run/lock.js";
import { readEvents } from "../src/trace/events.js";
import { runFiles } from "../src/trace/paths.js";
import { enrolRun, isEnrolled } from "../src/watch/registry.js";
import { createWorkspace } from "../src/workspace/git.js";
import type { PullRequestState } from "../src/workspace/ship.js";
import { put, sh } from "./support/git.js";
import { planFixture } from "./support/workspace.js";

const WHO = { by: "Ada", via: "cli" } as const;

/** A done run with two commits on its branch and, unless `url` is false, a pull request in the given state. */
async function doneRun(state: PullRequestState = { state: "merged" }, url = true) {
  const f = await planFixture();
  const { ws, store, runId } = f;
  await sh(ws.path, ["add", "-A"]);
  await sh(ws.path, ["commit", "-qm", "first"]);
  put(ws.path, "a.txt", "a\n");
  await sh(ws.path, ["add", "-A"]);
  await sh(ws.path, ["commit", "-qm", "second"]);
  store.save({ ...f.run(), state: "done", ...(url ? { pullRequestUrl: "https://example.test/pr/1" } : {}) });
  const asked: string[] = [];
  const home = mkdtempSync(join(tmpdir(), "home-"));
  const deps: FinishDeps = {
    repo: ws.repo, home, store,
    prClient: { state: async (u: string) => (asked.push(u), state) } as unknown as FinishDeps["prClient"],
  };
  const branches = () => sh(ws.repo, ["branch", "--list", "--format=%(refname:short)"]);
  const tip = await sh(ws.path, ["rev-parse", "HEAD"]);
  return { ...f, deps, asked, home, branches, tip, events: () => readEvents(runFiles(store, runId).events) };
}

async function addArchive(f: Awaited<ReturnType<typeof doneRun>>) {
  await sh(f.ws.repo, ["worktree", "add", "-q", "-b", `${f.ws.branch}-archive`, `${f.ws.path}-archive`, "main"]);
}

describe("finishRun", () => {
  // scenario: finish-record/record-of-a-merged-run, finish-record/traced-as-metadata, commits-stay-reachable/ref-keeps-unmerged-work
  // scenario: finishing-removes-worktrees-and-local-branches/run-and-archive-worktrees-removed, a-finished-run-stays-closed/watcher-drops-the-run
  it("removes the worktrees and branches, keeping a record and a ref", async () => {
    const f = await doneRun();
    await addArchive(f);
    enrolRun(f.home, f.ws.repo, f.runId);

    const { run } = await finishRun(f.deps, f.runId, WHO);

    expect(run.state).toBe("done");
    expect(run.finished).toMatchObject({ by: "Ada", via: "cli", pullRequest: "merged" });
    expect(run.finished!.completedAt).toBeDefined();
    expect(run.finished!.commits.map((c) => c.subject)).toEqual(["first", "second"]);
    expect(run.finished!.diff.files).toBeGreaterThan(0);
    expect(run.finished!.freedBytes).toBeGreaterThan(0);
    expect(run.finished!.removed).toEqual([f.ws.path, `${f.ws.path}-archive`]);
    expect(await f.branches()).toBe("main");
    expect(await sh(f.ws.repo, ["rev-parse", `refs/factory/finished/${f.runId}`])).toBe(f.tip);
    expect((await sh(f.ws.repo, ["worktree", "list"])).split("\n")).toHaveLength(1);
    expect(isEnrolled(f.home, f.ws.repo, f.runId)).toBe(false);
    const traced = f.events().filter((e) => e.type === "run.finished");
    expect(traced).toHaveLength(1);
    expect(traced[0]!.data).toEqual({ by: "Ada", via: "cli", pullRequest: "merged", branches: 2, freedBytes: run.finished!.freedBytes });
  });

  // scenario: an-interrupted-finish-can-be-completed/completed-on-the-second-try
  it("completes a finish that stopped before deleting the branch", async () => {
    const f = await doneRun();
    const lock = join(f.ws.repo, ".git", "refs", "heads", `${f.ws.branch}.lock`);
    writeFileSync(lock, "");
    await expect(finishRun(f.deps, f.runId, WHO)).rejects.toThrow();
    const first = f.run().finished!;
    expect(first.completedAt).toBeUndefined();
    expect(existsSync(f.ws.path)).toBe(false);
    expect(await f.branches()).toContain(f.ws.branch);

    rmSync(lock);
    const { run } = await finishRun(f.deps, f.runId, { by: "Grace", via: "dashboard" });
    expect(run.finished).toMatchObject({ by: "Ada", via: "cli", at: first.at, commits: first.commits, diff: first.diff, freedBytes: first.freedBytes });
    expect(run.finished!.completedAt).toBeDefined();
    expect(await f.branches()).toBe("main");
  });

  // scenario: an-interrupted-finish-can-be-completed/completed-on-the-second-try, finish-record/record-of-a-merged-run
  it("counts a worktree removed just before the finish was interrupted", async () => {
    const f = await doneRun();
    const save = f.store.save.bind(f.store);
    const spy = vi.spyOn(f.store, "save").mockImplementation((run) => {
      if (!existsSync(f.ws.path)) throw new Error("interrupted");
      return save(run);
    });
    await expect(finishRun(f.deps, f.runId, WHO)).rejects.toThrow("interrupted");
    spy.mockRestore();
    const pending = f.run().finished!.removing!;
    expect(pending.bytes).toBeGreaterThan(0);

    const { run } = await finishRun(f.deps, f.runId, WHO);
    expect(run.finished!.removed).toEqual([f.ws.path]);
    expect(run.finished!.freedBytes).toBe(pending.bytes);
    expect(run.finished!.removing).toBeUndefined();
    expect(f.events().find((e) => e.type === "run.finished")!.data).toMatchObject({ freedBytes: pending.bytes });
  });

  // scenario: an-interrupted-finish-can-be-completed/plan-archived-after-finishing
  it("removes what archive-plan left since, then reports it is already finished", async () => {
    const f = await doneRun();
    await finishRun(f.deps, f.runId, WHO);
    await addArchive(f);

    const again = await finishRun(f.deps, f.runId, WHO);
    expect(again.alreadyFinished).toBe(false);
    expect(again.run.finished!.branches.map((b) => b.name)).toEqual([f.ws.branch, `${f.ws.branch}-archive`]);
    expect(await f.branches()).toBe("main");
    expect((await finishRun(f.deps, f.runId, WHO)).alreadyFinished).toBe(true);
    expect(f.events().filter((e) => e.type === "run.finished")).toHaveLength(1);
  });

  // scenario: an-interrupted-finish-can-be-completed/already-finished, an-interrupted-finish-can-be-completed/plan-archived-after-finishing
  it("leaves a run branch and worktree made again after finishing", async () => {
    const f = await doneRun();
    const first = (await finishRun(f.deps, f.runId, WHO)).run.finished!;
    await sh(f.ws.repo, ["worktree", "add", "-q", "-b", f.ws.branch, f.ws.path, "main"]);

    expect((await finishRun(f.deps, f.runId, WHO)).alreadyFinished).toBe(true);
    expect(f.run().finished).toEqual(first);

    await addArchive(f);
    const { run } = await finishRun(f.deps, f.runId, WHO);
    expect(existsSync(f.ws.path)).toBe(true);
    expect(await f.branches()).toContain(f.ws.branch);
    expect(await f.branches()).not.toContain(`${f.ws.branch}-archive`);
    expect(run.finished!.branches[0]).toEqual(first.branches[0]);
  });

  // scenario: finishing-removes-worktrees-and-local-branches/everything-else-is-kept, an-interrupted-finish-can-be-completed/plan-archived-after-finishing
  it("still leaves a remade run branch and worktree after an interrupted archive cleanup", async () => {
    const f = await doneRun();
    const first = (await finishRun(f.deps, f.runId, WHO)).run.finished!;
    await sh(f.ws.repo, ["worktree", "add", "-q", "-b", f.ws.branch, f.ws.path, first.branches[0]!.commit]);
    await addArchive(f);
    const lock = join(f.ws.repo, ".git", "refs", "heads", `${f.ws.branch}-archive.lock`);
    writeFileSync(lock, "");
    await expect(finishRun(f.deps, f.runId, WHO)).rejects.toThrow();
    expect(f.run().finished!.completedAt).toBeDefined();

    rmSync(lock);
    await finishRun(f.deps, f.runId, WHO);
    expect(existsSync(f.ws.path)).toBe(true);
    expect(await f.branches()).toContain(f.ws.branch);
    expect(await f.branches()).not.toContain(`${f.ws.branch}-archive`);
  });

  // scenario: finish-record/run-without-a-pull-request, finishing-removes-worktrees-and-local-branches/worktree-already-deleted-by-hand
  it("finishes a run with no pull request whose worktree was deleted by hand", async () => {
    const f = await doneRun({ state: "open" }, false);
    rmSync(f.ws.path, { recursive: true });
    const { run } = await finishRun(f.deps, f.runId, WHO);
    expect(run.finished!.pullRequest).toBe("none");
    expect(f.asked).toEqual([]);
    expect(await f.branches()).toBe("main");
    expect(await sh(f.ws.repo, ["worktree", "list"])).not.toContain(f.ws.path);
  });

  // scenario: finishing-removes-worktrees-and-local-branches/everything-else-is-kept
  it("keeps another run's worktree and branch", async () => {
    const f = await doneRun();
    const other = await createWorkspace(f.ws.repo, "run2");
    await finishRun(f.deps, f.runId, WHO);
    expect(existsSync(other.path)).toBe(true);
    expect(await f.branches()).toContain(other.branch);
  });

  // scenario: refusals-before-anything-is-removed/pull-request-open, refusals-before-anything-is-removed/pull-request-state-unreadable
  it.each([{ state: "open" }, { state: "unreadable", reason: "offline" }] as PullRequestState[])("refuses when the pull request is $state", async (state) => {
    const f = await doneRun(state);
    const before = f.run();
    await expect(finishRun(f.deps, f.runId, { ...WHO, discard: true })).rejects.toThrow(FinishRefusedError);
    expect(f.run()).toEqual(before);
    expect(existsSync(f.ws.path)).toBe(true);
  });

  // scenario: refusals-before-anything-is-removed/run-still-in-progress, refusals-before-anything-is-removed/run-in-use
  it("refuses a run in progress or in use", async () => {
    const f = await doneRun();
    const release = acquireRunLock(f.store, f.runId, "cli");
    await expect(inspectFinish(f.deps, f.runId)).rejects.toThrow(RunBusyError);
    await expect(finishRun(f.deps, f.runId, WHO)).rejects.toThrow("already running");
    release();
    f.store.save({ ...f.run(), state: "building" });
    await expect(finishRun(f.deps, f.runId, WHO)).rejects.toThrow("is building");
    expect(existsSync(f.ws.path)).toBe(true);
  });

  // scenario: refusals-before-anything-is-removed/worktree-on-another-branch, refusals-before-anything-is-removed/branch-checked-out-elsewhere
  // scenario: refusals-before-anything-is-removed/archive-branch-checked-out-elsewhere
  it("refuses when a worktree or branch is not where the factory left it", async () => {
    const f = await doneRun();
    await sh(f.ws.path, ["checkout", "-q", "--detach"]);
    await expect(finishRun(f.deps, f.runId, WHO)).rejects.toThrow(f.ws.path);

    // The same folder, now on another branch, frees the run branch for the main working tree.
    await sh(f.ws.path, ["checkout", "-q", "-b", "other"]);
    await sh(f.ws.repo, ["checkout", "-q", f.ws.branch]);
    await expect(finishRun(f.deps, f.runId, WHO)).rejects.toThrow("is not on");
    await sh(f.ws.repo, ["checkout", "-q", "main"]);
    await sh(f.ws.path, ["checkout", "-q", f.ws.branch]);

    const elsewhere = join(mkdtempSync(join(tmpdir(), "else-")), "wt");
    await sh(f.ws.repo, ["worktree", "add", "-q", "-b", `${f.ws.branch}-archive`, elsewhere, "main"]);
    await expect(finishRun(f.deps, f.runId, { ...WHO, discard: true })).rejects.toThrow(elsewhere);
    expect(existsSync(f.ws.path)).toBe(true);
    expect(f.run().finished).toBeUndefined();
  });

  // scenario: refusals-before-anything-is-removed/archive-branch-checked-out-elsewhere
  it.each([false, true])("refuses a link in place of the archive worktree (discard: %s)", async (discard) => {
    const f = await doneRun();
    const elsewhere = join(mkdtempSync(join(tmpdir(), "else-")), "wt");
    await sh(f.ws.repo, ["worktree", "add", "-q", "-b", `${f.ws.branch}-archive`, elsewhere, "main"]);
    symlinkSync(elsewhere, `${f.ws.path}-archive`);
    const before = f.run();

    await expect(finishRun(f.deps, f.runId, { ...WHO, discard })).rejects.toThrow(realpathSync(elsewhere));
    expect(existsSync(elsewhere)).toBe(true);
    expect(existsSync(f.ws.path)).toBe(true);
    expect(await f.branches()).toContain(`${f.ws.branch}-archive`);
    expect(f.run()).toEqual(before);
  });

  // scenario: finishing-removes-worktrees-and-local-branches/everything-else-is-kept
  it.each([false, true])("refuses while another worktree is nested in the run's (discard: %s)", async (discard) => {
    const f = await doneRun();
    put(f.ws.path, ".gitignore", "nested/\n");
    await sh(f.ws.path, ["add", ".gitignore"]);
    await sh(f.ws.path, ["commit", "-qm", "ignore"]);
    const nested = join(f.ws.path, "nested", "wt");
    await sh(f.ws.repo, ["worktree", "add", "-q", "-b", "unrelated", nested, "main"]);
    put(nested, "work.txt", "uncommitted");
    const before = f.run();

    await expect(finishRun(f.deps, f.runId, { ...WHO, discard })).rejects.toThrow(realpathSync(nested));
    expect(existsSync(join(nested, "work.txt"))).toBe(true);
    expect(await f.branches()).toContain("unrelated");
    expect(await f.branches()).toContain(f.ws.branch);
    expect(await sh(f.ws.repo, ["worktree", "list"])).toContain(realpathSync(f.ws.path));
    expect(f.run()).toEqual(before);
  });

  // scenario: finishing-removes-worktrees-and-local-branches/everything-else-is-kept
  it("refuses a symbolic factory branch, keeping the branch it names", async () => {
    const f = await doneRun();
    await sh(f.ws.repo, ["branch", "unrelated", "main"]);
    await sh(f.ws.repo, ["symbolic-ref", `refs/heads/${f.ws.branch}-archive`, "refs/heads/unrelated"]);

    await expect(finishRun(f.deps, f.runId, WHO)).rejects.toThrow("symbolic ref");
    expect(await f.branches()).toContain("unrelated");
    expect(existsSync(f.ws.path)).toBe(true);
    expect(f.run().finished).toBeUndefined();
  });

  // scenario: uncommitted-changes-are-protected/ignored-files-do-not-block
  it("refuses untracked files without discard, and not ignored ones", async () => {
    const f = await doneRun();
    put(f.ws.path, ".gitignore", "node_modules/\n");
    await sh(f.ws.path, ["add", ".gitignore"]);
    await sh(f.ws.path, ["commit", "-qm", "ignore"]);
    put(f.ws.path, "node_modules/x.js", "x");
    await sh(f.ws.repo, ["config", "status.showUntrackedFiles", "no"]);
    expect((await inspectFinish(f.deps, f.runId)).worktrees[0]!.dirty).toBe(false);

    put(f.ws.path, "new.txt", "n");
    await expect(finishRun(f.deps, f.runId, WHO)).rejects.toThrow("--discard");
    expect(existsSync(join(f.ws.path, "new.txt"))).toBe(true);
    await finishRun(f.deps, f.runId, { ...WHO, discard: true });
    expect(existsSync(f.ws.path)).toBe(false);
  });

  // scenario: commits-stay-reachable/ref-keeps-unmerged-work
  it("removes nothing when the saved ref is symbolic, even to the branch tip", async () => {
    const f = await doneRun();
    await sh(f.ws.repo, ["symbolic-ref", `refs/factory/finished/${f.runId}`, `refs/heads/${f.ws.branch}`]);
    await expect(finishRun(f.deps, f.runId, WHO)).rejects.toThrow("symbolic ref");
    expect(await f.branches()).toContain(f.ws.branch);
    expect(existsSync(f.ws.path)).toBe(true);
    expect(f.run().finished).toBeUndefined();
  });

  // scenario: commits-stay-reachable/ref-keeps-unmerged-work
  it("removes nothing when the ref cannot be created", async () => {
    const f = await doneRun();
    await sh(f.ws.repo, ["update-ref", `refs/factory/finished/${f.runId}/blocker`, f.tip]);
    await expect(finishRun(f.deps, f.runId, WHO)).rejects.toThrow(FinishRefusedError);
    expect(existsSync(f.ws.path)).toBe(true);
    expect(f.run().finished).toBeUndefined();
  });
});
