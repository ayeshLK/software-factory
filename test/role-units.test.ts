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

import { expect, it } from "vitest";

import type { FactoryEvent } from "../src/schemas/events.js";
import { roleUnits, type RoleStep, type RunData } from "../src/trace/report.js";

function run(events: (Partial<FactoryEvent> & Pick<FactoryEvent, "type">)[]): RunData {
  return {
    id: "run-1",
    events: events.map((event, index) => ({
      seq: index + 1,
      ts: `2026-02-01T00:00:0${index}Z`,
      runId: "run-1",
      versions: { factory: "test" },
      ...event,
    })),
  };
}

const cases: { step: RoleStep; call: Partial<FactoryEvent> & Pick<FactoryEvent, "type">; outcome: Partial<FactoryEvent> & Pick<FactoryEvent, "type"> }[] = [
  { step: "planner", call: { type: "plan.attempt" }, outcome: { type: "gate", gate: "plan-valid", ok: true } },
  { step: "reviewer-verify", call: { type: "step", data: { phase: "verify" } }, outcome: { type: "gate", gate: "red", ok: true } },
  { step: "coder", call: { type: "step", data: { phase: "code" } }, outcome: { type: "task.done" } },
  { step: "reviewer-review", call: { type: "step", data: { phase: "review" } }, outcome: { type: "gate", gate: "review", ok: true } },
];

// scenario: low-first-pass-rate-per-role/rate-shown-per-binding, prompt-change-effect/core-or-input-layer-change-ignored
it.each(cases)("counts a first-pass $step unit with first-attempt metadata", ({ step, call, outcome }) => {
  const task = step === "planner" ? {} : { taskId: "1.1" };
  const firstCall = {
    ...call,
    ...task,
    attempt: 1,
    harness: "codex" as const,
    model: "first-model",
    versions: { factory: "test", promptHashes: { role: "role-hash", additions: "additions-hash", core: "core", input: "input" } },
  };
  const accepted = { ...outcome, ...task, attempt: 1 };
  const units = roleUnits(run([firstCall, accepted]));
  expect(units[step]).toEqual([{
    ...task,
    runId: "run-1",
    ts: "2026-02-01T00:00:00Z",
    firstPass: true,
    harness: "codex",
    model: "first-model",
    promptHash: JSON.stringify(["role-hash", "additions-hash"]),
  }]);
  expect(roleUnits(run([firstCall]))[step]).toEqual([]);
});

// scenario: low-first-pass-rate-per-role/rate-shown-per-binding
it.each(cases)("counts a retry-only $step unit without attributing the retry binding", ({ step, call, outcome }) => {
  const task = step === "planner" ? {} : { taskId: "1.1" };
  const failed = { type: "gate", gate: outcome.gate ?? "verification", ...task, attempt: 1, ok: false };
  const events = step === "planner"
    ? [failed, { ...outcome, attempt: 2 }]
    : [{ ...call, ...task, attempt: 2, harness: "claude" as const }, { ...outcome, ...task, attempt: 2 }];
  expect(roleUnits(run(events))[step]).toEqual([{
    ...task,
    runId: "run-1",
    ts: step === "planner" ? "2026-02-01T00:00:00Z" : "2026-02-01T00:00:01Z",
    firstPass: false,
  }]);
});
