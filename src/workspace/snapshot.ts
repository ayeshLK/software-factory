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

import { randomBytes } from "node:crypto";
import { chmodSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import type { AcceptedTests } from "../pipeline/parallel.js";
import { runCommand } from "../platform/index.js";
import type { Workspace } from "../schemas/run.js";
import { factoryDir, git, GitError, gitNames } from "./git.js";

/** A task's uncommitted work, kept as one patch against `commit`. */
export interface Snapshot {
  file: string;
  commit: string;
  files: number;
}

/**
 * Why a save failed, for the run record, which is exported. Git's own output can quote a file (a failing filter's, say),
 * so only the git command is named.
 */
export function saveFailure(error: unknown): string {
  if (!(error instanceof GitError)) return error instanceof Error ? error.message : String(error);
  const args = /^git (.*?) failed in /.exec(error.message)?.[1]?.split(" ") ?? [];
  const command = args.find((arg, i) => !arg.startsWith("-") && args[i - 1] !== "-c");
  return `git ${command ?? "command"} failed`;
}

/** A snapshot leaves out what git ignores, so an ignored file that was staged would be removed without a copy. */
export async function refuseStagedIgnored(ws: Workspace): Promise<void> {
  const added = new Set(await gitNames(ws.path, ["diff", "--cached", "--name-only", "--no-renames", "--diff-filter=A", "-z"]));
  const hidden = (await gitNames(ws.path, ["ls-files", "--cached", "--ignored", "--exclude-standard", "-z"])).filter((path) => added.has(path));
  if (hidden.length) throw new Error(`files that git ignores are staged (${hidden.join(", ")}); unstage them and approve again`);
}

/** The one folder that holds the snapshots of every run of the repository. */
export async function snapshotRoot(repo: string): Promise<string> {
  return join(await factoryDir(repo), "snapshots");
}

/**
 * Save the worktree's uncommitted work, with the accepted tests laid over it, as the task's next snapshot. The
 * worktree and its index are not touched. Returns nothing when there is nothing to save, and throws when the work
 * cannot be written or the written patch does not give it back.
 */
export async function saveSnapshot(ws: Workspace, runId: string, taskId: string, accepted?: AcceptedTests): Promise<Snapshot | undefined> {
  const scratch = mkdtempSync(join(tmpdir(), "factory-snapshot-"));
  try {
    const commit = await git(ws.path, ["rev-parse", "HEAD"]);
    await refuseUnreadableNames(ws);
    const objects = await scratchObjects(ws, scratch);
    const { tree: work, bytes } = await workTree(ws, commit, scratch, objects, accepted);
    if (work === (await git(ws.path, ["rev-parse", `${commit}^{tree}`]))) return undefined;
    const index = join(scratch, "work.index");
    const names = await withIndex(ws, index, ["diff-tree", "-r", "--no-renames", "--name-only", "-z", commit, work, "--"], objects);
    const changed = names.split("\0").filter(Boolean);

    const folder = ownFolder(await snapshotRoot(ws.repo), runId);
    // A task id may hold slashes, which must not lead out of the run's folder.
    const name = encodeURIComponent(taskId);
    const draft = join(folder, `.${name}.${randomBytes(4).toString("hex")}.tmp`);
    try {
      // Made before git writes it, so it is never readable by anyone else.
      writeFileSync(draft, "", { mode: 0o600, flag: "wx" });
      chmodSync(draft, 0o600);
      // Git writes the file itself, so bytes that are not UTF-8 never pass through a string.
      await withIndex(ws, index, [
        "diff", "--binary", "--full-index", "--no-renames", "--no-ext-diff", "--no-textconv", "--no-color",
        "--unified=3", "--submodule=short", "--src-prefix=a/", "--dst-prefix=b/", `--output=${draft}`, commit, work, "--",
      ], objects);
      await checkPatch(ws, commit, work, changed, bytes, draft, scratch, objects);
      return { file: publish(folder, name, draft), commit, files: changed.length };
    } finally {
      rmSync(draft, { force: true });
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/** The run's snapshot folder. A redirected one would put the patch, and the owner-only mode, somewhere else. */
function ownFolder(root: string, runId: string): string {
  const folder = join(root, runId);
  mkdirSync(dirname(root), { recursive: true });
  for (const dir of [root, folder]) {
    try {
      mkdirSync(dir, { mode: 0o700 });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    if (!lstatSync(dir).isDirectory()) throw new Error(`${dir} is not a folder of its own`);
  }
  chmodSync(folder, 0o700);
  return folder;
}

/**
 * An object store in the scratch folder that reads the repository's objects and takes every new one. A file's bytes as
 * they are on disk may hold what a clean filter keeps out of git, so nothing is ever written to the repository's store.
 */
async function scratchObjects(ws: Workspace, scratch: string): Promise<NodeJS.ProcessEnv> {
  const store = join(scratch, "objects");
  mkdirSync(join(store, "info"), { recursive: true });
  const common = resolve(ws.path, await git(ws.path, ["rev-parse", "--git-common-dir"]));
  writeFileSync(join(store, "info", "alternates"), `${join(common, "objects")}\n`);
  return { GIT_OBJECT_DIRECTORY: store };
}

/** Names are read as UTF-8, so changed work under other bytes could be taken for another file's. */
async function refuseUnreadableNames(ws: Workspace): Promise<void> {
  const changed = await git(ws.path, [...AS_ON_DISK, "--no-optional-locks", "status", "--porcelain", "-z", "--no-renames", "--untracked-files=all"]);
  if (changed.includes("\uFFFD")) throw new Error("a changed file has a name that is not valid UTF-8");
}

/** A person's settings could save a symlink or a change of case as something else, or name a missing order file. */
const AS_ON_DISK = ["-c", "core.symlinks=true", "-c", "core.ignoreCase=false", "-c", "diff.orderFile=/dev/null"];

/** Run git against a throwaway index, so the worktree's own index is left alone. */
async function withIndex(ws: Workspace, index: string, args: string[], env: NodeJS.ProcessEnv = {}): Promise<string> {
  const r = await runCommand("git", [...AS_ON_DISK, ...args], {
    cwd: env.GIT_WORK_TREE ?? ws.path,
    // `GIT_DIFF_OPTS` would override the patch's context lines.
    env: { ...process.env, GIT_DIFF_OPTS: undefined, ...env, GIT_INDEX_FILE: index },
  });
  if (r.code !== 0) throw new GitError(`git ${args.join(" ")} failed in ${ws.path}: ${(r.stderr || r.stdout).trim()}`);
  // Only the end: a NUL-delimited list may begin with a path's own space.
  return r.stdout.trimEnd();
}

interface Entry {
  mode: string;
  id: string;
}

/** The files of an index, by path. */
async function entries(ws: Workspace, index: string): Promise<Map<string, Entry>> {
  const listed = await withIndex(ws, index, ["ls-files", "--stage", "-z"]);
  return new Map(listed.split("\0").filter(Boolean).map((line) => {
    const tab = line.indexOf("\t");
    const [mode, id] = line.slice(0, tab).split(" ") as [string, string];
    return [line.slice(tab + 1), { mode, id }];
  }));
}

/** Keeps a command's arguments within the system's limit. */
function batches<T>(items: T[]): T[][] {
  return Array.from({ length: Math.ceil(items.length / 500) }, (_, i) => items.slice(i * 500, (i + 1) * 500));
}

/** Store each file's bytes as they are: no line-ending conversion and no clean filter. */
async function storeRaw(ws: Workspace, index: string, objects: NodeJS.ProcessEnv, files: string[]): Promise<string[]> {
  const ids: string[] = [];
  for (const batch of batches(files)) ids.push(...(await withIndex(ws, index, ["hash-object", "-w", "--no-filters", "--", ...batch], objects)).split("\n"));
  return ids;
}

const isRegular = (mode: string): boolean => mode.startsWith("100");
const isRepository = (mode: string | undefined): boolean => mode === "160000";

/** A patch names a nested repository's commit and none of its files, so only an untouched one can be left to it. */
async function refuseNestedWork(ws: Workspace, head: Map<string, Entry>, added: Map<string, Entry>, accepted: AcceptedTests): Promise<void> {
  for (const path of new Set([...head.keys(), ...added.keys()])) {
    const before = head.get(path);
    const after = added.get(path);
    if (!isRepository(before?.mode) && !isRepository(after?.mode)) continue;
    const refused = () => new Error(`a patch cannot reproduce the files of the nested repository ${path}`);
    if (before?.mode !== after?.mode || before?.id !== after?.id || accepted.has(path)) throw refused();
    const dir = join(ws.path, path);
    // Without its own `.git`, git does not look at what the folder holds.
    if (!lstatSync(join(dir, ".git"), { throwIfNoEntry: false })) {
      if (readdirSync(dir).length > 0) throw refused();
    } else if ((await git(dir, ["--no-optional-locks", "status", "--porcelain", "--untracked-files=all", "--ignore-submodules=none"])) !== "") {
      throw refused();
    }
  }
}

/** Laying a test where a file needs a folder, or a folder a file, would drop the coder's work without a word. */
function refuseOverlaps(added: Map<string, Entry>, accepted: AcceptedTests): void {
  const parents = (path: string) => path.split("/").slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join("/"));
  const files = new Set([...added.keys()].filter((path) => !accepted.has(path)));
  const folders = new Set([...files].flatMap(parents));
  for (const [path, entry] of accepted) {
    if (entry !== null && (folders.has(path) || parents(path).some((parent) => files.has(parent)))) {
      throw new Error(`the accepted test ${path} and the worktree's files cannot both be kept`);
    }
  }
}

/** Write `paths` into the new folder `dir` as a clean checkout of `commit` does, by the committed attributes. */
async function cleanCheckout(ws: Workspace, commit: string, dir: string, index: string, paths: string[], objects: NodeJS.ProcessEnv): Promise<NodeJS.ProcessEnv> {
  mkdirSync(dir);
  const env = { ...objects, GIT_DIR: await git(ws.path, ["rev-parse", "--absolute-git-dir"]), GIT_WORK_TREE: dir };
  await withIndex(ws, index, ["read-tree", commit], env);
  for (const batch of batches(paths)) await withIndex(ws, index, ["checkout-index", "--", ...batch], env);
  return env;
}

/**
 * The tree of the task's work: the worktree's files that git does not ignore, with the accepted tests on top. `bytes`
 * holds, for each regular file, the id of its bytes as they are on disk or as accepted, which need not be the tree's.
 */
async function workTree(ws: Workspace, commit: string, scratch: string, objects: NodeJS.ProcessEnv, accepted: AcceptedTests = new Map()): Promise<{ tree: string; bytes: Map<string, string> }> {
  const index = join(scratch, "work.index");
  await withIndex(ws, index, ["read-tree", commit], objects);
  const head = await entries(ws, index);
  await withIndex(ws, index, ["-c", "core.fileMode=true", "add", "-A"], objects);
  const added = await entries(ws, index);
  await refuseNestedWork(ws, head, added, accepted);
  refuseOverlaps(added, accepted);
  refuseCaseOnlyRenames(ws, head, added);

  // `add` converts what it stores, so every regular file is stored again from its bytes.
  const onDisk = [...added]
    .filter(([path, e]) => isRegular(e.mode) && !accepted.has(path) && lstatSync(join(ws.path, path), { throwIfNoEntry: false })?.isFile())
    .map(([path, e]) => ({ path, mode: e.mode, source: join(ws.path, path) }));
  const tests = [...accepted].flatMap(([path, entry], i) => {
    if (entry === null) return [];
    const source = join(scratch, `accepted-${i}`);
    writeFileSync(source, entry.bytes);
    return [{ path, mode: entry.mode & 0o111 ? "100755" : "100644", source }];
  });
  const candidates = [...onDisk, ...tests];
  const raw = await storeRaw(ws, index, objects, candidates.map((c) => c.source));
  const bytes = new Map(candidates.map((c, i) => [c.path, raw[i]!]));
  const ids = new Map(bytes);

  // A tracked file is unchanged when it has the bytes a clean checkout writes, which need not be the blob's.
  const tracked = candidates.filter((c) => isRegular(head.get(c.path)?.mode ?? ""));
  const out = join(scratch, "committed");
  await cleanCheckout(ws, commit, out, join(scratch, "head.index"), tracked.map((c) => c.path), objects);
  const checkedOut = await storeRaw(ws, index, objects, tracked.map((c) => join(out, c.path)));
  tracked.forEach((c, i) => {
    const blob = head.get(c.path)!.id;
    if (checkedOut[i] === ids.get(c.path)) ids.set(c.path, blob);
    // The bytes are the committed blob's but not the checkout's: a patch has no way to say so.
    else if (ids.get(c.path) === blob) throw new Error(`a patch cannot reproduce the bytes of ${c.path}`);
  });

  for (const [path, entry] of accepted) {
    if (entry === null) await withIndex(ws, index, ["update-index", "--force-remove", "--", path], objects);
  }
  for (const { path, mode } of candidates) {
    const id = ids.get(path)!;
    if (!accepted.has(path) && added.get(path)!.id === id) continue;
    await withIndex(ws, index, ["update-index", "--add", "--replace", "--cacheinfo", `${mode},${id},${path}`], objects);
  }
  return { tree: await withIndex(ws, index, ["write-tree"], objects), bytes };
}

/**
 * Where the file system ignores case, the old name of a case-only rename still finds the file, so `add` keeps it beside
 * the new one. A patch holding both cannot be applied there, and git's apply cannot make such a rename either.
 */
function refuseCaseOnlyRenames(ws: Workspace, head: Map<string, Entry>, added: Map<string, Entry>): void {
  const committed = new Map([...head.keys()].map((path) => [path.toLowerCase(), path]));
  const file = (path: string) => lstatSync(join(ws.path, path), { bigint: true, throwIfNoEntry: false });
  for (const path of added.keys()) {
    const old = head.has(path) ? undefined : committed.get(path.toLowerCase());
    const [was, is] = old === undefined ? [] : [file(old), file(path)];
    if (was && is && was.dev === is.dev && was.ino === is.ino && !separateEntries(ws.path, old!, path)) {
      throw new Error(`a patch cannot rename ${old} to ${path} on a file system that ignores case`);
    }
  }
}

/** Whether two names that differ in case are both listed where they first differ, as hard links are and aliases are not. */
function separateEntries(root: string, first: string, second: string): boolean {
  const a = first.split("/");
  const b = second.split("/");
  const at = a.findIndex((part, i) => part !== b[i]);
  const listed = readdirSync(join(root, ...a.slice(0, at)));
  return listed.includes(a[at]!) && listed.includes(b[at]!);
}

/** A patch that does not give the work back is as bad as none. */
async function checkPatch(ws: Workspace, commit: string, work: string, changed: string[], bytes: Map<string, string>, patch: string, scratch: string, objects: NodeJS.ProcessEnv): Promise<void> {
  const failed = () => new Error("the saved patch does not reproduce the work");
  const index = join(scratch, "check.index");
  await withIndex(ws, index, ["read-tree", commit], objects);
  const head = await entries(ws, index);
  await withIndex(ws, index, ["apply", "--cached", "--whitespace=nowarn", patch], objects);
  if ((await withIndex(ws, index, ["write-tree"], objects)) !== work) throw failed();
  const wanted = await entries(ws, index);

  // The index holds what git stores; applying to files also converts what it writes, so compare real files too.
  const files = join(scratch, "files");
  const fresh = join(scratch, "files.index");
  const needed = [...head.keys()].filter((path) => changed.includes(path) || basename(path) === ".gitattributes");
  const env = await cleanCheckout(ws, commit, files, fresh, needed, objects);
  await withIndex(ws, fresh, ["apply", "--whitespace=nowarn", patch], env);
  const written = changed.filter((path) => isRegular(wanted.get(path)?.mode ?? ""));
  if (!written.every((path) => lstatSync(join(files, path), { throwIfNoEntry: false })?.isFile())) throw failed();
  const ids = await storeRaw(ws, fresh, objects, written.map((path) => join(files, path)));
  if (written.some((path, i) => ids[i] !== bytes.get(path))) throw failed();
}

/** Give the finished patch the task's next number. Linking fails when the name is taken, so nothing is overwritten. */
function publish(folder: string, taskId: string, draft: string): string {
  const prefix = `${taskId}-`;
  for (;;) {
    const numbers = readdirSync(folder)
      .filter((name) => name.startsWith(prefix))
      .map((name) => /^(\d+)\.patch$/.exec(name.slice(prefix.length))?.[1])
      .map((n) => Number(n ?? 0));
    const file = join(folder, `${prefix}${Math.max(0, ...numbers) + 1}.patch`);
    try {
      linkSync(draft, file);
      return file;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
}
