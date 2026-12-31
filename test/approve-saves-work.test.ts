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

// `approve` restarting a plan task: the uncommitted work it sets aside becomes a snapshot, and when that cannot be
// saved the approval is refused.

import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { main } from "../src/cli.js";
import { handle } from "../src/control-plane/server.js";
import type { StepRequest } from "../src/harness/types.js";
import { RunStore } from "../src/run/store.js";
import { readEvents } from "../src/trace/events.js";
import { EventLog } from "../src/trace/log.js";
import { runFiles } from "../src/trace/paths.js";
import { factoryDir } from "../src/workspace/git.js";
import { CONFIG, world, type World } from "./support/e2e.js";
import { sh } from "./support/git.js";

const storeOf = async (w: World) => new RunStore(join(await factoryDir(w.repo), "runs"));
const porcelain = (dir: string) => sh(dir, ["status", "--porcelain", "--untracked-files=all"]);
const NO_RETRY = { ...CONFIG, budgets: { maxCalls: 60, maxRetriesPerTask: 0 } };

/** A whole run whose task 1.1 (no interface, so built in sequence) stops at its retry limit, keeping its work. */
async function sequentialStop(options: { judge?: string } = {}) {
  const w = await world({ config: NO_RETRY });
  w.script.badCode = () => true;
  if (options.judge) w.script.judge = () => options.judge!;
  const base = w.env().adapters!;
  let attempts = 0;
  /** What the first agent step after `watch()` found in the worktree. */
  let found: string | undefined;
  let watching = false;
  const look = async (req: StepRequest) => {
    if (!watching || found !== undefined) return;
    found = "";
    found = await porcelain(req.cwd);
  };
  const env = () => w.env({
    adapters: {
      claude: { ...base.claude!, run: async (req) => (req.prompt.startsWith("PHASE: VERIFY") && (await look(req)), base.claude!.run(req)) },
      codex: {
        ...base.codex!,
        run: async (req) => {
          writeFileSync(join(req.cwd, `attempt-${++attempts}.txt`), `work of attempt ${attempts}\n`);
          return base.codex!.run(req);
        },
      },
    },
  });
  expect(await main(["run", "add a slugify helper"], env()), w.stderr()).toBe(0);
  const store = await storeOf(w);
  const id = store.list().at(-1)!;
  expect(store.load(id)).toMatchObject({ state: "awaiting_human", resumeTo: "building" });
  const worktree = store.load(id).workspace!.path;
  w.clearOutput();
  return {
    w, env, store, id, worktree,
    run: () => store.load(id),
    watch: () => ((watching = true), (found = undefined)),
    found: () => found,
    approvals: () => readEvents(runFiles(store, id).events).filter((e) => e.type === "approval"),
  };
}

const snapshotFile = async (w: World, id: string, n: number) => join(await factoryDir(w.repo), "snapshots", id, `1.1-${n}.patch`);

/** A clean checkout of `commit` with the patch applied. */
async function applied(repo: string, commit: string, patch: string) {
  const dir = join(mkdtempSync(join(tmpdir(), "checkout-")), "repo");
  await sh(repo, ["clone", "-q", "--no-checkout", repo, dir]);
  await sh(dir, ["checkout", "-q", "--detach", commit]);
  await sh(dir, ["apply", "--whitespace=nowarn", patch]);
  const changed = (await porcelain(dir)).split("\n").filter(Boolean).map((l) => l.trim().split(/\s+/)[1]!).sort();
  return { changed, read: (path: string) => readFileSync(join(dir, path), "utf8") };
}

/** Put a regular file where the snapshots folder belongs, so that no snapshot can be written. */
async function blockSnapshots(w: World): Promise<() => void> {
  const factory = await factoryDir(w.repo);
  mkdirSync(factory, { recursive: true });
  writeFileSync(join(factory, "snapshots"), "in the way\n");
  return () => rmSync(join(factory, "snapshots"));
}

/**
 * Watch one approval of a stop. The work is saved before the decision is recorded, and the trace's `snapshot` event is
 * logged after the decision.
 */
