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

// The sync stage of a follow-up round, on real git repositories: the factory's worktree, its bare remote,
// and a second clone in which a person works. Rounds are entered with startFollowUp and driven by `resume`.

import { appendFileSync, mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { main } from "../src/cli.js";
import { startFollowUp } from "../src/run/follow-up.js";
import { RunStore } from "../src/run/store.js";
import { EventLog } from "../src/trace/log.js";
import { runFiles } from "../src/trace/paths.js";
import { factoryDir } from "../src/workspace/git.js";
import { put, sh } from "./support/git.js";
import { world } from "./support/e2e.js";

const PLAN = "openspec/changes/add-slugify";

/** A run that opened its pull request, and a person with their own clone of its branch. */
async function shipped() {
  const w = await world();
  expect(await main(["run", "add a slugify helper"], w.env())).toBe(0);
  const store = new RunStore(join(await factoryDir(w.repo), "runs"));
  const id = store.list().at(-1)!;
  const run = store.load(id);
  expect(run).toMatchObject({ state: "done", pullRequestUrl: "https://example.test/pr/1" });
  const branch = run.workspace!.branch;
  const worktree = run.workspace!.path;
  const log = new EventLog(runFiles(store, id).events, id, { factory: "0.0.0" });

  const clone = realpathSync(mkdtempSync(join(tmpdir(), "person-")));
  await sh(clone, ["clone", "-q", "--branch", branch, w.bare, "."]);
  await sh(clone, ["config", "user.email", "person@example.com"]);
  await sh(clone, ["config", "user.name", "Person"]);

  const head = (dir: string) => sh(dir, ["rev-parse", "HEAD"]);
  const remoteHead = () => sh(w.bare, ["rev-parse", `refs/heads/${branch}`]);
  const commit = async (dir: string, file: string, text: string) => {
    put(dir, file, text);
    await sh(dir, ["add", "-A"]);
    await sh(dir, ["commit", "-qm", `change ${file}`]);
    return head(dir);
  };
  const personPushes = async (file: string, text: string) => {
    const sha = await commit(clone, file, text);
    await sh(clone, ["push", "-q", "origin", branch]);
    return sha;
  };
  /** Fails unless `ancestor` is part of the history of `of`. */
  const contains = (dir: string, ancestor: string, of = "HEAD") => sh(dir, ["merge-base", "--is-ancestor", ancestor, of]);
  const agentCalls = () => ({ planner: w.calls.planner.length, verify: w.calls.verify, code: w.calls.code, review: w.calls.review, publish: w.calls.publish });
  const round = async () => {
    startFollowUp(store, id, { maxRounds: 3, log });
    w.clearOutput();
    expect(await main(["resume", id], w.env())).toBe(0);
    return store.load(id);
  };
  return { w, store, id, run, branch, worktree, clone, head, remoteHead, commit, personPushes, contains, agentCalls, round };
}

describe("a round brings in commits pushed to the pull request", () => {
  it("scenario: the-branch-is-brought-up-to-date-without-rewriting-it/a-person-pushed-a-commit - the run's branch moves up to that commit", async () => {
    const d = await shipped();
    const theirs = await d.personPushes("NOTES.md", "from a person\n");

    const after = await d.round();

    expect(after.state).toBe("done");
    expect(await d.head(d.worktree)).toBe(theirs);
    expect(await sh(d.worktree, ["rev-parse", "--abbrev-ref", "HEAD"])).toBe(d.branch);
    expect(readFileSync(join(d.worktree, "NOTES.md"), "utf8")).toBe("from a person\n");
    expect(await d.remoteHead()).toBe(theirs); // nothing was rewritten
  });

  it("scenario: the-branch-is-brought-up-to-date-without-rewriting-it/a-person-pushed-a-commit - a later round brings in later commits too", async () => {
    const d = await shipped();
    const first = await d.personPushes("NOTES.md", "one\n");
    expect((await d.round()).state).toBe("done");
    expect(await d.head(d.worktree)).toBe(first);

    const second = await d.personPushes("NOTES.md", "two\n");
    expect((await d.round()).state).toBe("done");

    expect(await d.head(d.worktree)).toBe(second);
  });

  it("scenario: the-branch-is-brought-up-to-date-without-rewriting-it/a-person-pushed-a-commit - is merged with a commit that was not pushed yet, which is not taken for a rewrite", async () => {
    const d = await shipped();
    const unpushed = await d.commit(d.worktree, "LOCAL.md", "not pushed\n");
    const theirs = await d.personPushes("NOTES.md", "from a person\n");

    const after = await d.round();

    expect(after.state).toBe("done");
    await d.contains(d.worktree, unpushed);
    await d.contains(d.worktree, theirs);
    await d.contains(d.w.bare, theirs, `refs/heads/${d.branch}`);
  });

  it("scenario: the-branch-is-brought-up-to-date-without-rewriting-it/a-person-pushed-a-commit - a commit that conflicts with the run's branch goes to a person", async () => {
    const d = await shipped();
    const unpushed = await d.commit(d.worktree, "README.md", "the run's version\n");
    const theirs = await d.personPushes("README.md", "the person's version\n");
    const agents = d.agentCalls();

    const after = await d.round();

    expect(after.state).toBe("awaiting_human");
    expect(after.followUp?.active).toBeDefined();
    expect(await d.remoteHead()).toBe(theirs);
    expect(await d.head(d.worktree)).toBe(unpushed);
    expect(await sh(d.worktree, ["status", "--porcelain"])).toBe(""); // no half-finished merge
    expect(d.agentCalls()).toEqual(agents);
  });
});

describe("a rewritten remote branch is left to a person", () => {
  it("scenario: the-branch-is-brought-up-to-date-without-rewriting-it/remote-branch-rewritten - waits for a person and pushes nothing", async () => {
    const d = await shipped();
    const local = await d.head(d.worktree);
    // Drop the factory's last commit and put something else in its place.
    await sh(d.clone, ["reset", "-q", "--hard", "HEAD~1"]);
    const rewritten = await d.commit(d.clone, "OTHER.md", "another history\n");
    await sh(d.clone, ["push", "-q", "--force", "origin", d.branch]);
    const agents = d.agentCalls();

    const after = await d.round();

    expect(after.state).toBe("awaiting_human");
    expect(after.reason).toMatch(/rewrit|force/i);
    expect(after.followUp?.active).toBeDefined();
    expect(await d.remoteHead()).toBe(rewritten);
    expect(await d.head(d.worktree)).toBe(local);
    expect(d.agentCalls()).toEqual(agents);
    expect(d.w.prs).toHaveLength(1);
  });

  it("scenario: the-branch-is-brought-up-to-date-without-rewriting-it/remote-branch-rewritten - also when the last pushed commit was amended and the run's branch has moved on", async () => {
    const d = await shipped();
    await d.commit(d.worktree, "LOCAL.md", "not pushed\n");
    await sh(d.clone, ["commit", "-q", "--amend", "-m", "reworded"]);
    await sh(d.clone, ["push", "-q", "--force", "origin", d.branch]);
    const rewritten = await d.head(d.clone);
    const local = await d.head(d.worktree);

    const after = await d.round();

    expect(after.state).toBe("awaiting_human");
    expect(await d.remoteHead()).toBe(rewritten);
    expect(await d.head(d.worktree)).toBe(local);
  });
});

describe("a pushed commit that changes the approved plan is left to a person", () => {
  it.each([
    ["an edited plan file", `${PLAN}/design.md`],
    ["an added plan file", `${PLAN}/specs/extra/spec.md`],
  ])("scenario: the-branch-is-brought-up-to-date-without-rewriting-it/pushed-commit-changes-the-plan - %s", async (_name, file) => {
    const d = await shipped();
    if (file.endsWith("design.md")) appendFileSync(join(d.clone, file), "\nA change nobody approved.\n");
    else put(d.clone, file, "## ADDED Requirements\n\n### Requirement: Unapproved\nThe system SHALL do more.\n");
    await sh(d.clone, ["add", "-A"]);
    await sh(d.clone, ["commit", "-qm", "change the plan"]);
    await sh(d.clone, ["push", "-q", "origin", d.branch]);
    const theirs = await d.head(d.clone);
    const agents = d.agentCalls();

    const after = await d.round();

    expect(after.state).toBe("awaiting_human");
    expect(after.reason).toMatch(/plan/i);
    expect(after.followUp?.active).toBeDefined();
    expect(after.approval).toEqual(d.run.approval); // the factory does not approve it by itself
    expect(await d.remoteHead()).toBe(theirs);
    expect(d.agentCalls()).toEqual(agents);
  });
});
