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

import type { Plan, PlanTask } from "../schemas/plan.js";

/** Expand a task's coverage to scenario ids in plan order. */
export function coveredScenarios(plan: Plan, task: PlanTask): string[] {
  const ids = new Set(task.covers);
  return plan.requirements.flatMap((requirement) => {
    const coversRequirement = ids.has(requirement.id);
    return requirement.scenarios
      .filter((scenario) => coversRequirement || ids.has(scenario.id))
      .map((scenario) => scenario.id);
  });
}
