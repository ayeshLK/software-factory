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

import { existsSync, realpathSync, rmSync } from "node:fs";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { runCommand } from "../platform/index.js";
import type { Workspace } from "../schemas/run.js";

export class GitError extends Error {}
export class NotAGitRepositoryError extends GitError {}
export class WorkspaceMissingError extends GitError {}

export async function git(cwd: string, args: string[], signal?: AbortSignal): Promise<string> {
  const r = await runCommand("git", args, { cwd, signal });
  signal?.throwIfAborted();
  if (r.code !== 0) throw new GitError(`git ${args.join(" ")} failed in ${cwd}: ${(r.stderr || r.stdout).trim()}`);
  return r.stdout.trim();
}

/** The names of a `-z` list, exactly as git printed them: trimming would take a first name's leading whitespace. */
export async function gitNames(cwd: string, args: string[]): Promise<string[]> {
  const r = await runCommand("git", args, { cwd });
  if (r.code !== 0) throw new GitError(`git ${args.join(" ")} failed in ${cwd}: ${(r.stderr || r.stdout).trim()}`);
  return r.stdout.split("\0").filter(Boolean);
}

/** The factory's own directory inside the repository's git directory: run state and archives live here, out of `git status`. Agents never write here. */
export async function factoryDir(repo: string, signal?: AbortSignal): Promise<string> {
  const common = await git(repo, ["rev-parse", "--git-common-dir"], signal);
  return join(resolve(repo, common), "factory");
}

/**
 * Where run worktrees live: the per-user data directory, one folder per repository. They must NOT be inside `.git`:
 * Claude Code treats everything under `.git/` as sensitive and refuses to let an agent write there, so a worktree
 * inside it is unusable. They are still invisible to the user's `git status`, and `git worktree` tracks them.
 */
export async function worktreeRoot(repo: string, env: NodeJS.ProcessEnv = process.env): Promise<string> {
  return join(dataRoot(env), "worktrees", repoFolder(repo));
}

/**
 * Where a parallel task's tester works: a folder beside the run worktrees and not inside them, so denying the
 * worktree folder to the tester does not deny it its own files.
 */
export async function testerRoot(repo: string, env: NodeJS.ProcessEnv = process.env): Promise<string> {
  return join(dataRoot(env), "testers", repoFolder(repo));
}

function dataRoot(env: NodeJS.ProcessEnv): string {
  return join(env.XDG_DATA_HOME || join(homedir(), ".local", "share"), "software-factory");
}

function repoFolder(repo: string): string {
  const real = realpathSync(repo);
  return `${basename(real).replace(/[^A-Za-z0-9._-]/g, "_")}-${createHash("sha1").update(real).digest("hex").slice(0, 8)}`;
}

async function refExists(repo: string, ref: string): Promise<boolean> {
  return (await runCommand("git", ["rev-parse", "--verify", "-q", `${ref}^{commit}`], { cwd: repo })).code === 0;
}

/**
 * The branch pull requests target and runs start from. In order: the explicit setting, the remote's default
 * branch, a local main or master, git's configured default branch, and only then the checked-out branch.
 */
export async function detectBaseBranch(repo: string, explicit?: string): Promise<string> {
  if (explicit) {
    if (!(await refExists(repo, explicit)) && !(await refExists(repo, `origin/${explicit}`))) {
      throw new GitError(`configured base branch "${explicit}" does not exist in ${repo}`);
    }
    return explicit;
  }
  const remoteHead = await runCommand("git", ["symbolic-ref", "--short", "-q", "refs/remotes/origin/HEAD"], { cwd: repo });
  if (remoteHead.code === 0 && remoteHead.stdout.trim().startsWith("origin/")) return remoteHead.stdout.trim().slice("origin/".length);
  for (const name of ["main", "master"]) if (await refExists(repo, name)) return name;
  const configured = await runCommand("git", ["config", "--get", "init.defaultBranch"], { cwd: repo });
  const name = configured.stdout.trim();
  if (name && (await refExists(repo, name))) return name;
  const head = await runCommand("git", ["symbolic-ref", "--short", "-q", "HEAD"], { cwd: repo });
  if (head.code === 0 && head.stdout.trim()) return head.stdout.trim();
  throw new GitError("could not determine the base branch; set baseBranch in the configuration");
}

