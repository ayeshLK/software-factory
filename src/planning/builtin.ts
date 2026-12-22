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

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Plan } from "../schemas/plan.js";
import { coverageProblems } from "./coverage.js";
import { parsePlanDir, section } from "./format.js";
import { changeDir, type PlanValidation, type Planner } from "./planner.js";
import { builtInPromptSet, type PromptSet } from "../prompts/load.js";

const MIN_PURPOSE = 50;

/** Plans without the OpenSpec CLI: the same on-disk layout, validated by the factory itself. */
export class BuiltinPlanner implements Planner {
  readonly name = "builtin" as const;

  readonly promptKey = "planner.builtin" as const;

  constructor(readonly prompts: PromptSet = builtInPromptSet()) {}

  async validate(workspace: string, change: string): Promise<PlanValidation> {
    const dir = changeDir(workspace, change);
    const { plan, problems: structural } = parsePlanDir(dir);
    if (plan) structural.push(...coverageProblems(plan));
    const file = join(dir, "proposal.md");
    const why = (existsSync(file) ? section(readFileSync(file, "utf8"), "Why") : undefined) ?? "";
    const purpose = why.length >= MIN_PURPOSE ? [] : [`proposal.md: the "## Why" section must state the purpose in at least ${MIN_PURPOSE} characters`];
    return { structural, purpose };
  }

  load(workspace: string, change: string): Plan {
    const { plan, problems } = parsePlanDir(changeDir(workspace, change));
    if (!plan) throw new Error(`plan ${change} is not valid:\n${problems.join("\n")}`);
    return plan;
  }

  async finalize(_workspace: string, change: string): Promise<{ ok: boolean; message: string }> {
    return { ok: true, message: `plan ${change} kept as a record under ${"openspec"}/changes/` };
  }
}
