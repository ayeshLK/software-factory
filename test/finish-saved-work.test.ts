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

// Finishing a run deletes its snapshots, from the terminal and through the dashboard's finish request, and a finish
// that is refused or not confirmed deletes none of them.

import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { main, type CliEnv } from "../src/cli.js";
import { handle } from "../src/control-plane/server.js";
import { finishRun } from "../src/orchestrator/finish.js";
import { RunStore } from "../src/run/store.js";
import { factoryDir } from "../src/workspace/git.js";
import { saveSnapshot, snapshotRoot } from "../src/workspace/snapshot.js";
import { world, type World } from "./support/e2e.js";

const storeOf = async (w: World) => new RunStore(join(await factoryDir(w.repo), "runs"));

/** A pipeline run that reached done and opened its pull request, with a clean worktree. */
async function doneRun(w: World, request = "add a slugify helper"): Promise<string> {
  expect(await main(["run", request], w.env()), w.stderr()).toBe(0);
  const store = await storeOf(w);
  const id = store.list().at(-1)!;
  expect(store.load(id).state).toBe("done");
  return id;
}

/** The same, then recorded as failed before any pull request. */
async function failedRun(w: World, request?: string): Promise<string> {
  const id = await doneRun(w, request);
  const store = await storeOf(w);
  const run = { ...store.load(id), state: "failed" as const, reason: "stopped by a person" };
  delete (run as { pullRequestUrl?: string }).pullRequestUrl;
  store.save(run);
  return id;
}

/** Save a snapshot of some uncommitted work and record it in the run, as a stop does; the worktree is left clean. */
async function addSnapshot(w: World, id: string, name: string): Promise<string> {
  const store = await storeOf(w);
  const run = store.load(id);
  const taskId = run.tasks[0]!.id;
  const work = join(run.workspace!.path, name);
  writeFileSync(work, `unfinished work in ${name}\n`);
  const saved = (await saveSnapshot(run.workspace!, id, taskId))!;
  rmSync(work);
  store.save({ ...run, snapshots: [...(run.snapshots ?? []), { taskId, ...saved, at: new Date().toISOString() }] });
  return saved.file;
}

async function status(w: World, id: string): Promise<string> {
  w.clearOutput();
  expect(await main(["status", id], w.env()), w.stderr()).toBe(0);
  return w.stdout();
}

/** A person at a terminal who types `answer`; `onQuestion` sees what was on screen when the question was read. */
function terminal(w: World, answer: string, onQuestion: (shown: string) => void): CliEnv {
  const input = Readable.from(
    (async function* () {
      onQuestion(w.stdout() + w.stderr());
      yield `${answer}\n`;
    })(),
  );
  return { ...w.env(), terminal: true, stdin: input as unknown as CliEnv["stdin"] };
}

