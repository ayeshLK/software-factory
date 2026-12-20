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

import { existsSync } from "node:fs";
import { join } from "node:path";
import { runCommand } from "../platform/index.js";
import { BuiltinPlanner } from "./builtin.js";
import { OpenSpecPlanner } from "./openspec.js";
import { PLAN_DIR, type Planner } from "./planner.js";

export type PlannerChoice = "openspec" | "builtin";

export async function openspecAvailable(bin = "openspec"): Promise<boolean> {
  try {
    return (await runCommand(bin, ["--version"], { timeoutMs: 15_000 })).code === 0;
  } catch {
    return false;
  }
}

/**
 * OpenSpec planner when the CLI is installed and the project already uses OpenSpec; the built-in planner
 * otherwise. An explicit choice wins, and asking for OpenSpec without the CLI is an error, not a silent fallback.
 */
export async function selectPlanner(repo: string, options: { override?: PlannerChoice; openspecBin?: string } = {}): Promise<Planner> {
  const bin = options.openspecBin ?? "openspec";
  if (options.override === "builtin") return new BuiltinPlanner();
  const available = await openspecAvailable(bin);
  if (options.override === "openspec") {
    if (!available) throw new Error("the OpenSpec planner was requested but the openspec CLI is not installed");
    return new OpenSpecPlanner(bin);
  }
  return available && existsSync(join(repo, PLAN_DIR)) ? new OpenSpecPlanner(bin) : new BuiltinPlanner();
}
