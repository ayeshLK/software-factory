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

import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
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