describe("finishing deletes saved work", () => {
  // scenario: finishing-deletes-saved-work/snapshots-deleted
  it("lists both snapshots before asking, deletes them and the snapshots folder, and status lists none", async () => {
    const w = await world();
    const id = await failedRun(w);
    const first = await addSnapshot(w, id, "first.txt");
    const second = await addSnapshot(w, id, "second.txt");
    expect(first).not.toBe(second);
    const before = await status(w, id);
    expect(before).toContain(first);
    expect(before).toContain(second);

    w.clearOutput();
    let asked = "";
    expect(await main(["finish", id], terminal(w, "y", (shown) => (asked = shown))), w.stderr()).toBe(0);

    expect(asked).toContain(first);
    expect(asked).toContain(second);
    expect(existsSync(first)).toBe(false);
    expect(existsSync(second)).toBe(false);
    expect(existsSync(await snapshotRoot(w.repo))).toBe(false);
    const after = await status(w, id);
    expect(after).not.toContain(first);
    expect(after).not.toContain(second);
  });

  // scenario: finishing-deletes-saved-work/finished-from-the-dashboard
  it("deletes a done run's snapshot on the dashboard's finish request", async () => {
    const w = await world();
    const id = await doneRun(w);
    w.prState = () => ({ state: "merged" });
    const file = await addSnapshot(w, id, "left.txt");
    const store = await storeOf(w);
    const token = "c".repeat(64);
    const port = 43214;

    const response = (await handle(
      {
        method: "POST",
        path: `/api/runs/${id}/finish`,
        headers: { host: `127.0.0.1:${port}`, authorization: `Bearer ${token}`, origin: `http://127.0.0.1:${port}`, "content-type": "application/json" },
        body: JSON.stringify({ name: "Ada" }),
      } as never,
      {
        store,
        token,
        port,
        finish: (runId: string, name: string) =>
          finishRun({ repo: w.repo, home: w.home, store, prClient: w.env().prClient!, clock: () => new Date() }, runId, { by: name, via: "dashboard" }),
      } as never,
    )) as unknown as { status: number };

    expect(response.status).toBe(200);
    expect(existsSync(file)).toBe(false);
    expect(existsSync(await snapshotRoot(w.repo))).toBe(false);
    expect(await status(w, id)).not.toContain(file);
  });

  // scenario: finishing-deletes-saved-work/another-run-s-snapshot
  it("deletes the finished run's snapshot and leaves another run's unchanged", async () => {
    const w = await world();
    const first = await failedRun(w);
    const second = await failedRun(w, "add a second helper");
    expect(second).not.toBe(first);
    const mine = await addSnapshot(w, first, "mine.txt");
    const other = await addSnapshot(w, second, "other.txt");
    const bytes = readFileSync(other);
    const recorded = (await storeOf(w)).load(second).snapshots;

    expect(await main(["finish", first, "--yes"], w.env()), w.stderr()).toBe(0);

    expect(existsSync(mine)).toBe(false);
    expect(readFileSync(other).equals(bytes)).toBe(true);
    expect((await storeOf(w)).load(second).snapshots).toEqual(recorded);
    const shown = await status(w, second);
    expect(shown).toContain(other);
    expect(shown).not.toMatch(/missing/i);
  });

  // scenario: finishing-deletes-saved-work/finish-refused-or-not-confirmed
  it("keeps the snapshot when the finish is refused for uncommitted changes, until a finish goes ahead", async () => {
    const w = await world();
    const id = await failedRun(w);
    const file = await addSnapshot(w, id, "left.txt");
    const bytes = readFileSync(file);
    const draft = join((await storeOf(w)).load(id).workspace!.path, "draft.txt");
    writeFileSync(draft, "not committed\n");

    expect(await main(["finish", id, "--yes"], w.env())).not.toBe(0);

    expect(readFileSync(file).equals(bytes)).toBe(true);
    expect(await status(w, id)).toContain(file);

    expect(await main(["finish", id, "--yes", "--discard"], w.env()), w.stderr()).toBe(0);
    expect(existsSync(file)).toBe(false);
  });

  // scenario: finishing-deletes-saved-work/finish-refused-or-not-confirmed
  it("lists the snapshot before asking and keeps it when the person answers no", async () => {
    const w = await world();
    const id = await failedRun(w);
    const file = await addSnapshot(w, id, "left.txt");
    const bytes = readFileSync(file);

    w.clearOutput();
    let asked = "";
    expect(await main(["finish", id], terminal(w, "n", (shown) => (asked = shown))), w.stderr()).toBe(0);

    expect(asked).toContain(file);
    expect(readFileSync(file).equals(bytes)).toBe(true);
    expect(await status(w, id)).toContain(file);
  });
});

/** A snapshot far larger than everything else that finishing removes, so that its size shows in the totals. */
async function addLargeSnapshot(w: World, id: string): Promise<{ file: string; size: number }> {
  const store = await storeOf(w);
  const run = store.load(id);
  const taskId = run.tasks[0]!.id;
  const work = join(run.workspace!.path, "large.bin");
  writeFileSync(work, randomBytes(4_000_000)); // does not compress
  const saved = (await saveSnapshot(run.workspace!, id, taskId))!;
  rmSync(work);
  store.save({ ...run, snapshots: [...(run.snapshots ?? []), { taskId, ...saved, at: new Date().toISOString() }] });
  return { file: saved.file, size: statSync(saved.file).size };
}

/** The megabytes in the first "about N MB" of `text` after `label`; either decimal or binary units are accepted. */
function megabytes(text: string, label: RegExp): number {
  const found = label.exec(text);
  expect(found, `${String(label)} in:\n${text}`).toBeTruthy();
  expect(found![2], found![0]).toMatch(/^Mi?B$/);
  return Number(found![1]);
}

