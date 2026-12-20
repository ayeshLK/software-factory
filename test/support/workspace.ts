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

import { cpSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RunStore } from "../../src/run/store.js";
import type { Run, Workspace } from "../../src/schemas/run.js";
import { createWorkspace } from "../../src/workspace/git.js";
import { initRepo, sh } from "./git.js";

export const SLUG_FIXTURE = "test/fixtures/plans/openspec-style/add-slugify";
export const GREETER_FIXTURE = "test/fixtures/plans/builtin-style/add-greeter";

export interface Fixture {
  store: RunStore;
  runId: string;
  ws: Workspace;
  change: string;
  run: () => Run;
}

/** A git repo, a run in `awaiting_plan_approval`, and a worktree holding an uncommitted plan from a fixture. */
export async function planFixture(fixture = SLUG_FIXTURE, change = "add-slugify", taskIds = ["1.1", "1.2", "1.3"]): Promise<Fixture> {
  const repo = await initRepo();
  const store = new RunStore(mkdtempSync(join(tmpdir(), "runs-")));
  const runId = "run1";
  const ws = await createWorkspace(repo, runId);
  mkdirSync(join(ws.path, "openspec", "changes"), { recursive: true });
  cpSync(fixture, join(ws.path, "openspec", "changes", change), { recursive: true });
  store.create(runId, taskIds.map((id, i) => ({ id, dependsOn: i === 0 ? [] : [taskIds[i - 1]!] })));
  store.setWorkspace(runId, ws);
  store.move(runId, "awaiting_plan_approval");
  await sh(ws.path, ["status", "--porcelain"]);
  return { store, runId, ws, change, run: () => store.load(runId) };
}
