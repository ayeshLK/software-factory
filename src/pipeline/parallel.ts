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


import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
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
  /** Something other than the missing behavior stopped the commands, so the result says nothing about the tests. */
  | { kind: "environment"; reason: string };

const MISSING_MODULE = [
  /Cannot find module '([^']+)'/g,
  /Cannot find module "([^"]+)"/g,
  /Cannot find package '([^']+)'/g,
  /No module named '?([\w.]+)'?/g,
  /cannot find package "([^"]+)"/gi,
  /Failed to resolve import "([^"]+)"/g,
  /Could not resolve "([^"]+)"/g,
];

const strip = (path: string) => path.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\.(m|c)?[jt]sx?$|\.py$|\.go$|\.rs$|\.rb$/, "");

/** A missing module is expected when it names (or is a relative path to) a file the declared interface creates. */
function namesDeclaredFile(missing: string, entries: readonly InterfaceEntry[]): boolean {
  const wanted = strip(missing);
  const dotted = wanted.replace(/\./g, "/");
  const relative = /^(\.{1,2}\/|\/)/.test(missing) || missing.includes("/");
  return entries.some(({ path }) => {
    const declared = strip(path);
    if (relative) return declared === wanted || declared.endsWith(`/${wanted.replace(/^(\.\.?\/)+/, "")}`) || wanted.endsWith(`/${declared}`);
    return declared === dotted || declared.endsWith(`/${dotted}`);
  });
}

/**
 * Decide whether commands that failed against the task's starting commit failed for the right reason. A module that
 * the declared interface says the task creates being missing is the expected failure. A missing module or command
 * that the interface does not name, or a command that could not start, is an environment problem.
 */
export function classifyRed(results: readonly Pick<CommandResult, "ok" | "output" | "name">[], entries: readonly InterfaceEntry[]): RedKind {
  for (const result of results.filter((r) => !r.ok)) {
    if (/(command not found|: not found\b|spawn .*ENOENT|permission denied)/i.test(result.output) && !/Cannot find module|No module named/.test(result.output)) {
      return { kind: "environment", reason: `${result.name} could not run: ${result.output.trim().split("\n").slice(-1)[0]?.slice(0, 160) ?? "no output"}` };
    }
    for (const pattern of MISSING_MODULE) {
      for (const match of result.output.matchAll(pattern)) {
        const missing = match[1]!;
        if (!namesDeclaredFile(missing, entries)) {
          return { kind: "environment", reason: `${result.name} failed because ${missing} is missing, and the task's interface does not create it` };
        }
      }
    }
  }
  return { kind: "red" };
}

/** Put the tester's accepted tests into the run's worktree. A null content means the tester deleted the file. */
export function copyTests(from: string, to: string, accepted: ReadonlyMap<string, string | null>): string[] {
  const written: string[] = [];
  for (const [path, content] of accepted) {
    const dest = join(to, path);
    if (content === null) {
      rmSync(dest, { force: true });
    } else {
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, readFileSync(join(from, path)));
    }
    written.push(path);
  }
  return written;
}
