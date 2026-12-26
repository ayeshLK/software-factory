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

// The `finish` command as a person uses it, with and without a terminal, and the commands that must still work on a
// finished run: status, report, export and archive-plan. The core finishing rules are tested in finish-run.test.ts.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import { COMMANDS, main, type CliEnv } from "../src/cli.js";
import { openspecAvailable } from "../src/planning/select.js";
import { RunStore } from "../src/run/store.js";
import { factoryDir } from "../src/workspace/git.js";
import { world, type World } from "./support/e2e.js";
import { sh } from "./support/git.js";

const HAS_OPENSPEC = await openspecAvailable();
const storeOf = async (w: World) => new RunStore(join(await factoryDir(w.repo), "runs"));
const lastRun = async (w: World) => (await storeOf(w)).list().at(-1)!;
const branchOf = (id: string) => `factory/${id}`;

/**
 * The environment of a person: at a terminal or not, typing `answers` at the finish question, one line each.
 * `onQuestion` runs when the question is read, so a test can see what was on screen by then.
 */
function session(w: World, options: { terminal: boolean; answers?: string[]; onQuestion?: () => void }) {
  const input = Readable.from(
    (async function* () {
      options.onQuestion?.();
      for (const line of options.answers ?? []) yield `${line}\n`;
    })(),
  );
  return { ...w.env(), terminal: options.terminal, stdin: input as unknown as CliEnv["stdin"] };
}

const output = (w: World) => w.stdout() + w.stderr();

async function hasBranch(repo: string, name: string): Promise<boolean> {
  return (await sh(repo, ["branch", "--list", name])) !== "";
}

/** The worktree paths git lists for a repository. */
async function worktrees(repo: string): Promise<string[]> {
  return (await sh(repo, ["worktree", "list", "--porcelain"]))
    .split("\n")
    .filter((line) => line.startsWith("worktree "))
    .map((line) => line.slice("worktree ".length));
}

/** What a refused or declined finish must leave alone: the run file, the worktree and the branch. */
async function snapshot(w: World, id: string) {
  const store = await storeOf(w);
  return {
    runJson: readFileSync(join(store.dir(id), "run.json"), "utf8"),
    worktree: existsSync(store.load(id).workspace!.path),
    branch: await hasBranch(w.repo, branchOf(id)),
  };
}

/** A pipeline run that reached done and opened its pull request on the stub host, which reports it open until a test merges it. */
async function doneRun(): Promise<{ w: World; id: string }> {
  const w = await world();
  expect(await main(["run", "add a slugify helper"], w.env())).toBe(0);
  const id = await lastRun(w);
  expect((await storeOf(w)).load(id)).toMatchObject({ state: "done", pullRequestUrl: "https://example.test/pr/1" });
  return { w, id };
}

/** A run that failed and never opened a pull request, with its worktree and branch still in place. */
async function failedRun(): Promise<{ w: World; id: string }> {
  const { w, id } = await doneRun();
  const store = await storeOf(w);
  const run = { ...store.load(id), state: "failed" as const, reason: "stopped by a person" };
  delete (run as { pullRequestUrl?: string }).pullRequestUrl;
  store.save(run);
  return { w, id };
}

/** Records that the host says the pull request at `url` merged. */
const merge = (w: World, url = "https://example.test/pr/1") => {
  w.prState = (u) => (u === url ? { state: "merged" } : { state: "open" });
};

/** An OpenSpec run that reached done with its pull request open, so its plan is not archived yet. */
async function shippedRun(): Promise<{ w: World; id: string }> {
  const w = await world();
  await sh(w.repo, ["push", "-q", "origin", "main"]);
  expect(await main(["run", "add a slugify helper", "--planner", "openspec"], w.env())).toBe(0);
  return { w, id: await lastRun(w) };
}

/** The host squash-merges a pull request's branch into main, which the user's local main has not pulled. */
async function squashMerge(w: World, branch: string, message: string): Promise<void> {
  const clone = mkdtempSync(join(tmpdir(), "host-"));
  await sh(clone, ["init", "-q", "-b", "main"]);
  await sh(clone, ["config", "user.email", "host@example.com"]);
  await sh(clone, ["config", "user.name", "Host"]);
  await sh(clone, ["remote", "add", "origin", w.bare]);
  await sh(clone, ["fetch", "-q", "origin"]);
  await sh(clone, ["reset", "-q", "--hard", "origin/main"]);
  await sh(clone, ["merge", "--squash", `origin/${branch}`]);
  await sh(clone, ["commit", "-qm", message]);
  await sh(clone, ["push", "-q", "origin", "main"]);
}