/** How long a run waits for `origin` when it starts, before it uses the local base branch. */
export const BASE_FETCH_TIMEOUT_MS = 30_000;

/** Where a run's base came from. `reason` is set when the local branch was used although `origin` exists or was expected. */
export interface BaseResolution {
  commit: string;
  source: "origin" | "local";
  /** Commits on the local base branch that `origin/<base>` lacks, so the run does not include them. */
  leftOut: number;
  reason?: "no-remote" | "unreachable" | "missing";
}

/**
 * The commit a run starts from: the tip of `origin/<base>` fetched now, whatever the local branch holds, so a local
 * branch that nobody pulled cannot make a run start behind. Only the remote-tracking ref moves; no local branch does.
 * Without an `origin` remote, or when it cannot be read within the limit (it never prompts), the local branch is used.
 */
export async function resolveBase(repo: string, base: string, options: { timeoutMs?: number } = {}): Promise<BaseResolution> {
  const local = (await refExists(repo, base)) ? base : undefined;
  const remotes = (await git(repo, ["remote"])).split("\n").filter(Boolean);
  const useLocal = async (reason: NonNullable<BaseResolution["reason"]>): Promise<BaseResolution> => {
    const tracked = `origin/${base}`;
    const ref = local ?? (await refExists(repo, tracked) ? tracked : undefined);
    if (!ref) throw new GitError(`the base branch "${base}" does not exist in ${repo}`);
    return { commit: await git(repo, ["rev-parse", `${ref}^{commit}`]), source: local ? "local" : "origin", leftOut: 0, reason };
  };
  if (!remotes.includes("origin")) return useLocal("no-remote");

  const fetched = await runCommand("git", ["fetch", "-q", "origin", base], {
    cwd: repo,
    timeoutMs: options.timeoutMs ?? BASE_FETCH_TIMEOUT_MS,
    // A prompt for a password, passphrase or host key would wait for a person who is not there: fail instead.
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND ?? "ssh -o BatchMode=yes" },
  }).catch(() => undefined);
  if (!fetched || fetched.code !== 0) {
    return useLocal(fetched && /couldn't find remote ref/i.test(fetched.stderr) ? "missing" : "unreachable");
  }
  const commit = await git(repo, ["rev-parse", `origin/${base}^{commit}`]);
  const leftOut = local ? Number(await git(repo, ["rev-list", "--count", `origin/${base}..${local}`])) : 0;
  return { commit, source: "origin", leftOut };
}

/**
 * Create the run's own worktree and branch, starting from the tip of the base branch (not from whatever is
 * checked out), so the pull request contains only the run's work. The user's working tree, index and checked-out
 * branch are not touched, whatever state they are in.
 */
