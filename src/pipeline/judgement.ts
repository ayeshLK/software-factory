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

import { createHash } from "node:crypto";
import { snapshot } from "../roles/privilege.js";
import { git } from "../workspace/git.js";
import type { TestFault } from "./verdict.js";

/** What a task needs to carry on from where a judgement stopped it. */
export interface SavedTask {
  acceptance: [string, string | null][];
  taskStart: [string, string][];
  testsReturned: boolean;
  judgeRoundUsed?: boolean;
  parallelBuilt: boolean;
  /** The failing output the judge saw. */
  failure: string;
  /** The judge's own words. */
  note: string;
}

/** A fingerprint of everything uncommitted, so work changed while a run waited is never taken for an agent's. */
export async function treeHash(worktree: string): Promise<string> {
  const entries = [...(await snapshot(worktree)).entries()].sort(([a], [b]) => a.localeCompare(b));
  // The commit too: a change committed while the run waited is as unchecked as one left in the files.
  const head = (await git(worktree, ["rev-parse", "HEAD"])).trim();
  // And what is staged, which can differ from the files.
  const staged = await git(worktree, ["ls-files", "--stage", "-z"]);
  return createHash("sha256").update(JSON.stringify([head, staged, entries])).digest("hex");
}

const flat = (text: string) => text.replace(/\s+/g, " ").trim();

/**
 * Whether every blamed test rests on something the factory can check: an accepted test file of this task, and for a
 * wrong assertion the quoted words of the plan and the quoted line of the test, both found word for word.
 */
export function grounded(faults: readonly TestFault[], files: ReadonlyMap<string, string | null>, spec: ReadonlyMap<string, string>): boolean {
  return faults.length > 0 && faults.every((fault) => {
    const content = files.get(fault.file);
    if (typeof content !== "string") return false;
    if (fault.kind === "broken") return true;
    const words = spec.get(fault.for ?? "");
    const quoted = fault.line?.trim() ?? "";
    // A whole line of the test, so that a fragment in a message or a comment does not pass for the assertion.
    return !!words && !!fault.spec && flat(words).includes(flat(fault.spec)) && quoted.length >= 5 && content.split("\n").some((line) => line.trim() === quoted);
  });
}

/** What the tester is told about blamed tests: only names and quotes the factory has found, never the judge's words. */
export function describeFaults(faults: readonly TestFault[]): string {
  return faults.map((f) => f.kind === "broken"
    ? `- ${f.file}: it cannot run or fails the project's checks.`
    : `- ${f.file}: the line \`${f.line}\` contradicts ${f.for}: "${f.spec}"`).join("\n");
}

/**
 * The lines a revision took out of and put into a file. Order and indentation count: a re-indented or moved
 * assertion may no longer run, so it shows as taken out and put in.
 */
export function changedLines(before: string, after: string): { removed: string[]; added: string[] } {
  const old = before.split("\n");
  const now = after.split("\n");
  // Only what differs between the shared start and end is compared, so a small change to a large file stays small.
  let head = 0;
  while (head < old.length && head < now.length && old[head] === now[head]) head++;
  let tail = 0;
  while (tail < old.length - head && tail < now.length - head && old[old.length - 1 - tail] === now[now.length - 1 - tail]) tail++;
  const a = old.slice(head, old.length - tail);
  const b = now.slice(head, now.length - tail);
  // Too much to compare line by line: all of it counts as changed, which only shows more.
  if (a.length * b.length > 4_000_000) return { removed: a, added: b };
  // Longest common subsequence, from the end.
  const common = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) common[i]![j] = a[i] === b[j] ? common[i + 1]![j + 1]! + 1 : Math.max(common[i + 1]![j]!, common[i]![j + 1]!);
  }
  const removed: string[] = [];
  const added: string[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { i++; j++; }
    else if (j >= b.length || (i < a.length && common[i + 1]![j]! >= common[i]![j + 1]!)) removed.push(a[i++]!);
    else added.push(b[j++]!);
  }
  return { removed, added };
}