function watchOrder(store: RunStore, id: string, file: string) {
  const events = () => readEvents(runFiles(store, id).events) as { type: string; gate?: string }[];
  const start = events().length;
  let savedAtDecision: boolean | undefined;
  const append = EventLog.prototype.append;
  const spy = vi.spyOn(EventLog.prototype, "append").mockImplementation(function (this: EventLog, event) {
    if (event.type === "approval" && event.gate === "human") savedAtDecision ??= existsSync(file);
    return append.call(this, event);
  });
  return () => {
    spy.mockRestore();
    expect(savedAtDecision).toBe(true);
    const added = events().slice(start);
    const decision = added.findIndex((e) => e.type === "approval" && e.gate === "human");
    const snapshot = added.findIndex((e) => e.type === "snapshot");
    expect(decision).toBeGreaterThanOrEqual(0);
    expect(snapshot).toBeGreaterThan(decision);
  };
}

/** The dashboard's approve request. */
async function dashboardApprove(store: RunStore, id: string) {
  const token = "b".repeat(64);
  const port = 43214;
  const launched: string[] = [];
  const launch = (runId: string) => {
    launched.push(runId);
    return { pid: undefined, exited: new Promise(() => {}), stop() {} };
  };
  const r = (await handle(
    { method: "POST", path: `/api/runs/${id}/approve`, headers: { host: `127.0.0.1:${port}`, authorization: `Bearer ${token}`, origin: `http://127.0.0.1:${port}`, "content-type": "application/json" }, body: JSON.stringify({ name: "Ada" }) } as never,
    { store, token, port, launch } as never,
  )) as unknown as { status: number; body: unknown };
  const text = typeof r.body === "string" ? r.body : Buffer.isBuffer(r.body) ? r.body.toString("utf8") : JSON.stringify(r.body ?? "");
  return { status: r.status, text, launched };
}