export async function createWorkspace(
  repoPath: string,
  runId: string,
  options: {
    baseBranch?: string;
    /** Fetch the base from `origin` and start from it, not from the local branch, which may not have pulled a merge. Fails when it cannot. */
    fromRemote?: boolean;
    /** Start from the fetched `origin/<base>`, or from the local branch when `origin` is missing or cannot be read. Reports which. */
    fetchBase?: boolean;
    onBase?: (base: BaseResolution & { branch: string }) => void;
  } = {},
): Promise<Workspace> {
  const probe = await runCommand("git", ["rev-parse", "--show-toplevel"], { cwd: repoPath });
  if (probe.code !== 0) {
    throw new NotAGitRepositoryError(`${repoPath} is not inside a git repository; the factory needs one to isolate each run`);
  }
  const repo = realpathSync(probe.stdout.trim());
  if (!(await refExists(repo, "HEAD"))) throw new GitError("the repository has no commits yet; make an initial commit first");
  const baseBranch = await detectBaseBranch(repo, options.baseBranch);
  let baseCommit: string;
  if (options.fetchBase && !options.fromRemote) {
    const base = await resolveBase(repo, baseBranch);
    options.onBase?.({ ...base, branch: baseBranch });
    baseCommit = base.commit;
  } else {
    if (options.fromRemote) await git(repo, ["fetch", "-q", "origin", baseBranch]);
    // Prefer the local branch; fall back to the remote-tracking one when there is no local copy. From the remote, only the remote's.
    const startRef = !options.fromRemote && (await refExists(repo, baseBranch)) ? baseBranch : `origin/${baseBranch}`;
    baseCommit = await git(repo, ["rev-parse", `${startRef}^{commit}`]);
  }
  const branch = `factory/${runId}`;
  const path = join(await worktreeRoot(repo), runId);
  await git(repo, ["worktree", "add", "-b", branch, path, baseCommit]);
  return { repo, path: realpathSync(path), branch, baseBranch, baseCommit };
}

/** Commit whatever changed, if anything did. Returns whether a commit was made. */
export async function commitIfDirty(ws: Workspace, message: string): Promise<boolean> {
  if (!(await git(ws.path, ["status", "--porcelain"]))) return false;
  await git(ws.path, ["add", "-A"]);
  await git(ws.path, ["commit", "-q", "-m", message]);
  return true;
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

/**
 * Drop uncommitted work that has been saved. Untracked files go first, while the ignore rules that the save went by are
 * still in place: undoing an edit of them first would let a file that was left out of the save be removed.
 */
export async function removeSetAside(ws: Workspace): Promise<void> {
  await git(ws.path, ["clean", "-fdq"]);
  await git(ws.path, ["reset", "--hard", "-q", "HEAD"]);
}

/** A short identity of the branch as it stands: the head commit plus every uncommitted change. Equal fingerprints mean nothing was fixed in between. */
export async function branchFingerprint(cwd: string): Promise<string> {
  const head = await git(cwd, ["rev-parse", "HEAD"]);
  const status = await git(cwd, ["status", "--porcelain"]);
  const diff = await runCommand("git", ["diff", "HEAD"], { cwd });
  return `${head.slice(0, 12)}-${createHash("sha256").update(status).update("\0").update(diff.stdout).digest("hex").slice(0, 12)}`;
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

/**
 * Undo changes to specific paths.
 * - source "head": back to the last commit; files that are not in it are removed.
 * - source "index": back to what is staged (the state the factory staged for review); files not staged are removed.
 */
export async function revertPaths(ws: Workspace, paths: readonly string[], source: "head" | "index" = "head"): Promise<void> {
  for (const p of paths) {
    if (source === "head") {
      const inHead = await runCommand("git", ["cat-file", "-e", `HEAD:${p}`], { cwd: ws.path });
      if (inHead.code === 0) {
        await git(ws.path, ["checkout", "HEAD", "--", p]);
        continue;
      }
      await runCommand("git", ["rm", "--cached", "-q", "-f", "--ignore-unmatch", "--", p], { cwd: ws.path });
    } else {
      const staged = await runCommand("git", ["ls-files", "--error-unmatch", "--", p], { cwd: ws.path });
      if (staged.code === 0) {
        await git(ws.path, ["checkout", "--", p]);
        continue;
      }
    }
    rmSync(join(ws.path, p), { force: true, recursive: true });
  }
}

/** Everything changed since HEAD, as one diff, including new files. Truncated for an agent's context. */
export async function diffForReview(ws: Workspace, maxChars = 60_000): Promise<string> {
  await git(ws.path, ["add", "-A"]);
  const diff = await git(ws.path, ["diff", "--cached", "HEAD"]);
  return diff.length > maxChars ? `${diff.slice(0, maxChars)}\n... (diff truncated at ${maxChars} characters)` : diff;
}
