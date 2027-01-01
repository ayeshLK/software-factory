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
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, unlinkSync, writeFileSync, statSync } from "node:fs";
import { basename, dirname, join, posix, sep, isAbsolute, resolve } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { isTestFile, snapshot, type PathRules } from "../roles/privilege.js";
import type { InterfaceEntry } from "../planning/tasks.js";
import { timedOutText, type CommandResult } from "../verify/commands.js";

const escapeRegExp = (text: string) => text.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");

/** What a task that declared an interface still owes: each path must exist and mention each name. */
export function interfaceProblems(cwd: string, entries: readonly InterfaceEntry[]): string[] {
  const problems: string[] = [];
  for (const { path, exports } of entries) {
    const file = join(cwd, path);
    if (!existsSync(file)) {
      problems.push(`the declared interface file ${path} does not exist`);
      continue;
    }
    const text = readFileSync(file, "utf8");
    for (const name of exports) {
      if (!new RegExp(`(^|[^A-Za-z0-9_$])${escapeRegExp(name)}($|[^A-Za-z0-9_$])`).test(text)) {
        problems.push(`the declared interface file ${path} does not contain the name ${name}`);
      }
    }
  }
  return problems;
}

export type RedKind =
  /** A test failed, possibly because a module the task is meant to create does not exist yet. */
  | { kind: "red" }
  /**
   * Something other than the missing behavior stopped the commands, or the result cannot be read, so it says nothing
   * about the tests. `reason` is safe for the trace; `detail` is the command's own words and goes to evidence only.
   */
  | { kind: "environment"; reason: string; detail?: string };

interface MissingModule {
  re: RegExp;
  /** Python names modules with dots and finds them under any source root; the others name a path or a package. */
  python?: boolean;
}

const MISSING_MODULE: MissingModule[] = [
  { re: /Cannot find module '([^']+)'/g },
  { re: /Cannot find module "([^"]+)"/g },
  { re: /Cannot find package '([^']+)'/g },
  { re: /cannot find package "([^"]+)"/gi },
  { re: /No module named '?([\w.]+)'?/g, python: true },
  { re: /Failed to resolve import "([^"]+)"/g },
  { re: /Could not resolve "([^"]+)"/g },
];

const EXTENSION = /\.(?:[cm]?[jt]sx?|py|go|rs|rb)$/;
/** An import may name the compiled file for a declared source file; no other extension stands for another. */
const COMPILED_FROM: Record<string, string[]> = { ".ts": [".js"], ".tsx": [".js", ".jsx"], ".mts": [".mjs"], ".cts": [".cjs"] };

interface FilePath { base: string; ext: string }
function split(path: string): FilePath {
  const clean = posix.normalize(path.replace(/\\/g, "/")).replace(/^(\.\/)+/, "");
  const ext = EXTENSION.exec(clean)?.[0] ?? "";
  return { base: clean.slice(0, clean.length - ext.length), ext };
}
/** Same file: the same path, with the same extension, or no extension at all in the import, or the compiled form of a source file. */
const sameFile = (missing: FilePath, declared: FilePath, suffix: boolean) =>
  (missing.base === declared.base || (suffix && declared.base.endsWith(`/${missing.base}`)))
  && (missing.ext === "" || missing.ext === declared.ext || (COMPILED_FROM[declared.ext] ?? []).includes(missing.ext));

/**
 * Vitest's report of a failed import: an `Error:` line and, right under it, a code frame's line naming a file from the
 * project root, after the function's name where it has one. The file may be the caller of the one that imported.
 * Node's own report of the same words carries `[ERR_MODULE_NOT_FOUND]` and a stack instead.
 */
const VITEST_REPORT = /^Error: Cannot find module '[^'\r\n]+' imported from (["']?)([^\r\n]+?)\1\r?\n ❯ ([^\r\n]+?):\d+:\d+\r?(?:\n|$)/;

/** Whether nothing at all is at a path: not a broken link there or on the way to it, nor a path that cannot be read. */
function absent(file: string): boolean {
  try {
    lstatSync(file);
    return false;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") return false;
    return safeRealpath(dirname(file)) ? true : absent(dirname(file));
  }
}

/**
 * Whether a match is such a report, with both the importing file and the framed one really in the export. Only there may
 * an absolute path be one from the project root; anywhere else it may be a path on disk. No file's contents are read.
 */
function reportedByVitest(match: RegExpMatchArray, output: string, root?: string): boolean {
  if (!root || !match[0].startsWith("Cannot find module '")) return false;
  const from = output.lastIndexOf("\n", match.index!) + 1;
  const report = VITEST_REPORT.exec(stripVTControlCharacters(output.slice(from, from + 8192)));
  const importer = report?.[2];
  if (!importer || !isAbsolute(importer)) return false;
  const realRoot = safeRealpath(root);
  if (!realRoot) return false;
  const inCopy = (file: string) => {
    const real = safeRealpath(file);
    return !!real && real.startsWith(`${realRoot}${sep}`) && statSync(real).isFile();
  };
  // The frame is a path, or a function's name and a path. The whole of it is read as the path unless nothing is there,
  // so a path with spaces is never cut down to another file. Only then is one leading name without a separator dropped.
  const path = absent(resolve(realRoot, report[3]!)) ? /^[^ /\\]+ (.+)$/.exec(report[3]!)?.[1] : report[3]!;
  return inCopy(importer) && !!path && inCopy(resolve(realRoot, path));
}