describe("finish: the command with and without a terminal", () => {
  // scenario: finish-command/confirmed
  it.each(["y", "yes"])("names the worktree and branch before asking, then finishes when the person answers %s", async (answer) => {
    const { w, id } = await doneRun();
    merge(w);
    const store = await storeOf(w);
    const path = store.load(id).workspace!.path;
    let beforeTheQuestion = "";
    w.clearOutput(); // the run that set this up printed the path and the branch too
    const env = session(w, { terminal: true, answers: [answer], onQuestion: () => (beforeTheQuestion = output(w)) });

    expect(await main(["finish", id], env)).toBe(0);
    expect(beforeTheQuestion).toContain(path);
    expect(beforeTheQuestion).toContain(branchOf(id));
    expect(store.load(id).finished?.completedAt).toEqual(expect.any(String));
    expect(store.load(id).state).toBe("done");
    expect(existsSync(path)).toBe(false);
    expect(await hasBranch(w.repo, branchOf(id))).toBe(false);
  });

  // scenario: finish-command/declined
  it.each(["n", "", "maybe"])("changes nothing and exits 0 when the person answers %j", async (answer) => {
    const { w, id } = await doneRun();
    merge(w);
    const before = await snapshot(w, id);
    expect(before.worktree).toBe(true);
    expect(before.branch).toBe(true);

    expect(await main(["finish", id], session(w, { terminal: true, answers: [answer] }))).toBe(0);
    expect(await snapshot(w, id)).toEqual(before);
    expect((await storeOf(w)).load(id).finished).toBeUndefined();
  });

  // scenario: finish-command/yes-flag
  it("asks no question with --yes, finishes a failed run with a clean worktree and no pull request, and exits 0", async () => {
    const { w, id } = await failedRun();
    const store = await storeOf(w);
    const path = store.load(id).workspace!.path;
    let asked = false;

    expect(await main(["finish", id, "--yes"], session(w, { terminal: false, onQuestion: () => (asked = true) }))).toBe(0);
    expect(asked).toBe(false);
    expect(store.load(id).finished?.completedAt).toEqual(expect.any(String));
    expect(existsSync(path)).toBe(false);
    expect(await hasBranch(w.repo, branchOf(id))).toBe(false);
  });

  // scenario: finish-command/no-terminal-and-no-flag
  it("changes nothing without a terminal and without --yes, names --yes, and exits 1", async () => {
    const { w, id } = await doneRun();
    merge(w);
    const before = await snapshot(w, id);
    let asked = false;

    expect(await main(["finish", id], session(w, { terminal: false, onQuestion: () => (asked = true) }))).toBe(1);
    expect(output(w)).toContain("--yes");
    expect(asked).toBe(false);
    expect(await snapshot(w, id)).toEqual(before);
  });

  // scenario: finish-command/finish-listed-in-help
  it("lists finish in the help with its usage and an example", async () => {
    const w = await world();
    expect(await main(["--help"], w.env())).toBe(0);
    expect(w.stdout()).toMatch(/finish\s+<run>\s+\[--yes\]\s+\[--discard\]/);
    expect(w.stdout()).toMatch(/software-factory finish /);
    expect(COMMANDS.find((c) => c.name === "finish")?.example).toMatch(/^finish /);
  });
});

describe("finish: uncommitted changes are protected from the command", () => {
  // scenario: uncommitted-changes-are-protected/uncommitted-changes-refused
  it("refuses with --yes when the worktree has an untracked file, names the worktree and --discard, and keeps the file", async () => {
    const { w, id } = await failedRun();
    const store = await storeOf(w);
    const path = store.load(id).workspace!.path;
    const note = join(path, "scratch", "notes.txt");
    mkdirSync(join(path, "scratch"), { recursive: true });
    writeFileSync(note, "a draft nobody committed\n");

    expect(await main(["finish", id, "--yes"], session(w, { terminal: false }))).not.toBe(0); // the plan does not fix a refusal status
    expect(output(w)).toContain(path);
    expect(output(w)).toContain("--discard");
    expect(existsSync(note)).toBe(true);
    expect(store.load(id).finished?.completedAt).toBeUndefined();
    expect(existsSync(path)).toBe(true);
    expect(await hasBranch(w.repo, branchOf(id))).toBe(true);
  });

  // scenario: uncommitted-changes-are-protected/uncommitted-changes-discarded
  it("finishes the same run with --yes --discard, and its worktree is gone", async () => {
    const { w, id } = await failedRun();
    const store = await storeOf(w);
    const path = store.load(id).workspace!.path;
    mkdirSync(join(path, "scratch"), { recursive: true });
    writeFileSync(join(path, "scratch", "notes.txt"), "a draft nobody committed\n");

    expect(await main(["finish", id, "--yes", "--discard"], session(w, { terminal: false }))).toBe(0);
    expect(store.load(id).finished?.completedAt).toEqual(expect.any(String));
    expect(existsSync(path)).toBe(false);
    expect(await worktrees(w.repo)).not.toContain(path);
  });
});

