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
import { RiskLevel } from "./plan.js";

export const Harness = z.enum(["claude", "codex"]);
export type Harness = z.infer<typeof Harness>;

export const RoleBindingSchema = z.object({
  harness: Harness,
  model: z.string().min(1),
});
export type RoleBinding = z.infer<typeof RoleBindingSchema>;

export const AgentRole = z.enum(["planner", "coder", "reviewer"]);
export type AgentRole = z.infer<typeof AgentRole>;

export const ApprovalAction = z.enum(["auto", "human", "human_plus_reviewer"]);
export type ApprovalAction = z.infer<typeof ApprovalAction>;

export const BudgetsSchema = z.object({
  maxCalls: z.number().int().positive().default(60),
  maxRetriesPerTask: z.number().int().nonnegative().default(3),
  maxElapsedMs: z.number().int().positive().default(2 * 60 * 60 * 1000),
});
export type Budgets = z.infer<typeof BudgetsSchema>;

export const ConfigSchema = z.object({
  /** Branch that runs start from and pull requests target. Detected from the repository when omitted. */
  baseBranch: z.string().min(1).optional(),
  roles: z.object({
    planner: RoleBindingSchema,
    coder: RoleBindingSchema,
    reviewer: RoleBindingSchema,
  }),
  budgets: BudgetsSchema.default(() => BudgetsSchema.parse({})),
  /** Fresh session or resume the previous one when a role is retried. */
  retrySession: z.partialRecord(AgentRole, z.enum(["fresh", "resume"])).default({}),
  /** Every risk level must be mapped to an action. */
  policy: z.object({
    low: ApprovalAction,
    medium: ApprovalAction,
    high: ApprovalAction,
  } satisfies Record<RiskLevel, typeof ApprovalAction>),
});
export type Config = z.infer<typeof ConfigSchema>;
