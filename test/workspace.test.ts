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

import { chmodSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { RunStore, TerminalRunError } from "../src/run/store.js";
import { abandonTask, completeTask, startAttempt } from "../src/run/tasks.js";
import { PlanSchema } from "../src/schemas/plan.js";
import { commitSubjects, commitTask, createWorkspace, detectBaseBranch, discardUncommitted, GitError, NotAGitRepositoryError, resolveBase, WorkspaceMissingError, reuseWorkspace, type BaseResolution } from "../src/workspace/git.js";
import { resumeInWorkspace } from "../src/workspace/resume.js";
import { buildPullRequestBody, GhPullRequestClient, ship, type PullRequestClient, type PullRequestRequest, type PullRequestState } from "../src/workspace/ship.js";
import { addBareRemote, initRepo, put, sh } from "./support/git.js";

describe("isolated worktree per run", () => {
  it("creates a dedicated worktree and branch, outside the user's working tree", async () => {
    const repo = await initRepo();
    const ws = await createWorkspace(repo, "run1");
    expect(ws.branch).toBe("factory/run1");
    expect(ws.baseBranch).toBe("main");
    expect(ws.path).not.toBe(repo);
    expect(existsSync(join(ws.path, "README.md"))).toBe(true);
    expect(await sh(ws.path, ["rev-parse", "--abbrev-ref", "HEAD"])).toBe("factory/run1");
    expect(await sh(repo, ["rev-parse", "--abbrev-ref", "HEAD"])).toBe("main");
    expect(await sh(repo, ["status", "--porcelain"])).toBe(""); // the worktree is invisible to the user's tree
  });

  it("does not touch uncommitted changes in the user's tree", async () => {
    const repo = await initRepo();
    put(repo, "README.md", "my local edit\n");
    put(repo, "scratch.txt", "untracked\n");
    const before = await sh(repo, ["status", "--porcelain"]);
    const ws = await createWorkspace(repo, "run1");
    put(ws.path, "src/new.ts", "x\n");
    await commitTask(ws, { id: "T1", description: "add new" });
    expect(await sh(repo, ["status", "--porcelain"])).toBe(before);
    expect(readFileSync(join(repo, "README.md"), "utf8")).toBe("my local edit\n");
    expect(readFileSync(join(ws.path, "README.md"), "utf8")).toBe("hello\n"); // the run starts from the commit
  });

  it("reports that a repository is required outside one, and when it has no commits", async () => {
    await expect(createWorkspace(mkdtempSync(join(tmpdir(), "nogit-")), "r")).rejects.toThrow(NotAGitRepositoryError);
    const empty = mkdtempSync(join(tmpdir(), "empty-"));
    await sh(empty, ["init", "-q"]);
    await expect(createWorkspace(empty, "r")).rejects.toThrow(GitError);
  });
});

describe("commit per task", () => {
  it("commits a completed task and leaves an abandoned task out of every commit", async () => {
    const repo = await initRepo();
    const ws = await createWorkspace(repo, "run1");
    put(ws.path, "src/a.ts", "a\n");
    await commitTask(ws, { id: "T1", description: "implement a" });
    put(ws.path, "src/b.ts", "b\n"); // task T2 is abandoned after its retries
    await discardUncommitted(ws);
    put(ws.path, "src/c.ts", "c\n");
    await commitTask(ws, { id: "T3", description: "implement c" });
    expect(await commitSubjects(ws)).toEqual(["task T1: implement a", "task T3: implement c"]);
    expect(existsSync(join(ws.path, "src/b.ts"))).toBe(false);
    expect(await sh(ws.path, ["show", "--name-only", "--format=", "HEAD~1"])).toBe("src/a.ts");
    expect(await sh(ws.path, ["status", "--porcelain"])).toBe("");
  });
});

const plan = PlanSchema.parse({
  version: 1, name: "slug-tools", purpose: "Add slug helpers.", risk: "low", assumptions: ["Node 22"],
  requirements: [{ id: "R1", name: "slug", text: "SHALL slug", scenarios: [{ id: "S1", name: "a", when: "w", then: "t" }, { id: "S2", name: "b", when: "w", then: "t" }] }],
  tasks: [{ id: "T1", description: "do it" }],
  verificationCommands: [{ name: "test", command: "npm test" }],
});
const summary = { plan, tasks: [{ id: "T1", description: "do it", status: "done" }], verification: [{ name: "test", ok: true }, { name: "lint", ok: false }], effectiveRisk: "medium" };

class FakePrClient implements PullRequestClient {
  requests: PullRequestRequest[] = [];
  async create(r: PullRequestRequest): Promise<string> {
    this.requests.push(r);
    return "https://example.test/pr/1";
  }
  async state(): Promise<PullRequestState> {
    return { state: "open" };
  }
  async facts() {
    return { state: "open" as const, mergeable: "mergeable" as const, threads: [], reviews: [], comments: [] };
  }
  async permission() {
    return "write" as const;
  }
  async reply(): Promise<void> {}
}

describe("base branch", () => {
  it("starts from main and targets main even when a feature branch is checked out", async () => {
    const repo = await initRepo();
    await sh(repo, ["checkout", "-q", "-b", "feature/unrelated"]);
    put(repo, "feature.txt", "not for this run\n");
    await sh(repo, ["add", "."]);
    await sh(repo, ["commit", "-qm", "unrelated feature work"]);
    const ws = await createWorkspace(repo, "run1");
    expect(ws.baseBranch).toBe("main");
    expect(existsSync(join(ws.path, "feature.txt"))).toBe(false);
    expect(await sh(repo, ["rev-parse", "--abbrev-ref", "HEAD"])).toBe("feature/unrelated"); // untouched
    put(ws.path, "src/a.ts", "a\n");
    await commitTask(ws, { id: "T1", description: "a" });
    const client = new FakePrClient();
    await addBareRemote(repo);
    await ship(ws, summary, client);
    expect(client.requests[0]?.base).toBe("main");
    expect(await sh(ws.path, ["log", "--format=%s", "main..HEAD"])).toBe("task T1: a"); // only the run's commit
  });

  it("uses the remote's default branch when it is not main", async () => {
    const repo = await initRepo();
    await sh(repo, ["branch", "-m", "trunk"]);
    const bare = await addBareRemote(repo);
    await sh(repo, ["push", "-q", "origin", "trunk"]);
    await sh(bare, ["symbolic-ref", "HEAD", "refs/heads/trunk"]);
    await sh(repo, ["fetch", "-q", "origin"]);
    await sh(repo, ["remote", "set-head", "origin", "-a"]);
    expect(await detectBaseBranch(repo)).toBe("trunk");
    expect((await createWorkspace(repo, "run1")).baseBranch).toBe("trunk");
  });

  it("falls back to master, then the checked-out branch, and honors an explicit setting", async () => {
    const repo = await initRepo();
    await sh(repo, ["branch", "-m", "master"]);
    expect(await detectBaseBranch(repo)).toBe("master");
    await sh(repo, ["branch", "-m", "develop"]);
    expect(await detectBaseBranch(repo)).toBe("develop");
    await sh(repo, ["branch", "release"]);
    expect(await detectBaseBranch(repo, "release")).toBe("release");
    expect((await createWorkspace(repo, "run1", { baseBranch: "release" })).baseBranch).toBe("release");
  });

  it("rejects an explicit base branch that does not exist", async () => {
    const repo = await initRepo();
    await expect(createWorkspace(repo, "run1", { baseBranch: "nope" })).rejects.toThrow(GitError);
  });
});

describe("shipping", () => {
  it("pushes the branch and opens a pull request with plan, verification results and risk", async () => {
    const repo = await initRepo();
    const bare = await addBareRemote(repo);
    const ws = await createWorkspace(repo, "run1");
    put(ws.path, "src/a.ts", "a\n");
    await commitTask(ws, { id: "T1", description: "do it" });
    const client = new FakePrClient();
    const result = await ship(ws, summary, client);
    expect(result).toEqual({ status: "pr_opened", url: "https://example.test/pr/1" });
    expect(await sh(bare, ["branch", "--list", "factory/run1"])).toContain("factory/run1");
    const req = client.requests[0]!;
    expect(req).toMatchObject({ head: "factory/run1", base: "main", title: "chore: slug-tools" }); // no drafted text: the fallback title
    expect(req.body).toContain("**Effective risk:** medium (planner declared low)");
    expect(req.body).toContain("1 requirement(s), 2 scenario(s)");
    expect(req.body).toContain("- PASS test");
    expect(req.body).toContain("- FAIL lint");
    expect(req.body).toContain("- Node 22");
  });

  it("leaves the branch in place and says so when the repository has no remote", async () => {
    const repo = await initRepo();
    const ws = await createWorkspace(repo, "run1");
    const client = new FakePrClient();
    const result = await ship(ws, summary, client);
    expect(result.status).toBe("no_remote");
    expect(client.requests).toEqual([]);
    expect(await sh(repo, ["branch", "--list", "factory/run1"])).toContain("factory/run1");
  });

  it("builds a body even when there are no assumptions", () => {
    expect(buildPullRequestBody({ ...summary, plan: { ...plan, assumptions: [] } })).not.toContain("Assumptions");
  });
});

describe("resume maps to the worktree", () => {
  it("continues in the same worktree and branch without repeating completed tasks", async () => {
    const repo = await initRepo();
    const store = new RunStore(mkdtempSync(join(tmpdir(), "runs-")));
    const ws = await createWorkspace(repo, "run1");
    store.create("run1", [{ id: "T1", dependsOn: [] }, { id: "T2", dependsOn: ["T1"] }]);
    store.setWorkspace("run1", ws);
    store.move("run1", "awaiting_plan_approval");
    store.move("run1", "building");

    let run = store.load("run1");
    run = completeTask(startAttempt(run, "T1"), "T1");
    put(ws.path, "src/a.ts", "a\n");
    await commitTask(ws, { id: "T1", description: "first" });
    run = startAttempt(run, "T2"); // interrupted midway through T2
    put(ws.path, "src/half.ts", "half done\n");
    store.save(run);

    const resumed = await resumeInWorkspace(new RunStore(store.root), "run1"); // a new process
    expect(resumed.workspace.path).toBe(ws.path);
    expect(resumed.workspace.branch).toBe("factory/run1");
    expect(resumed.run.tasks.map((t) => [t.id, t.status])).toEqual([["T1", "done"], ["T2", "pending"]]);
    expect(await commitSubjects(ws)).toEqual(["task T1: first"]); // T1 was not redone
    expect(resumed.stashed).toEqual(["T2"]);
    expect(existsSync(join(ws.path, "src/half.ts"))).toBe(false); // the retry starts clean...
    expect(await sh(ws.path, ["stash", "list"])).toContain("interrupted T2"); // ...but the partial work is recoverable
  });

  it("refuses a terminal run, and a run whose worktree is gone", async () => {
    const repo = await initRepo();
    const store = new RunStore(mkdtempSync(join(tmpdir(), "runs-")));
    const ws = await createWorkspace(repo, "run1");
    store.create("run1", [{ id: "T1", dependsOn: [] }]);
    store.setWorkspace("run1", ws);
    store.move("run1", "failed", { reason: "x" });
    await expect(resumeInWorkspace(store, "run1")).rejects.toThrow(TerminalRunError);

    store.create("run2", [{ id: "T1", dependsOn: [] }]);
    store.setWorkspace("run2", { ...ws, path: join(ws.path, "gone") });
    await expect(resumeInWorkspace(store, "run2")).rejects.toThrow(WorkspaceMissingError);
    await expect(reuseWorkspace({ ...ws, branch: "factory/other" })).rejects.toThrow(WorkspaceMissingError);
  });

  it("leaves a task with an abandoned status untouched on resume", async () => {
    const store = new RunStore(mkdtempSync(join(tmpdir(), "runs-")));
    store.create("run1", [{ id: "T1", dependsOn: [] }]);
    store.save(abandonTask(store.load("run1"), "T1"));
    expect(store.resume("run1").tasks[0]?.status).toBe("abandoned");
  });
});

describe("a workspace cut from the fetched remote base", () => {
  it("starts from the remote's tip after a squash merge, which the local base branch has not pulled", async () => {
    const repo = await initRepo();
    const bare = await addBareRemote(repo);
    await sh(repo, ["push", "-q", "-u", "origin", "main"]);
    // Someone else squash-merges a pull request on the host.
    const other = await initRepo();
    await sh(other, ["remote", "add", "origin", bare]);
    await sh(other, ["fetch", "-q", "origin"]);
    await sh(other, ["reset", "-q", "--hard", "origin/main"]);
    put(other, "merged.txt", "from the pull request\n");
    await sh(other, ["add", "."]);
    await sh(other, ["commit", "-qm", "squash: the pull request"]);
    await sh(other, ["push", "-q", "origin", "main"]);
    const tip = await sh(bare, ["rev-parse", "main"]);

    const local = await createWorkspace(repo, "run1");
    expect(local.baseCommit).not.toBe(tip); // the local main is behind

    const ws = await createWorkspace(repo, "run1-archive", { fromRemote: true });
    expect(ws).toMatchObject({ branch: "factory/run1-archive", baseBranch: "main", baseCommit: tip });
    expect(existsSync(join(ws.path, "merged.txt"))).toBe(true);
    expect(await sh(repo, ["rev-parse", "main"])).not.toBe(tip); // the user's branch was not moved
  });
});

describe("reading a pull request's state", () => {
  /** A `gh` that answers `pr view` with the given text and exit code. */
  function withGh(answer: string, code = 0): () => void {
    const dir = mkdtempSync(join(tmpdir(), "fakegh-"));
    writeFileSync(join(dir, "gh"), `#!/bin/sh\n[ "$1 $2" = "pr view" ] || exit 9\nprintf '%s' '${answer}'${code ? ` >&2; exit ${code}` : ""}\n`);
    chmodSync(join(dir, "gh"), 0o755);
    const before = process.env.PATH;
    process.env.PATH = `${dir}:${before}`;
    return () => { process.env.PATH = before; };
  }

  it.each([["OPEN", "open"], ["MERGED", "merged"], ["CLOSED", "closed"]])("reads %s as %s", async (word, expected) => {
    const restore = withGh(word);
    try {
      expect(await new GhPullRequestClient().state("https://example.test/pr/1", tmpdir())).toEqual({ state: expected });
    } finally { restore(); }
  });

  it("reports an unreadable state, with the reason, when gh fails or says something unexpected", async () => {
    let restore = withGh("not signed in", 1);
    try {
      expect(await new GhPullRequestClient().state("u", tmpdir())).toEqual({ state: "unreadable", reason: "not signed in" });
    } finally { restore(); }
    restore = withGh("DRAFT");
    try {
      expect(await new GhPullRequestClient().state("u", tmpdir())).toMatchObject({ state: "unreadable" });
    } finally { restore(); }
  });
});

describe("the commit a run starts from", () => {
  /** A repository whose `origin` has the same `main`, and a second clone for moving the remote ahead. */
  async function withRemote() {
    const repo = await initRepo();
    const bare = await addBareRemote(repo);
    await sh(repo, ["push", "-q", "origin", "main"]);
    const other = realpathSync(mkdtempSync(join(tmpdir(), "other-")));
    await sh(other, ["clone", "-q", "-b", "main", bare, "."]);
    await sh(other, ["config", "user.email", "t@example.com"]);
    await sh(other, ["config", "user.name", "Test"]);
    /** Commit on the remote through the second clone. */
    const advance = async (file: string) => {
      put(other, file, "merged on the remote\n");
      await sh(other, ["add", "."]);
      await sh(other, ["commit", "-qm", `add ${file}`]);
      await sh(other, ["push", "-q", "origin", "main"]);
      return sh(other, ["rev-parse", "HEAD"]);
    };
    return { repo, bare, advance };
  }
  const start = async (repo: string) => {
    let base: (BaseResolution & { branch: string }) | undefined;
    const ws = await createWorkspace(repo, "run1", { fetchBase: true, onBase: (b) => { base = b; } });
    return { ws, base: base! };
  };

  // scenario: project-base-branch/local-base-is-behind-the-remote
  it("starts from the remote tip when the local base branch is behind, and leaves the local branch alone", async () => {
    const { repo, advance } = await withRemote();
    const localBefore = await sh(repo, ["rev-parse", "main"]);
    const remoteTip = await advance("merged.txt");

    const { ws, base } = await start(repo);

    expect(ws.baseCommit).toBe(remoteTip);
    expect(base).toMatchObject({ source: "origin", leftOut: 0, commit: remoteTip });
    expect(existsSync(join(ws.path, "merged.txt"))).toBe(true);
    expect(await sh(repo, ["rev-parse", "main"])).toBe(localBefore);
    expect(await sh(repo, ["status", "--porcelain"])).toBe("");
  });

  // scenario: project-base-branch/local-base-has-commits-the-remote-lacks
  it("starts from the remote tip and reports the commits left out when the local base branch is ahead", async () => {
    const { repo } = await withRemote();
    const remoteTip = await sh(repo, ["rev-parse", "origin/main"]);
    put(repo, "local-only.txt", "not pushed\n");
    await sh(repo, ["add", "."]);
    await sh(repo, ["commit", "-qm", "local only"]);
    const localTip = await sh(repo, ["rev-parse", "main"]);

    const { ws, base } = await start(repo);

    expect(ws.baseCommit).toBe(remoteTip);
    expect(base).toMatchObject({ source: "origin", leftOut: 1 });
    expect(existsSync(join(ws.path, "local-only.txt"))).toBe(false);
    expect(await sh(repo, ["rev-parse", "main"])).toBe(localTip);
  });

  // scenario: project-base-branch/local-base-has-commits-the-remote-lacks
  it("starts from the remote tip when the local and remote base branches have diverged", async () => {
    const { repo, advance } = await withRemote();
    put(repo, "local-only.txt", "not pushed\n");
    await sh(repo, ["add", "."]);
    await sh(repo, ["commit", "-qm", "local only"]);
    const remoteTip = await advance("merged.txt");

    const { ws, base } = await start(repo);

    expect(ws.baseCommit).toBe(remoteTip);
    expect(base).toMatchObject({ source: "origin", leftOut: 1 });
    expect(existsSync(join(ws.path, "merged.txt"))).toBe(true);
    expect(existsSync(join(ws.path, "local-only.txt"))).toBe(false);
  });

  // scenario: project-base-branch/no-remote
  it("starts from the local base branch when there is no origin remote", async () => {
    const repo = await initRepo();
    const { ws, base } = await start(repo);
    expect(ws.baseCommit).toBe(await sh(repo, ["rev-parse", "main"]));
    expect(base).toMatchObject({ source: "local", leftOut: 0, reason: "no-remote" });
  });

  // scenario: project-base-branch/remote-cannot-be-read
  it("starts from the local base branch when the remote cannot be read", async () => {
    const { repo, bare } = await withRemote();
    rmSync(bare, { recursive: true, force: true });
    const { ws, base } = await start(repo);
    expect(ws.baseCommit).toBe(await sh(repo, ["rev-parse", "main"]));
    expect(base).toMatchObject({ source: "local", reason: "unreachable" });
  });

  // scenario: project-base-branch/remote-cannot-be-read
  it("gives up on a fetch that takes longer than its limit instead of waiting", async () => {
    const { repo } = await withRemote();
    await sh(repo, ["remote", "set-url", "origin", "ssh://git@example.invalid/x.git"]);
    const saved = process.env.GIT_SSH_COMMAND;
    process.env.GIT_SSH_COMMAND = "sleep 30 #";
    const started = Date.now();
    try {
      const base = await resolveBase(repo, "main", { timeoutMs: 300 });
      expect(base).toMatchObject({ source: "local", reason: "unreachable" });
      expect(Date.now() - started).toBeLessThan(10_000);
    } finally {
      if (saved === undefined) delete process.env.GIT_SSH_COMMAND;
      else process.env.GIT_SSH_COMMAND = saved;
    }
  });

  it("starts from the local base branch when origin has no such branch yet", async () => {
    const repo = await initRepo();
    await addBareRemote(repo); // nothing pushed
    const { base } = await start(repo);
    expect(base).toMatchObject({ source: "local", reason: "missing" });
  });

  it("keeps the archive flow strict: it fails rather than falling back when it cannot read the remote", async () => {
    const { repo, bare } = await withRemote();
    rmSync(bare, { recursive: true, force: true });
    await expect(createWorkspace(repo, "run1", { fromRemote: true })).rejects.toThrow(GitError);
  });
});
