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

import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { PromptKey } from "../prompts/core.js";
import type { PromptSet } from "../prompts/load.js";
import type { Plan } from "../schemas/plan.js";

export const PLAN_DIR = "openspec";

export interface PlanValidation {
  /** The plan is not well formed or does not satisfy the Plan contract. */
  structural: string[];
  /** The plan lacks a statement of purpose. */
  purpose: string[];
}

export type PlanningMode = "interactive" | "headless";

export interface Planner {
  readonly name: "openspec" | "builtin";
  /** Which prompt the planner agent is given, and the prompts it is assembled from. */
  readonly promptKey: PromptKey;
  readonly prompts: PromptSet;
  /** Check a change: structure, the Plan contract, and purpose. Returns problems, empty when fine. */
  validate(workspace: string, change: string): Promise<PlanValidation>;
  /** Read a valid change into the Plan contract. Throws if it is not valid. */
  load(workspace: string, change: string): Plan;
  /** What shipping does to the plan. OpenSpec archives (merging delta specs); the built-in keeps the plan as a record. */
  finalize(workspace: string, change: string): Promise<{ ok: boolean; message: string }>;
}

export function changesDir(workspace: string): string {
  return join(workspace, PLAN_DIR, "changes");
}

export function changeDir(workspace: string, change: string): string {
  return join(changesDir(workspace), change);
}

/** Names of active changes, excluding the archive. */
export function listChanges(workspace: string): string[] {
  const dir = changesDir(workspace);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((n) => n !== "archive" && !n.startsWith(".") && statSync(join(dir, n)).isDirectory())
    .sort();
}
