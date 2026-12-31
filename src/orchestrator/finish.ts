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

import { existsSync, lstatSync, readdirSync, realpathSync, rmdirSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { acquireRunLock, isRunDriven, RunBusyError } from "../run/lock.js";
import type { Run } from "../schemas/run.js";
import { planNotArchived, readEvents } from "../trace/events.js";
import { EventLog } from "../trace/log.js";
import { runFiles } from "../trace/paths.js";
import { FACTORY_VERSION } from "../version.js";
import { removeTree } from "../workspace/export.js";
import { removeEnrolment } from "../watch/registry.js";
import { git, GitError, testerRoot } from "../workspace/git.js";
import { snapshotRoot } from "../workspace/snapshot.js";
import type { DriveDeps } from "./drive.js";

/** The run cannot be finished now, and the message says why. Nothing has been removed. */
export class FinishRefusedError extends Error {}

export type FinishDeps = Pick<DriveDeps, "repo" | "home" | "store" | "prClient" | "clock">;

export interface FinishPreview {
  worktrees: { path: string; bytes: number; dirty: boolean }[];
  branches: string[];
  /** The run's snapshot files. */
  snapshots: string[];
  /** The tester's folder that a failed save left. */
  testsDir?: string;
  freedBytes: number;
  /** Finished, and nothing is left to remove. */
  alreadyFinished: boolean;
  /** The pull request has merged and `archive-plan` has not archived the plan. */
  planNotArchived: boolean;
}

type Finished = NonNullable<Run["finished"]>;

interface Listed {
  path: string;
  branch?: string;
}

/** What belongs to the run and is still there, and every worktree git knows. */
interface Left {
  worktrees: Listed[];
  branches: { name: string; commit: string }[];
  all: Listed[];
}

/** The path with symbolic links resolved, also when its last parts no longer exist. */
function realPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    const parent = dirname(path);
    return parent === path ? resolve(path) : join(realPath(parent), basename(path));
  }
}

function isLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

async function listWorktrees(repo: string): Promise<Listed[]> {
  const listed: Listed[] = [];
  for (const line of (await git(repo, ["worktree", "list", "--porcelain"])).split("\n")) {
    if (line.startsWith("worktree ")) listed.push({ path: line.slice("worktree ".length) });
    else if (line.startsWith("branch refs/heads/")) listed.at(-1)!.branch = line.slice("branch refs/heads/".length);
  }
  return listed;
}

/** The commit a ref points to, and the ref it names when it is symbolic; undefined when there is no such ref. */
async function readRef(repo: string, ref: string): Promise<{ commit: string; target: string } | undefined> {
  const listing = await git(repo, ["for-each-ref", "--format=%(refname) %(objectname) %(symref)", ref]);
  const found = listing.split("\n").map((line) => line.split(" ")).find(([name]) => name === ref);
  return found && { commit: found[1]!, target: found[2] ?? "" };
}

/**
 * The branch and folder pairs a finish may remove. Once a finish has completed, only what `archive-plan` creates is
 * left to it: a run branch or worktree made again since then belongs to whoever made it.
 */
function places(run: Run): [branch: string, path: string][] {
  if (!run.workspace) return [];
  const { path, branch } = run.workspace;
  const archive: [string, string] = [`${branch}-archive`, `${path}-archive`];
  return run.finished?.completedAt ? [archive] : [[branch, path], archive];
}

async function findLeft(run: Run): Promise<Left> {
  if (!run.workspace) return { worktrees: [], branches: [], all: [] };
  const { repo } = run.workspace;
  const all = await listWorktrees(repo);
  const worktrees = places(run).flatMap(([, path]) => all.filter((w) => realPath(w.path) === realPath(path)));
  const branches: Left["branches"] = [];
  for (const [name] of places(run)) {
    const ref = await readRef(repo, `refs/heads/${name}`);
    // Deleting through a symbolic ref would delete the branch it names.
    if (ref?.target) throw new FinishRefusedError(`branch ${name} is a symbolic ref to ${ref.target}; remove it with \`git symbolic-ref --delete refs/heads/${name}\` first`);
    if (ref) branches.push({ name, commit: ref.commit });
  }
  return { worktrees, branches, all };
}

/** The file sizes under a directory, without following symbolic links. */
function sizeOf(path: string): number {
  try {
    const stat = lstatSync(path);
    if (!stat.isDirectory()) return stat.size;
    return readdirSync(path).reduce((sum, name) => sum + sizeOf(join(path, name)), 0);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0;
    throw error;
  }
}