describe("finish: finishing again", () => {
  // scenario: an-interrupted-finish-can-be-completed/already-finished
  it("says the run is already finished, exits 0, and leaves run.json unchanged", async () => {
    const { w, id } = await doneRun();
    merge(w);
    expect(await main(["finish", id, "--yes"], session(w, { terminal: false }))).toBe(0);
    const before = await snapshot(w, id);

    w.clearOutput();
    expect(await main(["finish", id, "--yes"], session(w, { terminal: false }))).toBe(0);
    expect(output(w)).toMatch(/already finished/i);
    expect(await snapshot(w, id)).toEqual(before);
  });
});

describe("history still readable after finishing", () => {
  // scenario: history-still-readable-after-finishing/status-of-a-finished-run
  it("shows the state, who finished the run and when, and the saved ref, and does not suggest reopen", async () => {
    const { w, id } = await doneRun();
    merge(w);
    expect(await main(["finish", id, "--yes"], session(w, { terminal: false }))).toBe(0);
    const record = (await storeOf(w)).load(id).finished!;

    w.clearOutput();
    expect(await main(["status", id], w.env())).toBe(0);
    expect(w.stdout()).toContain("done");
    expect(w.stdout()).toContain(record.by);
    expect(w.stdout()).toContain(record.at.slice(0, 10));
    expect(w.stdout()).toContain(`refs/factory/finished/${id}`);
    expect(w.stdout()).not.toContain("reopen");
  });

  // scenario: history-still-readable-after-finishing/status-list
  it("marks only the finished run's line as finished in the list", async () => {
    const { w, id: finished } = await doneRun();
    merge(w);
    expect(await main(["finish", finished, "--yes"], session(w, { terminal: false }))).toBe(0);
    expect(await main(["run", "add a second helper"], w.env())).toBe(0);
    const unfinished = await lastRun(w);
    expect(unfinished).not.toBe(finished);

    w.clearOutput();
    expect(await main(["status"], w.env())).toBe(0);
    const lineOf = (id: string) => w.stdout().split("\n").find((line) => line.includes(id));
    expect(lineOf(finished)).toBeDefined();
    expect(lineOf(finished)).toContain("finished");
    expect(lineOf(unfinished)).toBeDefined();
    expect(lineOf(unfinished)).not.toContain("finished");
  });

  // scenario: history-still-readable-after-finishing/report-and-export
  it("reports and exports a finished run, and the export holds the finish record", async () => {
    const { w, id } = await doneRun();
    merge(w);
    expect(await main(["finish", id, "--yes"], session(w, { terminal: false }))).toBe(0);
    const record = (await storeOf(w)).load(id).finished!;

    w.clearOutput();
    expect(await main(["report", id], w.env())).toBe(0);
    expect(w.stdout()).toContain("gate red ok");

    const bundle = join(w.repo, "bundle");
    expect(await main(["export", id, "--out", bundle], w.env())).toBe(0);
    const exported = JSON.parse(readFileSync(join(bundle, "run.json"), "utf8")) as { finished?: unknown };
    expect(exported.finished).toEqual(record);
  });
});

describe.skipIf(!HAS_OPENSPEC)("unarchived plan warning", () => {
  // scenario: unarchived-plan-warning/warned-and-finished
  it("names the archive-plan command, and finishes the run, when the plan is not archived", async () => {
    const { w, id } = await shippedRun();
    await squashMerge(w, branchOf(id), "feat: slugify (#1)");
    merge(w);

    w.clearOutput();
    expect(await main(["finish", id, "--yes"], session(w, { terminal: false }))).toBe(0);
    expect(output(w)).toContain(`software-factory archive-plan ${id}`);
    expect((await storeOf(w)).load(id).finished?.completedAt).toEqual(expect.any(String));
  });

  // scenario: unarchived-plan-warning/archive-after-finishing
  it("opens the archive pull request for a finished run", async () => {
    const { w, id } = await shippedRun();
    await squashMerge(w, branchOf(id), "feat: slugify (#1)");
    merge(w);
    expect(await main(["finish", id, "--yes"], session(w, { terminal: false }))).toBe(0);
    expect(w.prs).toHaveLength(1);

    w.clearOutput();
    expect(await main(["archive-plan", id], w.env())).toBe(0);
    expect(w.stdout()).toContain("archive pull request opened");
    expect(w.prs).toHaveLength(2);
    expect(w.prs[1]).toMatchObject({ head: `${branchOf(id)}-archive`, base: "main" });
    expect((await storeOf(w)).load(id).state).toBe("done");
  });
});