/**
 * A missing module is expected only when it points at a file the declared interface creates: a relative import that
 * ends in the declared path, an absolute path inside the export or from the project root that is the declared path, or
 * a Python dotted module that is. A bare package name is never one, so creating the declared file would not make it
 * resolve.
 */
function namesDeclaredFile(missing: string, python: boolean, entries: readonly InterfaceEntry[], root?: string, fromProject = false): boolean {
  if (python) {
    const wanted = split(missing.replace(/\./g, "/"));
    return entries.some(({ path }) => sameFile({ ...wanted, ext: "" }, split(path), true));
  }
  if (!/^(\.{1,2}\/|\/)/.test(missing)) return false;
  if (missing.startsWith("/")) {
    // Node's ES module loader names the file by its absolute path, which inside the export is a path from its root.
    // Vitest names a dynamic import by its path from the project root, such as /src/slug.js, so in its message another
    // absolute path counts, but only when the whole of it, less the leading "/", is a declared one, compared as it was reported: tidying
    // it first would let a path with a "\\" or ".." stand for a declared one. A path under /@fs/ is a file on disk.
    const inside = [root, root && safeRealpath(root)].filter((r): r is string => !!r).find((r) => missing.startsWith(`${r}/`));
    if (!inside && (!fromProject || missing.startsWith("/@fs/") || missing.includes("\\") || posix.normalize(missing) !== missing)) return false;
    const fromRoot = split(inside ? missing.slice(inside.length).replace(/^\/+/, "") : missing.slice(1));
    return entries.some(({ path }) => sameFile(fromRoot, split(path), false));
  }
  const wanted = split(missing.replace(/^(\.{1,2}\/)+/, ""));
  return entries.some(({ path }) => sameFile(wanted, split(path), true));
}

const safeRealpath = (path: string) => { try { return realpathSync(path); } catch { return undefined; } };
const lastLine = (output: string) => output.trim().split("\n").slice(-1)[0]?.slice(0, 200) ?? "";
const safeName = (text: string) => text.replace(/[^\w@./:-]/g, "?").slice(0, 80);

/**
 * Decide whether commands that failed against the task's starting commit failed for the right reason. A module that
 * the declared interface says the task creates being missing is the expected failure. A missing module or command
 * that the interface does not name, a command that could not start, one that timed out, and one that failed without
 * saying why are all left to a person: none of them shows the tests failing for lack of the implementation.
 */
export function classifyRed(results: readonly Pick<CommandResult, "ok" | "output" | "name" | "exitCode" | "timedOut" | "limitMs">[], entries: readonly InterfaceEntry[], root?: string): RedKind {
  for (const result of results.filter((r) => !r.ok)) {
    if (result.timedOut) return { kind: "environment", reason: timedOutText(result), detail: lastLine(result.output) };
    if (result.exitCode === null) return { kind: "environment", reason: `${result.name} was stopped before it finished`, detail: lastLine(result.output) };
    if (result.output.trim() === "") return { kind: "environment", reason: `${result.name} failed with no output, so the failure cannot be read` };
    // A missing runner is checked on its own: one command's output can report it next to a missing module.
    if (/(command not found|: not found\b|spawn .*ENOENT|permission denied)/i.test(result.output)) {
      return { kind: "environment", reason: `${result.name} could not run because a tool it needs is missing from the tester's directory; the plan's setup command is where dependencies are installed`, detail: lastLine(result.output) };
    }
    for (const { re, python } of MISSING_MODULE) {
      for (const match of result.output.matchAll(re)) {
        const missing = match[1]!;
        if (!namesDeclaredFile(missing, python === true, entries, root, reportedByVitest(match, result.output, root))) {
          return { kind: "environment", reason: `${result.name} needs the module ${safeName(missing)}, which the task's interface does not create`, detail: lastLine(result.output) };
        }
      }
    }
  }
  return { kind: "red" };
}

/** Every component of `rel` below `root` that exists must be a real directory (or, last, a regular file). */
function isPlain(root: string, rel: string, last: "file" | "any"): boolean {
  let at = root;
  const parts = rel.split(sep).filter(Boolean);
  for (const [i, part] of parts.entries()) {
    at = join(at, part);
    const stat = lstatSync(at, { throwIfNoEntry: false });
    if (!stat) return last === "any";
    if (stat.isSymbolicLink()) return false;
    if (i < parts.length - 1 ? !stat.isDirectory() : last === "file" && !stat.isFile()) return false;
  }
  return true;
}

