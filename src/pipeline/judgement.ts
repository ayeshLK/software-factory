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
    return !!words && !!fault.spec && flat(words).includes(flat(fault.spec)) && !!fault.line && fault.line.length >= 5 && content.includes(fault.line);
  });
}

/** What the tester is told about blamed tests: only names and quotes the factory has found, never the judge's words. */
export function describeFaults(faults: readonly TestFault[]): string {
  return faults.map((f) => f.kind === "broken"
    ? `- ${f.file}: it cannot run or fails the project's checks.`
    : `- ${f.file}: the line \`${f.line}\` contradicts ${f.for}: "${f.spec}"`).join("\n");
}

/** The lines a revision took out of and put into a file, ignoring indentation and blank lines. */
export function changedLines(before: string, after: string): { removed: string[]; added: string[] } {
  const lines = (text: string) => text.split("\n").map((line) => line.trim()).filter(Boolean);
  const minus = (from: string[], other: string[]) => {
    const left = new Map<string, number>();
    for (const line of other) left.set(line, (left.get(line) ?? 0) + 1);
    return from.filter((line) => {
      const n = left.get(line) ?? 0;
      if (n > 0) left.set(line, n - 1);
      return n === 0;
    });
  };
  const [a, b] = [lines(before), lines(after)];
  return { removed: minus(a, b), added: minus(b, a) };
}