describe("finishing counts the saved work it deletes", () => {
  const deps = async (w: World) => ({ repo: w.repo, home: w.home, store: await storeOf(w), prClient: w.env().prClient!, clock: () => new Date() });
  const WHO = { by: "Ada", via: "cli" } as const;

  /** The large snapshot is counted, and counted once: the rest of what is removed is a few kilobytes. */
  const expectCountedOnce = (freed: number, size: number) => {
    expect(freed).toBeGreaterThanOrEqual(size);
    expect(freed).toBeLessThan(size * 1.5);
  };

  // scenario: finishing-deletes-saved-work/snapshots-deleted
  it("includes the snapshot in the preview's total, the completion total and freedBytes", async () => {
    const w = await world();
    const id = await failedRun(w);
    const { size } = await addLargeSnapshot(w, id);

    w.clearOutput();
    let asked = "";
    expect(await main(["finish", id], terminal(w, "y", (shown) => (asked = shown))), w.stderr()).toBe(0);

    const atLeast = Math.floor((size / 1024 / 1024) * 10) / 10;
    expect(megabytes(asked, /removes \(about ([\d.]+) (\w+)\)/)).toBeGreaterThanOrEqual(atLeast);
    expect(megabytes(w.stdout(), /about ([\d.]+) (\w+) freed/)).toBeGreaterThanOrEqual(atLeast);
    expectCountedOnce((await storeOf(w)).load(id).finished!.freedBytes, size);
  });

  // scenario: finishing-deletes-saved-work/snapshots-deleted
  it.each([
    ["after the worktree was removed, with the snapshot still there", "worktree"],
    ["after the snapshot was removed", "snapshot"],
  ])("counts the snapshot once when a finish is interrupted %s and retried", async (_name, gone) => {
    const w = await world();
    const id = await failedRun(w);
    const { file, size } = await addLargeSnapshot(w, id);
    const d = await deps(w);
    const worktree = d.store.load(id).workspace!.path;
    const save = d.store.save.bind(d.store);
    const spy = vi.spyOn(d.store, "save").mockImplementation((run) => {
      if (!existsSync(gone === "snapshot" ? file : worktree)) throw new Error("interrupted");
      return save(run);
    });
    await expect(finishRun(d, id, WHO)).rejects.toThrow("interrupted");
    spy.mockRestore();

    const { run } = await finishRun(d, id, WHO);

    expect(existsSync(file)).toBe(false);
    expect(run.finished!.completedAt).toBeDefined();
    expectCountedOnce(run.finished!.freedBytes, size);
  });

  // scenario: finishing-deletes-saved-work/snapshots-deleted
  // Root ignores folder permissions, which are what make the deletion fail here.
  it.skipIf(process.getuid?.() === 0)("keeps a snapshot pending when its deletion fails, and counts its original size on the retry", async () => {
    const w = await world();
    const id = await failedRun(w);
    const first = await addLargeSnapshot(w, id);
    const second = await addLargeSnapshot(w, id);
    const d = await deps(w);
    const folder = dirname(first.file);

    chmodSync(folder, 0o500); // nothing in it can be unlinked
    try {
      await expect(finishRun(d, id, WHO)).rejects.toThrow();
    } finally {
      chmodSync(folder, 0o700);
    }

    expect(existsSync(first.file)).toBe(true);
    expect(existsSync(second.file)).toBe(true);
    const stopped = d.store.load(id).finished;
    expect(stopped?.completedAt).toBeUndefined();
    // Nothing is recorded as removed, or counted as freed, before it was deleted.
    expect(stopped?.removed ?? []).not.toContain(first.file);
    expect(stopped?.removed ?? []).not.toContain(second.file);
    expect(stopped?.freedBytes ?? 0).toBeLessThan(first.size);
    const shown = await status(w, id);
    expect(shown).toContain(first.file);
    expect(shown).toContain(second.file);

    // As if the next attempt was killed after it deleted one file and before it recorded that.
    rmSync(first.file);
    const { run } = await finishRun(d, id, WHO);

    expect(existsSync(second.file)).toBe(false);
    expect(run.finished!.completedAt).toBeDefined();
    expect(run.finished!.removed).toEqual(expect.arrayContaining([first.file, second.file]));
    expectCountedOnce(run.finished!.freedBytes, first.size + second.size);
  });
});
