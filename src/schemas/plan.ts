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

import { z } from "zod";

export const RiskLevel = z.enum(["low", "medium", "high"]);
export type RiskLevel = z.infer<typeof RiskLevel>;

const Id = z.string().min(1).regex(/^\S+$/, "ids must not contain whitespace");

export const ScenarioSchema = z.object({
  id: Id,
  name: z.string().min(1),
  when: z.string().min(1),
  then: z.string().min(1),
});

export const RequirementSchema = z.object({
  id: Id,
  name: z.string().min(1),
  text: z.string().min(1),
  scenarios: z.array(ScenarioSchema).min(1, "a requirement needs at least one scenario"),
});

/** A requirement the plan's change removes: existing behavior (and tests) that no longer hold. */
export const RemovedRequirementSchema = z.object({
  name: z.string().min(1),
  reason: z.string(),
});

export const PlanTaskSchema = z.object({
  id: Id,
  description: z.string().min(1),
  dependsOn: z.array(Id).default([]),
  covers: z.array(Id).default([]),
  /** Retains marker presence even when it lists no ids. */
  hasCoversMarker: z.literal(true).optional(),
  /** The files this task creates or changes and the names they export. Empty when the task declares none. */
  interface: z.array(z.object({ path: z.string().min(1), exports: z.array(z.string().min(1)).min(1) })).default([]),
  /** Directions for one role alone. Shared directions stay in the description. */
  coderNotes: z.array(z.string().min(1)).default([]),
  testerNotes: z.array(z.string().min(1)).default([]),
  /** Changes nothing; judged by the pinned commands alone, with no agent steps. */
  verifyOnly: z.boolean().default(false),
});

export const VerificationCommandSchema = z.object({
  name: z.string().min(1),
  command: z.string().min(1),
});

export const ApprovalSchema = z.object({
  contentHash: z.string().min(1),
  approvedAt: z.string().min(1),
  approvedBy: z.string().min(1),
});

/** The factory-owned Plan contract. Every planner produces this; every downstream role consumes it. */
export const PlanSchema = z
  .object({
    version: z.literal(1),
    name: z.string().min(1),
    purpose: z.string().min(1),
    /** A short name for the run; when the plan has none that can be used, `titleProblem` says why. */
    title: z.string().min(1).optional(),
    titleProblem: z.string().optional(),
    brief: z.string().optional(),
    /** The plan's design.md, which the reviewer is held to. */
    design: z.string().optional(),
    requirements: z.array(RequirementSchema).min(1),
    removed: z.array(RemovedRequirementSchema).default([]),
    tasks: z.array(PlanTaskSchema).min(1),
    risk: RiskLevel,
    verificationCommands: z.array(VerificationCommandSchema).min(1, "at least one verification command is required"),
    /** Run once in the run's worktree after approval and before the first task, to install what the commands need. */
    setupCommand: VerificationCommandSchema.optional(),
    /** Run by the red check in place of the verification commands, once for each of the task's test files. */
    redCheckCommand: VerificationCommandSchema.optional(),
    assumptions: z.array(z.string()).default([]),
    approval: ApprovalSchema.optional(),
  })
  .superRefine((plan, ctx) => {
    const dup = (items: string[], path: string) => {
      const seen = new Set<string>();
      for (const id of items) {
        if (seen.has(id)) ctx.addIssue({ code: "custom", message: `duplicate ${path} id: ${id}`, path: [path] });
        seen.add(id);
      }
    };
    dup(plan.requirements.map((r) => r.id), "requirements");
    dup(plan.requirements.flatMap((r) => r.scenarios.map((s) => s.id)), "scenarios");
    dup(plan.tasks.map((t) => t.id), "tasks");
    const taskIds = new Set(plan.tasks.map((t) => t.id));
    for (const t of plan.tasks) {
      for (const d of t.dependsOn) {
        if (!taskIds.has(d)) ctx.addIssue({ code: "custom", message: `task ${t.id} depends on unknown task ${d}`, path: ["tasks"] });
      }
    }
  });

export type Plan = z.infer<typeof PlanSchema>;
export type PlanTask = z.infer<typeof PlanTaskSchema>;
