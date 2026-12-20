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

export const RunState = z.enum([
  "planning",
  "awaiting_plan_approval",
  "building",
  "awaiting_human",
  "shipping",
  "done",
  "failed",
]);
export type RunState = z.infer<typeof RunState>;

export const TERMINAL_STATES: readonly RunState[] = ["done", "failed"];

export const TaskStatus = z.enum(["pending", "in_progress", "done", "abandoned"]);
export type TaskStatus = z.infer<typeof TaskStatus>;

export const TaskRecordSchema = z.object({
  id: z.string().min(1),
  dependsOn: z.array(z.string()).default([]),
  status: TaskStatus,
  attempts: z.number().int().nonnegative(),
});
export type TaskRecord = z.infer<typeof TaskRecordSchema>;

export const RunSchema = z.object({
  version: z.literal(1),
  id: z.string().min(1),
  createdAt: z.string(),
  updatedAt: z.string(),
  state: RunState,
  /** Why the run is in awaiting_human or failed. */
  reason: z.string().optional(),
  /** Where the run goes when a human resolves awaiting_human. */
  resumeTo: RunState.optional(),
  tasks: z.array(TaskRecordSchema),
  calls: z.number().int().nonnegative(),
});
export type Run = z.infer<typeof RunSchema>;