describe("approving a stopped sequential task", () => {
  // scenario: approving-saves-the-work-it-sets-aside/sequential-task-approved
  it("saves the work, a person's edits included, names the snapshot and starts from a clean worktree", async () => {
    const t = await sequentialStop();
    writeFileSync(join(t.worktree, "notes-by-hand.txt"), "written while the run waited\n");
    const lib = readFileSync(join(t.worktree, "lib.js"), "utf8");
    const test = readFileSync(join(t.worktree, "test/t1.test.js"), "utf8");
    const head = await sh(t.worktree, ["rev-parse", "HEAD"]);
    t.w.script.badCode = () => false;
    t.watch();
    const file = await snapshotFile(t.w, t.id, 1);
    const checkOrder = watchOrder(t.store, t.id, file);

    expect(await main(["approve", t.id], t.env()), t.w.stderr()).toBe(0);

    checkOrder();
    expect(t.run().snapshots).toEqual([expect.objectContaining({ taskId: "1.1", file, commit: head, files: 4 })]);
    expect(t.w.stdout()).toContain(file);
    expect(t.w.stdout()).not.toContain("git stash");
    expect(await sh(t.worktree, ["stash", "list"])).toBe("");
    expect(t.found()).toBe("");
    const saved = await applied(t.w.repo, head, file);
    expect(saved.changed).toEqual(["attempt-1.txt", "lib.js", "notes-by-hand.txt", "test/t1.test.js"]);
    expect(saved.read("lib.js")).toBe(lib);
    expect(saved.read("test/t1.test.js")).toBe(test);
    expect(saved.read("notes-by-hand.txt")).toBe("written while the run waited\n");
    expect(t.run().state).toBe("done");
  });

  // scenario: approving-saves-the-work-it-sets-aside/sequential-task-approved
  it("leaves a file that an uncommitted ignore rule had hidden from git", async () => {
    const t = await sequentialStop();
    writeFileSync(join(t.worktree, ".gitignore"), "*.log\n", { flag: "a" });
    await sh(t.worktree, ["add", ".gitignore"]);
    await sh(t.worktree, ["commit", "-qm", "ignore logs", "--", ".gitignore"]);
    writeFileSync(join(t.worktree, ".gitignore"), "notes.local\n", { flag: "a" });
    writeFileSync(join(t.worktree, "notes.local"), "mine\n");

    expect((await dashboardApprove(t.store, t.id)).status).toBe(200);

    expect(readFileSync(join(t.worktree, "notes.local"), "utf8")).toBe("mine\n");
  });

  // scenario: approving-saves-the-work-it-sets-aside/approval-refused
  it("refuses while a file that git ignores is staged, since no snapshot would hold it", async () => {
    const t = await sequentialStop();
    writeFileSync(join(t.worktree, ".gitignore"), "draft.local\n", { flag: "a" });
    writeFileSync(join(t.worktree, "draft.local"), "mine\n");
    await sh(t.worktree, ["add", "-f", "draft.local"]);

    const r = await dashboardApprove(t.store, t.id);

    expect(r.status).toBe(409);
    expect(r.text).toContain("draft.local");
    expect(t.run().state).toBe("awaiting_human");
    expect(t.run().snapshots ?? []).toEqual([]);
    expect(readFileSync(join(t.worktree, "draft.local"), "utf8")).toBe("mine\n");
  });

  // scenario: approving-saves-the-work-it-sets-aside/approval-refused
  // A trimmed list loses the leading whitespace of its first name only, so a staged file that is not ignored comes
  // first: the list of staged additions then keeps the space that the list of ignored paths would lose.
  it("refuses while an ignored file whose name starts with a space is staged behind another addition", async () => {
    const t = await sequentialStop();
    const path = " draft.local";
    const other = "\tnotes.txt";
    writeFileSync(join(t.worktree, ".gitignore"), "*.local\n", { flag: "a" });
    writeFileSync(join(t.worktree, path), "mine\n");
    writeFileSync(join(t.worktree, other), "other\n");
    await sh(t.worktree, ["add", "-f", "--", path, other]);
    const approvals = t.approvals();

    const r = await dashboardApprove(t.store, t.id);

    expect(r.status).toBe(409);
    expect(r.text).toContain("draft.local");
    expect(r.launched).toEqual([]);
    expect(t.run().state).toBe("awaiting_human");
    expect(t.run().snapshots ?? []).toEqual([]);
    expect(t.approvals()).toEqual(approvals);
    expect(readFileSync(join(t.worktree, path), "utf8")).toBe("mine\n");
  });

  it("numbers the events of an approval once each", async () => {
    const t = await sequentialStop();

    expect((await dashboardApprove(t.store, t.id)).status).toBe(200);

    const numbers = readEvents(runFiles(t.store, t.id).events).map((e) => e.seq);
    expect(new Set(numbers).size).toBe(numbers.length);
  });

  // scenario: snapshots-are-numbered-local-files/second-stop-of-a-task
  it("numbers the second stop's work 2 and leaves the first snapshot unchanged", async () => {
    const t = await sequentialStop();

    expect(await main(["approve", t.id], t.env()), t.w.stderr()).toBe(0);

    expect(t.run().state).toBe("awaiting_human"); // stopped again
    const first = await snapshotFile(t.w, t.id, 1);
    const bytes = readFileSync(first);
    expect(bytes.toString()).toContain("work of attempt 1");

    expect(await main(["approve", t.id], t.env()), t.w.stderr()).toBe(0);

    const second = await snapshotFile(t.w, t.id, 2);
    expect(t.run().snapshots?.map((s) => s.file)).toEqual([first, second]);
    expect(readFileSync(second, "utf8")).toContain("work of attempt 2");
    expect(readFileSync(second, "utf8")).not.toContain("work of attempt 1");
    expect(readFileSync(first).equals(bytes)).toBe(true);
  });
});

