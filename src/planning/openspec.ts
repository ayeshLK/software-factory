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

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { runCommand } from "../platform/index.js";
import type { Plan } from "../schemas/plan.js";
import { coverageProblems } from "./coverage.js";
import { parsePlanDir } from "./format.js";
import { changeDir, PLAN_DIR, type PlanValidation, type Planner } from "./planner.js";
import { builtInPromptSet, type PromptSet } from "../prompts/load.js";

const MIN_PURPOSE = 50;

function specFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    return e.isDirectory() ? specFiles(p) : e.name === "spec.md" ? [p] : [];
  });
}

/** Capabilities that are new in this change (no main spec yet) and lack a `## Purpose` of enough length. */
export function capabilitiesMissingPurpose(workspace: string, change: string): string[] {
  const root = join(changeDir(workspace, change), "specs");
  const bad: string[] = [];
  for (const file of specFiles(root)) {
    const capability = relative(root, join(file, ".."));
    const isNew = !existsSync(join(workspace, PLAN_DIR, "specs", capability, "spec.md"));
    const m = /^## Purpose\s*\n([\s\S]*?)(?=^## |$(?![\s\S]))/m.exec(readFileSync(file, "utf8"));
    if (isNew && !(m && m[1]!.trim().length >= MIN_PURPOSE)) bad.push(capability);
  }
  return bad;
}

/** Plans with the OpenSpec CLI: delegates validation and archiving to it, on top of the Plan contract checks. */
export class OpenSpecPlanner implements Planner {
  readonly name = "openspec" as const;

  readonly promptKey = "planner.openspec" as const;

  constructor(
    private readonly bin = "openspec",
    readonly prompts: PromptSet = builtInPromptSet(),
  ) {}

  async validate(workspace: string, change: string): Promise<PlanValidation> {
    const structural: string[] = [];
    const v = await runCommand(this.bin, ["--no-color", "validate", change, "--strict"], { cwd: workspace, timeoutMs: 120_000 });
    if (v.code !== 0) structural.push(`openspec validate --strict failed:\n${(v.stdout + v.stderr).trim()}`);
    const { plan, problems } = parsePlanDir(changeDir(workspace, change));
    structural.push(...problems);
    if (plan) structural.push(...coverageProblems(plan));
    const missing = capabilitiesMissingPurpose(workspace, change);
    const purpose = missing.map((c) => `specs/${c}/spec.md: a new capability needs a "## Purpose" section of at least ${MIN_PURPOSE} characters`);
    return { structural, purpose };
  }

  load(workspace: string, change: string): Plan {
    const { plan, problems } = parsePlanDir(changeDir(workspace, change));
    if (!plan) throw new Error(`plan ${change} is not valid:\n${problems.join("\n")}`);
    return plan;
  }

  async finalize(workspace: string, change: string): Promise<{ ok: boolean; message: string }> {
    const r = await runCommand(this.bin, ["--no-color", "archive", change, "-y"], { cwd: workspace, timeoutMs: 120_000 });
    return { ok: r.code === 0, message: (r.stdout + r.stderr).trim().slice(-300) };
  }
}