async function isDirty(path: string): Promise<boolean> {
  try {
    lstatSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
  // Asked for explicitly, so that a `status.showUntrackedFiles=no` setting cannot hide files about to be deleted.
  return (await git(path, ["status", "--porcelain", "--untracked-files=normal"])) !== "";
}

/** Refuse unless every worktree and branch is where the factory left it. */
function checkPlaces(run: Run, left: Left): void {
  for (const [name, home] of places(run)) {
    const expected = realPath(home);
    // A link in place of the worktree would make another checkout pass for the run's own.
    if (isLink(home)) throw new FinishRefusedError(`${home} is a symbolic link to ${expected}, not the run's worktree; remove the link first`);
    const own = left.worktrees.find((w) => realPath(w.path) === expected);
    if (own && own.branch !== name) {
      throw new FinishRefusedError(`worktree ${own.path} is not on ${name} (it is on ${own.branch ?? "a detached commit"}); switch it back first`);
    }
    const elsewhere = left.all.find((w) => w.branch === name && realPath(w.path) !== expected);
    if (elsewhere) throw new FinishRefusedError(`branch ${name} is checked out in ${elsewhere.path}; switch that folder to another branch first`);
  }
  // Removing a folder takes everything below it, and git calls an ignored checkout in there clean.
  for (const { path } of left.worktrees) {
    const inside = left.all.find((w) => realPath(w.path).startsWith(realPath(path) + sep));
    if (inside) throw new FinishRefusedError(`worktree ${inside.path} is inside ${path}; move it with \`git worktree move\` or remove it first`);
  }
  if (run.finished && !run.finished.completedAt) {
    for (const b of left.branches) {
      const saved = run.finished.branches.find((s) => s.name === b.name);
      if (saved && saved.commit !== b.commit) {
        throw new FinishRefusedError(`branch ${b.name} has moved since the finish that was interrupted (it was at ${saved.commit}); put it back first`);
      }
    }
  }
}

/**
 * Refuse unless the tester's folder in the run's record is one the factory made for this run and task: the record is
 * a file on disk, and finishing deletes the folder it names with everything in it.
 */
async function checkTesterFolder(run: Run): Promise<void> {
  const { testsDir, taskId = "" } = run.unsavedWork ?? {};
  if (!testsDir) return;
  const prefix = `${run.id}-${taskId.replace(/[^A-Za-z0-9._-]/g, "_")}-`;
  const name = basename(testsDir);
  const own = run.workspace
    && name.startsWith(prefix) && /^[0-9a-f]{6}$/.test(name.slice(prefix.length))
    && realPath(dirname(testsDir)) === realPath(await testerRoot(run.workspace.repo))
    && !isLink(testsDir);
  if (!own) throw new FinishRefusedError(`${testsDir} is recorded as the tester's folder of run ${run.id}, but is not one the factory made for it, so nothing was removed`);
}

/** The run's folder of snapshots, unless the repository has no snapshots folder of its own. */
async function snapshotFolder(run: Run): Promise<{ root: string; folder: string; files: string[] } | undefined> {
  if (!run.workspace) return undefined;
  const root = await snapshotRoot(run.workspace.repo);
  if (!lstatSync(root, { throwIfNoEntry: false })?.isDirectory()) return undefined;
  const folder = join(root, run.id);
  const own = lstatSync(folder, { throwIfNoEntry: false })?.isDirectory();
  return { root, folder, files: own ? readdirSync(folder).sort().map((name) => join(folder, name)) : [] };
}

/** The run's saved work that finishing deletes, with its size. */
async function savedWork(run: Run): Promise<{ path: string; bytes: number }[]> {
  const testsDir = run.unsavedWork?.testsDir;
  const paths = [...(await snapshotFolder(run))?.files ?? [], ...(testsDir && existsSync(testsDir) ? [testsDir] : [])];
  return paths.map((path) => ({ path, bytes: sizeOf(path) }));
}

/**
 * Delete the run's snapshots and the tester's folder, and the snapshots folder once it holds nothing. Each pending path
 * is counted only once it is gone.
 */
async function removeSavedWork(run: Run, record: Finished, save: () => void): Promise<void> {
  // Only what is found as the run's own is deleted: the pending list is read back from a file on disk.
  const present = new Set((await savedWork(run)).map((s) => s.path));
  for (const pending of record.pendingSaved ?? []) {
    if (present.has(pending.path)) removeTree(pending.path);
    // A path already listed as removed has had its bytes counted, though it was still there.
    if (!record.removed.includes(pending.path)) {
      record.removed = [...record.removed, pending.path];
      record.freedBytes += pending.bytes;
    }
    record.pendingSaved = record.pendingSaved!.filter((p) => p.path !== pending.path);
    save();
  }
  delete record.pendingSaved;
  const saved = await snapshotFolder(run);
  if (!saved) return;
  removeTree(saved.folder);
  try {
    rmdirSync(saved.root);
  } catch (error) {
    // Another run's snapshots keep it.
    if (!["ENOTEMPTY", "EEXIST", "ENOENT"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
  }
}

/** Every check that must pass before anything is removed. Changes nothing. */
async function check(deps: FinishDeps, run: Run, discard: boolean) {
  if (run.state !== "done" && run.state !== "failed") {
    throw new FinishRefusedError(`run ${run.id} is ${run.state}; only a done or failed run can be finished`);
  }
  await checkTesterFolder(run);
  let left = await findLeft(run);
  if (run.finished?.completedAt && left.worktrees.length === 0 && left.branches.length === 0) {
    return { left, worktrees: [], pullRequest: run.finished.pullRequest, alreadyFinished: true };
  }

  let pullRequest: Finished["pullRequest"] = "none";
  const url = run.pullRequestUrl;
  if (url) {
    const unreadable = (reason: string) => new FinishRefusedError(`cannot tell whether ${url} is still open: ${reason}`);
    const pr = await deps.prClient.state(url, run.workspace?.repo ?? deps.repo).catch((error: unknown) => {
      throw unreadable(error instanceof Error ? error.message : String(error));
    });
    if (pr.state === "unreadable") throw unreadable(pr.reason);
    if (pr.state === "open") throw new FinishRefusedError(`the pull request is still open (${url}); merge or close it first`);
    pullRequest = pr.state;
    // The host may have taken a while: look again, so the checks are of what is there now.
    left = await findLeft(run);
  }

  checkPlaces(run, left);
  const worktrees: FinishPreview["worktrees"] = [];
  for (const w of left.worktrees) {
    const dirty = await isDirty(w.path);
    if (dirty && !discard) {
      throw new FinishRefusedError(`worktree ${w.path} has uncommitted changes or untracked files; \`software-factory finish ${run.id} --discard\` deletes them`);
    }
    worktrees.push({ path: w.path, bytes: sizeOf(w.path), dirty });
  }
  return { left, worktrees, pullRequest, alreadyFinished: false };
}

export async function inspectFinish(deps: FinishDeps, runId: string, options: { discard?: boolean } = {}): Promise<FinishPreview> {
  const run = deps.store.load(runId);
  if (isRunDriven(deps.store, runId)) throw new RunBusyError(`run ${runId} is already running (it is in use by another process)`);
  const found = await check(deps, run, options.discard ?? false);
  const testsDir = run.unsavedWork?.testsDir;
  return {
    worktrees: found.worktrees,
    branches: found.left.branches.map((b) => b.name),
    snapshots: (await snapshotFolder(run))?.files ?? [],
    ...(testsDir && existsSync(testsDir) ? { testsDir } : {}),
    freedBytes: [...found.worktrees, ...await savedWork(run)].reduce((sum, w) => sum + w.bytes, 0),
    alreadyFinished: found.alreadyFinished,
    planNotArchived: found.pullRequest === "merged" && planNotArchived(run, readEvents(runFiles(deps.store, runId).events)),
  };
}

/** Keep the branch's last commit reachable. A saved ref is never moved: another commit gets a ref of its own. */
async function saveRef(repo: string, branch: string, commit: string): Promise<string> {
  let ref = `refs/factory/finished/${branch.replace(/^factory\//, "")}`;
  try {
    let current = await readRef(repo, ref);
    if (current && current.commit !== commit) {
      ref = `${ref}-${commit.slice(0, 12)}`;
      current = await readRef(repo, ref);
    }
    // A symbolic ref keeps nothing of its own: it dangles once the branch it names is deleted.
    if (current?.target) throw new FinishRefusedError(`could not save ${ref}, so nothing was removed: it is a symbolic ref to ${current.target}`);
    // The empty old value makes git create the ref only if it does not exist.
    if (current?.commit !== commit) await git(repo, ["update-ref", "--no-deref", ref, commit, ""]);
  } catch (error) {
    if (error instanceof GitError) throw new FinishRefusedError(`could not save ${ref}, so nothing was removed: ${error.message}`);
    throw error;
  }
  return ref;
}

/** The run branch's commits and change size, as they were before anything was removed. */
async function history(run: Run, left: Left): Promise<Pick<Finished, "commits" | "diff">> {
  const diff = { files: 0, insertions: 0, deletions: 0 };
  const tip = left.branches.find((b) => b.name === run.workspace?.branch)?.commit;
  if (!run.workspace || !tip) return { commits: [], diff };
  const { repo, baseCommit } = run.workspace;
  const log = await git(repo, ["log", "--reverse", "--format=%H%x09%s", `${baseCommit}..${tip}`]);
  const commits = log.split("\n").filter(Boolean).map((line) => {
    const [sha, ...subject] = line.split("\t");
    return { sha: sha!, subject: subject.join("\t") };
  });
  for (const line of (await git(repo, ["diff", "--numstat", baseCommit, tip])).split("\n").filter(Boolean)) {
    const [added, deleted] = line.split("\t");
    diff.files++;
    // Git prints "-" for the lines of a binary file.
    diff.insertions += Number(added) || 0;
    diff.deletions += Number(deleted) || 0;
  }
  return { commits, diff };
}

/**
 * Remove a done or failed run's worktrees, local branches and saved work, keeping its history and its commits. The record is
 * saved before anything is removed, so a finish that stops halfway is completed by finishing the run again.
 */
export async function finishRun(
  deps: FinishDeps,
  runId: string,
  options: { by: string; via: "cli" | "dashboard"; discard?: boolean },
): Promise<{ run: Run; alreadyFinished: boolean }> {
  deps.store.load(runId); // an unknown run is reported as such, not as a lock that cannot be written
  const release = acquireRunLock(deps.store, runId, options.via);
  try {
    return await finishLocked(deps, runId, options);
  } finally {
    release();
  }
}

async function finishLocked(deps: FinishDeps, runId: string, options: { by: string; via: "cli" | "dashboard"; discard?: boolean }) {
  const { store } = deps;
  const clock = deps.clock ?? (() => new Date());
  const run = store.load(runId);
  const discard = options.discard ?? false;
  const found = await check(deps, run, discard);
  if (found.alreadyFinished) return { run, alreadyFinished: true };
  const { left } = found;
  const repo = run.workspace?.repo ?? deps.repo;

  // `completedAt` is carried over: should this cleanup stop halfway, the next attempt must still leave the run's own
  // branch and worktree alone (see `places`).
  const earlier = run.finished;
  const branches = new Map(earlier?.branches.map((b) => [b.name, b]));
  for (const b of left.branches) branches.set(b.name, { ...b, ref: await saveRef(repo, b.name, b.commit) });
  const record: Finished = {
    ...(earlier ?? { by: options.by, via: options.via, at: clock().toISOString(), ...(await history(run, left)), removed: [], freedBytes: 0 }),
    pullRequest: found.pullRequest,
    branches: [...branches.values()],
  };
  const save = () => store.save({ ...run, finished: record });
  const count = (path: string, bytes: number) => {
    record.removed = [...new Set([...record.removed, path])];
    record.freedBytes += bytes;
    delete record.removing;
  };
  // An earlier attempt stopped while removing a worktree. If git no longer lists it, it is gone: count it now.
  // Otherwise it is removed again below.
  const pending = record.removing;
  if (pending && !found.worktrees.some((w) => w.path === pending.path)) count(pending.path, pending.bytes);
  // Saved work is sized while it is all still there. A retried finish keeps the sizes it took then.
  const pendingSaved = new Map(record.pendingSaved?.map((p) => [p.path, p.bytes]));
  for (const { path, bytes } of await savedWork(run)) {
    if (!pendingSaved.has(path)) pendingSaved.set(path, bytes);
  }
  record.pendingSaved = [...pendingSaved].map(([path, bytes]) => ({ path, bytes }));
  save();
  // The run may have been enrolled under either path, when the command was started in another worktree.
  for (const at of new Set([deps.repo, repo])) removeEnrolment(deps.home, at, runId);

  for (const worktree of found.worktrees) {
    // A removal that stopped partway has already deleted files, so the size saved then is the fuller one.
    const bytes = Math.max(worktree.bytes, pending?.path === worktree.path ? pending.bytes : 0);
    record.removing = { path: worktree.path, bytes };
    save();
    await git(repo, ["worktree", "remove", ...(discard ? ["--force"] : []), worktree.path]);
    count(worktree.path, bytes);
    save();
  }
  for (const branch of left.branches) {
    await git(repo, ["update-ref", "--no-deref", "-d", `refs/heads/${branch.name}`, branch.commit]);
    // A branch that never tracked a remote has no section to remove.
    await git(repo, ["config", "--remove-section", `branch.${branch.name}`]).catch(() => "");
  }

  await removeSavedWork(run, record, save);
  const log = new EventLog(runFiles(store, runId).events, runId, { factory: FACTORY_VERSION }, clock);
  if (!log.read().some((e) => e.type === "run.finished")) {
    log.append({
      type: "run.finished",
      data: { by: record.by, via: record.via, pullRequest: record.pullRequest, branches: record.branches.length, freedBytes: record.freedBytes },
    });
  }
  record.completedAt = clock().toISOString();
  return { run: store.save({ ...run, snapshots: undefined, unsavedWork: undefined, finished: record }), alreadyFinished: false };
}