describe("approval is refused when the work cannot be saved", () => {
  // scenario: approving-saves-the-work-it-sets-aside/approval-refused
  it.each(["terminal", "dashboard"])("refuses from the %s, leaving the run and its files as they were", async (from) => {
    const t = await sequentialStop();
    const unblock = await blockSnapshots(t.w);
    const before = t.run();
    const work = await porcelain(t.worktree);
    const lib = readFileSync(join(t.worktree, "lib.js"), "utf8");
    const approvals = t.approvals();

    if (from === "terminal") {
      expect(await main(["approve", t.id], t.env())).not.toBe(0);
      expect(t.w.stderr()).toMatch(/snapshot|sav/i);
    } else {
      const r = await dashboardApprove(t.store, t.id);
      expect(r.status).toBe(409);
      expect(r.text).toMatch(/snapshot|sav/i);
      expect(r.launched).toEqual([]);
    }

    const after = t.run();
    expect(after).toMatchObject({ state: "awaiting_human", resumeTo: "building", reason: before.reason });
    expect(after.tasks).toEqual(before.tasks);
    expect(after.approval).toEqual(before.approval);
    expect(after.snapshots ?? []).toEqual([]);
    expect(t.approvals()).toEqual(approvals);
    expect(await porcelain(t.worktree)).toBe(work);
    expect(readFileSync(join(t.worktree, "lib.js"), "utf8")).toBe(lib);
    expect(await sh(t.worktree, ["stash", "list"])).toBe("");

    // Once the folder can be written, the same approval goes through.
    unblock();
    expect((await dashboardApprove(t.store, t.id)).status).toBe(200);
    expect(t.run().snapshots).toHaveLength(1);
    expect(await porcelain(t.worktree)).toBe("");
  });

  // scenario: approving-saves-the-work-it-sets-aside/approval-refused
  it("leaves an open judgement open", async () => {
    const t = await sequentialStop({ judge: JSON.stringify({ fault: "unsure", note: "", why: "stub" }) });
    const before = t.run();
    expect(before.judgement).toBeDefined();
    await blockSnapshots(t.w);
    const approvals = t.approvals();

    expect(await main(["approve", t.id], t.env())).not.toBe(0);

    expect(t.run().judgement).toEqual(before.judgement);
    expect(t.run()).toMatchObject({ state: "awaiting_human", reason: before.reason });
    expect(t.approvals()).toEqual(approvals);
    expect(existsSync(join(t.worktree, "lib.js"))).toBe(true);
  });
});

