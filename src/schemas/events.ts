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

export const SessionRefSchema = z.object({
  harness: z.enum(["claude", "codex"]),
  sessionId: z.string().min(1),
  path: z.string().optional(),
});

export const VersionsSchema = z.object({
  factory: z.string(),
  harnessCli: z.string().optional(),
  /** Hash of each prompt layer that contributed to this step, by layer name. */
  promptHashes: z.record(z.string(), z.string()).optional(),
});

/**
 * Factory events are content-light by construction: ids, hashes, verdicts, counts, usage and references.
 * Prompts, transcripts, source and tool output live in harness sessions and artifacts and are referenced only.
 */
export const EventSchema = z.object({
  seq: z.number().int().positive(),
  ts: z.string(),
  runId: z.string().min(1),
  type: z.string().min(1),
  taskId: z.string().optional(),
  attempt: z.number().int().positive().optional(),
  role: z.enum(["planner", "coder", "tester", "reviewer", "publisher", "approver"]).optional(),
  harness: z.enum(["claude", "codex"]).optional(),
  model: z.string().optional(),
  /** seq of the event that caused this one, e.g. the failing gate behind a retry. */
  parent: z.number().int().positive().optional(),
  gate: z.string().optional(),
  ok: z.boolean().optional(),
  /** null means the harness kept no session. Absent means not applicable to this event. */
  sessionRef: SessionRefSchema.nullable().optional(),
  evidenceRef: z.string().optional(),
  tokens: z.object({ input: z.number().optional(), output: z.number().optional() }).optional(),
  costUsd: z.number().nullable().optional(),
  durationMs: z.number().optional(),
  versions: VersionsSchema,
  data: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).optional(),
});
export type FactoryEvent = z.infer<typeof EventSchema>;
export type SessionRef = z.infer<typeof SessionRefSchema>;
