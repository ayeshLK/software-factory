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

import { expect } from "vitest";
import { parsePlanDir, planContentHash } from "../../src/planning/format.js";
import { readTasks } from "../../src/planning/tasks.js";
import { join } from "node:path";

/**
 * The checks every planner's output must pass, because downstream roles and gates rely on them.
 * Run against fixture plans from each planner so neither drifts from the Plan contract.
 */
export function assertConformsToPlanContract(changeDir: string): void {
  const { plan, problems } = parsePlanDir(changeDir);
  expect(problems).toEqual([]);
  expect(plan).toBeDefined();
  const p = plan!;
  expect(p.purpose.length).toBeGreaterThan(20);
  expect(["low", "medium", "high"]).toContain(p.risk);
  expect(p.verificationCommands.length).toBeGreaterThan(0);
  for (const r of p.requirements) {
    expect(r.scenarios.length).toBeGreaterThan(0);
    for (const s of r.scenarios) {
      expect(s.id.startsWith(`${r.id}/`)).toBe(true);
      expect(s.when).not.toBe("");
      expect(s.then).not.toBe("");
    }
  }
  const ids = new Set(p.tasks.map((t) => t.id));
  for (const t of p.tasks) for (const d of t.dependsOn) expect(ids.has(d)).toBe(true);
  expect(readTasks(join(changeDir, "tasks.md")).every((t) => !t.done)).toBe(true); // a fresh plan has nothing done
  expect(planContentHash(changeDir)).toMatch(/^[0-9a-f]{64}$/);
}