describe("approving after a save that failed", () => {
  /**
   * A parallel task whose tests are accepted and whose coder then misses the declared file, at a limit of one attempt,
   * with no snapshot able to be written: the worktree and the tester's folder are both left.
   */
  async function unsavedStop() {
    const w = await world({
      config: NO_RETRY,
      tasks: (text) => text.replace(/^(- \[ \] 1\.1 .*)$/m, "$1 (interface: lib.js exports f1)"),
    });
    const unblock = await blockSnapshots(w);
    const base = w.env().adapters!;
    const env = () => w.env({
      adapters: {
        claude: { ...base.claude!, canDenyRead: async () => true },
        codex: {
          ...base.codex!,
          canDenyRead: async () => true,
          run: async (req) => {
            writeFileSync(join(req.cwd, "other.js"), "exports.other = 1;\n");
            const store = await storeOf(w);
            const events = runFiles(store, store.list().at(-1)!).events;
            const accepted = () => readEvents(events).some((e) => e.type === "gate" && e.gate === "red" && e.ok);
            for (let i = 0; i < 200 && !accepted(); i++) await new Promise((res) => setTimeout(res, 50));
            await new Promise((res) => setTimeout(res, 500));
            return { ok: true, output: "done", exitCode: 0, timedOut: false, sessionRef: null, costUsd: 0, durationMs: 1, harnessVersion: "stub" };
          },
        },
      },
    });
    expect(await main(["run", "add a slugify helper"], env()), w.stderr()).toBe(0);
    const store = await storeOf(w);
    const id = store.list().at(-1)!;
    const run = () => store.load(id);
    expect(run()).toMatchObject({ state: "awaiting_human", unsavedWork: { taskId: "1.1" } });
    const testsDir = run().unsavedWork!.testsDir!;
    const test = readFileSync(join(testsDir, "test/t1.test.js"), "utf8");
    const worktree = run().workspace!.path;
    expect(existsSync(join(worktree, "test/t1.test.js"))).toBe(false); // not merged
    w.clearOutput();
    const approvals = () => readEvents(runFiles(store, id).events).filter((e) => e.type === "approval");
    return { w, env, store, id, run, testsDir, test, worktree, unblock, approvals };
  }

  // scenario: approving-saves-the-work-it-sets-aside/earlier-save-failed
  it("saves one snapshot of the coder's files and the accepted tests, and removes the tester's folder", async () => {
    const t = await unsavedStop();
    const head = await sh(t.worktree, ["rev-parse", "HEAD"]);
    t.unblock();
    const file = await snapshotFile(t.w, t.id, 1);
    const checkOrder = watchOrder(t.store, t.id, file);

    expect((await dashboardApprove(t.store, t.id)).status).toBe(200);

    checkOrder();
    expect(t.run().snapshots).toEqual([expect.objectContaining({ taskId: "1.1", file, commit: head, files: 2 })]);
    const saved = await applied(t.w.repo, head, file);
    expect(saved.changed).toEqual(["other.js", "test/t1.test.js"]);
    expect(saved.read("test/t1.test.js")).toBe(t.test);
    expect(existsSync(t.testsDir)).toBe(false);
    expect(await porcelain(t.worktree)).toBe("");
    expect(await sh(t.worktree, ["stash", "list"])).toBe("");
    expect(t.run().unsavedWork).toBeUndefined();
    t.w.clearOutput();
    expect(await main(["status", t.id], t.env())).toBe(0);
    expect(t.w.stdout()).toContain(file);
    expect(t.w.stdout()).not.toMatch(/not (be )?saved|could not save/i);
  });

  // scenario: approving-saves-the-work-it-sets-aside/approval-refused, approving-saves-the-work-it-sets-aside/earlier-save-failed
  it("refuses while the folder still cannot be written, keeping the tester's folder", async () => {
    const t = await unsavedStop();

    expect(await main(["approve", t.id], t.env())).not.toBe(0);

    expect(t.run()).toMatchObject({ state: "awaiting_human", unsavedWork: { taskId: "1.1" } });
    expect(readFileSync(join(t.testsDir, "test/t1.test.js"), "utf8")).toBe(t.test);
    expect(existsSync(join(t.worktree, "other.js"))).toBe(true);
    expect(await sh(t.worktree, ["stash", "list"])).toBe("");
  });

  // scenario: approving-saves-the-work-it-sets-aside/earlier-save-failed
  // Root reads a folder whatever its mode, so there is nothing to see as root.
  it.skipIf(process.getuid?.() === 0).each([
    ["the tester's folder cannot be opened", (dir: string) => dir],
    ["the folder that holds the tester's folder cannot be entered", (dir: string) => dirname(dir)],
  ])("refuses when %s, and saves everything once it can", async (_name, locked) => {
    const t = await unsavedStop();
    const head = await sh(t.worktree, ["rev-parse", "HEAD"]);
    t.unblock(); // the snapshots folder can be written: only the tester's folder is in the way
    const before = t.run();
    const work = await porcelain(t.worktree);
    const other = readFileSync(join(t.worktree, "other.js"), "utf8");
    const approvals = t.approvals();
    const file = await snapshotFile(t.w, t.id, 1);
    const target = locked(t.testsDir);
    const mode = statSync(target).mode & 0o7777;

    chmodSync(target, 0o000);
    try {
      expect(await main(["approve", t.id], t.env())).not.toBe(0);
      expect(t.w.stderr()).toMatch(/EACCES|EPERM|permission denied|(cannot|could not)( be)? (access|read|open)|not (accessible|readable)/i);

      const r = await dashboardApprove(t.store, t.id);
      expect(r.status).toBe(409);
      expect(r.text).toMatch(/EACCES|EPERM|permission denied|(cannot|could not)( be)? (access|read|open)|not (accessible|readable)/i);
      expect(r.launched).toEqual([]);
    } finally {
      chmodSync(target, mode);
    }

    const after = t.run();
    expect(after).toMatchObject({ state: "awaiting_human", resumeTo: before.resumeTo, reason: before.reason });
    expect(after.unsavedWork).toEqual(before.unsavedWork);
    expect(after.tasks).toEqual(before.tasks);
    expect(after.approval).toEqual(before.approval);
    expect(after.snapshots ?? []).toEqual([]);
    expect(existsSync(file)).toBe(false);
    expect(t.approvals()).toEqual(approvals);
    expect(await porcelain(t.worktree)).toBe(work);
    expect(readFileSync(join(t.worktree, "other.js"), "utf8")).toBe(other);
    expect(readFileSync(join(t.testsDir, "test/t1.test.js"), "utf8")).toBe(t.test);
    expect(await sh(t.worktree, ["stash", "list"])).toBe("");

    // The next attempt finds the accepted tests where they were left.
    expect((await dashboardApprove(t.store, t.id)).status).toBe(200);
    const saved = await applied(t.w.repo, head, file);
    expect(saved.changed).toEqual(["other.js", "test/t1.test.js"]);
    expect(saved.read("test/t1.test.js")).toBe(t.test);
    expect(existsSync(t.testsDir)).toBe(false);
    expect(t.run().unsavedWork).toBeUndefined();
  });

  // scenario: approving-saves-the-work-it-sets-aside/earlier-save-failed
  it("goes on with a message when the tester's folder is gone", async () => {
    const t = await unsavedStop();
    const head = await sh(t.worktree, ["rev-parse", "HEAD"]);
    t.unblock();
    rmSync(t.testsDir, { recursive: true, force: true });

    expect((await dashboardApprove(t.store, t.id)).status).toBe(200);

    const file = await snapshotFile(t.w, t.id, 1);
    expect((await applied(t.w.repo, head, file)).changed).toEqual(["other.js"]);
    expect(t.run().unsavedWork).toBeUndefined();
  });
});