/** Make `rel`'s parent folders real directories under `root`, replacing any link or file the coder left in their place. */
function ensureDirectories(root: string, rel: string): void {
  let at = root;
  for (const part of dirname(rel).split(sep).filter((p) => p && p !== ".")) {
    at = join(at, part);
    const stat = lstatSync(at, { throwIfNoEntry: false });
    if (stat && !stat.isDirectory()) unlinkSync(at); // a link or file in the way: only the link goes, never what it points at
    mkdirSync(at, { recursive: true });
  }
}

/** Install bytes at `rel` as a new regular file, replacing whatever was there without following a link. */
export function installFile(root: string, rel: string, bytes: Buffer | string, mode = 0o644): void {
  ensureDirectories(root, rel);
  const dest = join(root, rel);
  const tmp = join(dirname(dest), `.${basename(dest)}.${randomBytes(4).toString("hex")}.tmp`);
  writeFileSync(tmp, bytes, { mode });
  renameSync(tmp, dest); // replaces the name itself, so a link at `dest` is dropped and its target is left alone
}

/** The tester's files that cannot be copied safely: links, or anything that is not a regular file. */
export function unsafeTests(from: string, paths: Iterable<string>): string[] {
  return [...paths].filter((p) => lstatSync(join(from, p), { throwIfNoEntry: false }) !== undefined && !isPlain(from, p, "file"));
}

/** The exact bytes of each accepted test file. A null entry means the tester deleted the file. */
export type AcceptedTests = Map<string, { bytes: Buffer; mode: number } | null>;

/** Take the accepted tests' bytes now, so later changes to the export cannot alter what is merged. */
export function freezeTests(from: string, paths: Iterable<string>): AcceptedTests {
  const frozen: AcceptedTests = new Map();
  for (const path of paths) {
    const stat = lstatSync(join(from, path), { throwIfNoEntry: false });
    if (!stat) frozen.set(path, null);
    else if (isPlain(from, path, "file")) frozen.set(path, { bytes: readFileSync(join(from, path)), mode: stat.mode & 0o777 });
    else throw new Error(`the tester's file ${path} is not a regular file`);
  }
  return frozen;
}

/** The accepted tests that no longer match what was frozen, and any test file that appeared or disappeared since. */
export async function testsChangedSince(from: string, frozen: AcceptedTests, rules: PathRules): Promise<string[]> {
  const changed: string[] = [];
  for (const [path, entry] of frozen) {
    const stat = lstatSync(join(from, path), { throwIfNoEntry: false });
    const same = entry === null ? !stat : !!stat && isPlain(from, path, "file") && readFileSync(join(from, path)).equals(entry.bytes);
    if (!same) changed.push(path);
  }
  for (const path of (await snapshot(from)).keys()) {
    if (isTestFile(path, rules) && !frozen.has(path) && lstatSync(join(from, path), { throwIfNoEntry: false })) changed.push(path);
  }
  return changed.sort();
}

/** Put the tester's accepted tests into the run's worktree exactly as they were accepted. */
export function copyTests(to: string, accepted: AcceptedTests): string[] {
  const written: string[] = [];
  for (const [path, entry] of accepted) {
    if (entry === null) {
      ensureDirectories(to, path); // drops a link standing where a parent folder should be
      rmSync(join(to, path), { force: true });
    } else {
      installFile(to, path, entry.bytes, entry.mode);
    }
    written.push(path);
  }
  return written;
}

/**
 * Put the accepted tests back into the tester's own folder. Nothing is deleted to make room, and nothing is written
 * through a link: whatever stands where a test or one of its folders belongs is moved aside, and a file is only
 * replaced once its replacement is written. Returns the tests that could not be restored.
 */
export function restoreTests(to: string, accepted: AcceptedTests): string[] {
  return [...accepted].filter(([path, entry]) => {
    try {
      if (lstatSync(to, { throwIfNoEntry: false })?.isDirectory() === false) return true;
      const parts = path.split("/");
      for (let i = 1; i <= parts.length; i++) {
        const at = join(to, ...parts.slice(0, i));
        const stat = lstatSync(at, { throwIfNoEntry: false });
        if (!stat) break;
        if (i < parts.length ? stat.isDirectory() : !stat.isDirectory()) continue;
        renameSync(at, `${at}.${randomBytes(4).toString("hex")}.aside`);
        break;
      }
      copyTests(to, new Map([[path, entry]]));
      return false;
    } catch {
      return !holds(to, path, entry);
    }
  }).map(([path]) => path);
}

/** Whether the accepted test is already there, as a plain file with its bytes and executable mode. */
function holds(root: string, rel: string, entry: { bytes: Buffer; mode: number } | null): boolean {
  try {
    if (entry === null || !isPlain(root, rel, "file")) return false;
    const executable = (lstatSync(join(root, rel)).mode & 0o111) !== 0;
    return executable === ((entry.mode & 0o111) !== 0) && readFileSync(join(root, rel)).equals(entry.bytes);
  } catch {
    return false;
  }
}
