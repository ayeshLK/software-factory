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

import type { RunStore } from "../run/store.js";
import type { Run, Workspace } from "../schemas/run.js";
import { reuseWorkspace, stashInterrupted } from "./git.js";

export interface ResumedRun {
  run: Run;
  workspace: Workspace;
  /** Task ids whose partial changes were stashed because their attempt was interrupted. */
  stashed: string[];
}

/**
 * Resume a run in its own worktree and branch. Completed tasks stay completed and committed. An attempt that
 * was interrupted midway is reset to pending, its uncommitted changes are stashed (recoverable), and the retry
 * starts from a clean tree.
 */
export async function resumeInWorkspace(store: RunStore, id: string): Promise<ResumedRun> {
  const before = store.load(id);
  if (!before.workspace) throw new Error(`run ${id} has no workspace recorded`);
  const workspace = await reuseWorkspace(before.workspace);
  const interrupted = before.tasks.filter((t) => t.status === "in_progress").map((t) => t.id);
  const run = store.resume(id); // refuses terminal runs; resets interrupted tasks to pending
  const stashed: string[] = [];
  if (interrupted.length > 0 && (await stashInterrupted(workspace, interrupted.join(",")))) stashed.push(...interrupted);
  return { run, workspace, stashed };
}