describe("a killed run", () => {
  // scenario: approving-saves-the-work-it-sets-aside/killed-run-resumed
  it("is resumed with a stash and no snapshot, unlike the approval of a later stop", async () => {
    const w = await world({ config: NO_RETRY });
    w.script.badCode = () => true;
    const base = w.env().adapters!;
    const killed = w.env({
      adapters: {
        ...base,
        codex: {
          ...base.codex!,
          run: async (req) => {
            writeFileSync(join(req.cwd, "half-done.txt"), "unfinished\n");
            throw new Error("the process was killed");
          },
        },
      },
    });
    await main(["run", "add a slugify helper"], killed).catch(() => 1);
    const store = await storeOf(w);
    const id = store.list().at(-1)!;
    expect(store.load(id).tasks[0]).toMatchObject({ status: "in_progress" });
    const worktree = store.load(id).workspace!.path;

    expect(await main(["resume", id], w.env()), w.stderr()).toBe(0);

    expect(await sh(worktree, ["stash", "list"])).toContain("interrupted 1.1");
    expect(store.load(id).snapshots ?? []).toEqual([]);
    expect(existsSync(join(await factoryDir(w.repo), "snapshots"))).toBe(false);
    expect(store.load(id).state).toBe("awaiting_human");

    // The interrupted attempt used up the only retry, so the resume stopped with nothing uncommitted. Leave some work
    // for the approval to set aside.
    writeFileSync(join(worktree, "after-the-resume.txt"), "not committed\n");
    expect(await porcelain(worktree)).toContain("after-the-resume.txt");

    expect((await dashboardApprove(store, id)).status).toBe(200);

    expect(store.load(id).snapshots).toHaveLength(1);
    expect(readFileSync(store.load(id).snapshots![0]!.file, "utf8")).toContain("after-the-resume.txt");
    expect(await porcelain(worktree)).toBe("");
    const stashes = (await sh(worktree, ["stash", "list"])).split("\n");
    expect(stashes).toHaveLength(1);
    expect(stashes[0]).toContain("interrupted 1.1");
  });
});
