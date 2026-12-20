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

import { existsSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { runCommand } from "../platform/index.js";
import type { Workspace } from "../schemas/run.js";

export class GitError extends Error {}
export class NotAGitRepositoryError extends GitError {}
export class WorkspaceMissingError extends GitError {}

export async function git(cwd: string, args: string[]): Promise<string> {
  const r = await runCommand("git", args, { cwd });
  if (r.code !== 0) throw new GitError(`git ${args.join(" ")} failed in ${cwd}: ${(r.stderr || r.stdout).trim()}`);
  return r.stdout.trim();
}

/** Worktrees live inside the repository's git directory, so they never show up in the user's `git status`. */
async function worktreeRoot(repo: string): Promise<string> {
  const common = await git(repo, ["rev-parse", "--git-common-dir"]);
  return join(resolve(repo, common), "factory", "worktrees");
}

/**
 * Create the run's own worktree and branch from the repository's current commit.
 * The user's working tree, index and branch are not touched, whatever state they are in.
 */
export async function createWorkspace(repoPath: string, runId: string): Promise<Workspace> {
  const probe = await runCommand("git", ["rev-parse", "--show-toplevel"], { cwd: repoPath });
  if (probe.code !== 0) {
    throw new NotAGitRepositoryError(`${repoPath} is not inside a git repository; the factory needs one to isolate each run`);
  }
  const repo = realpathSync(probe.stdout.trim());
  const baseCommit = await git(repo, ["rev-parse", "HEAD"]).catch(() => {
    throw new GitError("the repository has no commits yet; make an initial commit first");
  });
  const head = await runCommand("git", ["symbolic-ref", "--short", "-q", "HEAD"], { cwd: repo });
  const baseBranch = head.code === 0 && head.stdout.trim() ? head.stdout.trim() : "main";
  const branch = `factory/${runId}`;
  const path = join(await worktreeRoot(repo), runId);
  await git(repo, ["worktree", "add", "-b", branch, path, baseCommit]);
  return { repo, path: realpathSync(path), branch, baseBranch, baseCommit };
}

/** One commit per completed task, referencing the task. Empty commits are kept so every task is on record. */
export async function commitTask(ws: Workspace, task: { id: string; description: string }): Promise<string> {
  await git(ws.path, ["add", "-A"]);
  const subject = `task ${task.id}: ${task.description}`.slice(0, 100);
  await git(ws.path, ["commit", "--allow-empty", "-q", "-m", subject]);
  return git(ws.path, ["rev-parse", "HEAD"]);
}

/** Drop everything not yet committed, so an abandoned task leaves nothing behind. */
export async function discardUncommitted(ws: Workspace): Promise<void> {
  await git(ws.path, ["reset", "--hard", "-q", "HEAD"]);
  await git(ws.path, ["clean", "-fdq"]);
}

/** Keep the partial work of an interrupted attempt recoverable (as a stash) while giving the retry a clean tree. */
export async function stashInterrupted(ws: Workspace, label: string): Promise<boolean> {
  const dirty = await git(ws.path, ["status", "--porcelain"]);
  if (!dirty) return false;
  await git(ws.path, ["stash", "push", "-u", "-q", "-m", `factory: interrupted ${label}`]);
  return true;
}

/** Reuse a run's existing worktree and branch. Fails clearly if either is gone. */
export async function reuseWorkspace(ws: Workspace): Promise<Workspace> {
  if (!existsSync(ws.path)) throw new WorkspaceMissingError(`worktree ${ws.path} no longer exists`);
  const branch = await git(ws.path, ["rev-parse", "--abbrev-ref", "HEAD"]);
  if (branch !== ws.branch) {
    throw new WorkspaceMissingError(`worktree ${ws.path} is on ${branch}, expected ${ws.branch}`);
  }
  return ws;
}

export async function commitSubjects(ws: Workspace): Promise<string[]> {
  const out = await git(ws.path, ["log", "--format=%s", `${ws.baseCommit}..HEAD`]);
  return out ? out.split("\n").reverse() : [];
}
