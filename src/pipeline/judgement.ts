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

/** What a task needs to carry on from where a judgement stopped it. */
export interface SavedTask {
  acceptance: [string, string | null][];
  taskStart: [string, string][];
  testsReturned: boolean;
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
