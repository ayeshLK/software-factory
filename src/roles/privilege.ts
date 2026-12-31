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

import { createHash, randomBytes } from "node:crypto";
import { lstatSync, readFileSync, readlinkSync } from "node:fs";
import { join } from "node:path";
import { runCommand } from "../platform/index.js";
import type { RoleDefinition } from "./registry.js";

export interface PathRules {
  /** Directory that holds the plan, relative to the workspace root. */
  planDir: string;
  /** Extra patterns that mark a file as a test file. */
  testPatterns?: RegExp[];
}

const DEFAULT_TEST_PATTERNS = [
  /(^|\/)(tests?|__tests__|spec|specs)\//i,
  /\.(test|spec)\.[^/]+$/i,
  /(^|\/)test_[^/]+$/i,
  /_test\.[^/]+$/i,
  /(^|\/)conftest\.py$/,
];

export function isTestFile(path: string, rules: PathRules): boolean {
  // Nothing under the plan directory is a test, even where its layout looks like one (OpenSpec keeps requirements in specs/).
  if (inPlanDir(path, rules)) return false;
  return [...DEFAULT_TEST_PATTERNS, ...(rules.testPatterns ?? [])].some((re) => re.test(path));
}

function inPlanDir(path: string, rules: PathRules): boolean {
  const dir = rules.planDir.replace(/\/+$/, "");
  return path === dir || path.startsWith(`${dir}/`);
}

export interface PrivilegeViolation {
  role: string;
  path: string;
  rule: string;
}

/** Pure check of which changed paths a role was not allowed to touch. */
export function findViolations(role: RoleDefinition, changed: string[], rules: PathRules): PrivilegeViolation[] {
  const bad = (path: string, rule: string) => ({ role: role.name, path, rule });
  switch (role.writes) {
    case "plan-directory":
      return changed.filter((p) => !inPlanDir(p, rules)).map((p) => bad(p, `${role.name} may only write ${rules.planDir}/`));
    case "tests":
      return changed.filter((p) => !isTestFile(p, rules)).map((p) => bad(p, `${role.name} may only write test files`));
    case "anything-but-plan":
      return changed.filter((p) => inPlanDir(p, rules)).map((p) => bad(p, `${role.name} may not change the plan`));
    case "nothing":
      return changed.map((p) => bad(p, `${role.name} may not write anything`));
  }
}

export type Snapshot = Map<string, string>;

/**
 * Hash of every path git reports as changed or untracked, so a step's own changes can be told apart from earlier ones.
 * A file that cannot be read gets a new hash each time, so it always counts as changed.
 */
export async function snapshot(cwd: string): Promise<Snapshot> {
  const r = await runCommand("git", ["status", "--porcelain", "-z", "--untracked-files=all"], { cwd });
  if (r.code !== 0) throw new Error(`git status failed in ${cwd}: ${r.stderr.trim()}`);
  const parts = r.stdout.split("\0").filter(Boolean);
  const snap: Snapshot = new Map();
  const record = (path: string) => {
    const file = join(cwd, path);
    const stat = lstatSync(file, { throwIfNoEntry: false });
    if (!stat) return snap.set(path, "<deleted>");
    let content: string | Buffer;
    try {
      content = stat.isSymbolicLink() ? readlinkSync(file) : stat.isFile() ? readFileSync(file) : "";
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EACCES") throw error;
      // A locked file must not stop the run. Nothing shows that it is unchanged, so it never compares equal.
      content = randomBytes(32);
    }
    snap.set(path, `${stat.mode}:${createHash("sha256").update(content).digest("hex")}`);
  };
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i]!;
    const status = entry.slice(0, 2);
    const path = entry.slice(3);
    record(path);
    // The next entry of a rename or copy is the original path. A renamed file is gone from there, which is a change too.
    if (status[0] === "R" || status[0] === "C") {
      const original = parts[++i];
      if (status[0] === "R" && original && !snap.has(original)) record(original);
    }
  }
  return snap;
}

/** Paths whose content differs between two snapshots. */
export function changedBetween(before: Snapshot, after: Snapshot): string[] {
  const paths = new Set([...before.keys(), ...after.keys()]);
  return [...paths].filter((p) => (before.get(p) ?? "<clean>") !== (after.get(p) ?? "<clean>")).sort();
}
