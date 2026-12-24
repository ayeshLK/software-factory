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
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join, sep } from "node:path";
import type { InterfaceEntry } from "../planning/tasks.js";
import type { CommandResult } from "../verify/commands.js";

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

const stripExtension = (path: string) => path.replace(/\\/g, "/").replace(/\.(m|c)?[jt]sx?$|\.py$|\.go$|\.rs$|\.rb$/, "");

/**
 * A missing module is expected only when it points at a file the declared interface creates: a relative import that
 * ends in the declared path, or a Python dotted module that does. A bare package name is never one, so creating the
 * declared file would not make it resolve.
 */
function namesDeclaredFile(missing: string, python: boolean, entries: readonly InterfaceEntry[], root?: string): boolean {
  if (python) {
    const dotted = missing.replace(/\./g, "/");
    return entries.some(({ path }) => {
      const declared = stripExtension(path);
      return declared === dotted || declared.endsWith(`/${dotted}`);
    });
  }
  if (!/^(\.{1,2}\/|\/)/.test(missing)) return false;
  if (missing.startsWith("/")) {
    // Node's ES module loader names the file by its absolute path. Inside the export it is a path from the export's root;
    // anywhere else it is some other file and says nothing about the declared one.
    const inside = [root, root && safeRealpath(root)].filter((r): r is string => !!r).find((r) => missing === r || missing.startsWith(`${r}/`));
    if (!inside) return false;
    const fromRoot = stripExtension(missing.slice(inside.length)).replace(/^\/+/, "");
    return entries.some(({ path }) => stripExtension(path) === fromRoot);
  }
  const wanted = stripExtension(missing).replace(/^(\.{1,2}\/)+/, "").replace(/^\/+/, "");
  return entries.some(({ path }) => {
    const declared = stripExtension(path);
    return declared === wanted || declared.endsWith(`/${wanted}`);
  });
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
export function classifyRed(results: readonly Pick<CommandResult, "ok" | "output" | "name" | "exitCode" | "timedOut">[], entries: readonly InterfaceEntry[], root?: string): RedKind {
  for (const result of results.filter((r) => !r.ok)) {
    if (result.timedOut) return { kind: "environment", reason: `${result.name} timed out`, detail: lastLine(result.output) };
    if (result.exitCode === null) return { kind: "environment", reason: `${result.name} was stopped before it finished`, detail: lastLine(result.output) };
    if (result.output.trim() === "") return { kind: "environment", reason: `${result.name} failed with no output, so the failure cannot be read` };
    // A missing runner is checked on its own: one command's output can report it next to a missing module.
    if (/(command not found|: not found\b|spawn .*ENOENT|permission denied)/i.test(result.output)) {
      return { kind: "environment", reason: `${result.name} could not run`, detail: lastLine(result.output) };
    }
    for (const { re, python } of MISSING_MODULE) {
      for (const match of result.output.matchAll(re)) {
        const missing = match[1]!;
        if (!namesDeclaredFile(missing, python === true, entries, root)) {
          return { kind: "environment", reason: `${result.name} needs ${safeName(missing)}, which the task's interface does not create`, detail: lastLine(result.output) };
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

/** Put the tester's accepted tests into the run's worktree. A null content means the tester deleted the file. */
export function copyTests(from: string, to: string, accepted: ReadonlyMap<string, string | null>): string[] {
  const written: string[] = [];
  for (const [path, content] of accepted) {
    if (content === null) {
      if (isPlain(to, path, "any")) rmSync(join(to, path), { force: true });
      else {
        ensureDirectories(to, path); // drops a link standing where a parent folder should be
        rmSync(join(to, path), { force: true });
      }
    } else {
      if (!isPlain(from, path, "file")) throw new Error(`the tester's file ${path} is not a regular file`);
      const stat = lstatSync(join(from, path));
      installFile(to, path, readFileSync(join(from, path)), stat.mode & 0o777);
    }
    written.push(path);
  }
  return written;
}
