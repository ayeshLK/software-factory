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

import { describe, expect, it } from "vitest";

import type { FactoryEvent } from "../src/schemas/events.js";
import type { RunData } from "../src/trace/report.js";
import { renderSuggestions, suggest } from "../src/trace/suggest.js";

type Harness = "claude" | "codex";
type Ev = Partial<FactoryEvent> & Pick<FactoryEvent, "type">;

let clock = 0;
function build(id: string, events: Ev[]): RunData {
  return {
    id,
    events: events.map((event, index) => {
      clock += 1;
      const ts = new Date(Date.UTC(2026, 0, 1, 0, clock)).toISOString();
      return { seq: index + 1, ts, runId: id, versions: { factory: "test" }, ...event } as FactoryEvent;
    }),
  };
}

interface Binding { harness: Harness; model: string }
const claude: Binding = { harness: "claude", model: "model-a" };
const codex: Binding = { harness: "codex", model: "model-b" };

/** Coder work on one task: first pass means accepted on attempt 1. */
function coderTask(taskId: string, firstPass: boolean, binding: Binding = claude): Ev[] {
  const events: Ev[] = [{ type: "step", taskId, attempt: 1, ...binding, data: { phase: "code" } }];
  if (!firstPass) events.push({ type: "step", taskId, attempt: 2, ...binding, data: { phase: "code" } });
  events.push({ type: "task.done", taskId, attempt: firstPass ? 1 : 2 });
  return events;
}

/** A task where every role step passes first time. */
function healthyTask(taskId: string): Ev[] {
  return [
    { type: "step", taskId, attempt: 1, ...claude, data: { phase: "verify" } },
    { type: "gate", gate: "red", ok: true, taskId, attempt: 1 },
    ...coderTask(taskId, true),
    { type: "step", taskId, attempt: 1, ...claude, data: { phase: "review" } },
    { type: "gate", gate: "review", ok: true, taskId, attempt: 1 },
  ];
}

function text(runs: RunData[]): string {
  return renderSuggestions(suggest(runs));
}

describe("low first-pass rate per role", () => {
  // scenario: low-first-pass-rate-per-role/low-coder-first-pass-rate, suggestions-show-their-evidence/binding-snippet-included
  it("suggests a change for a coder with 2 of 6 first-pass tasks", () => {
    const runs = [
      build("run-a", [...coderTask("1.1", true), ...coderTask("1.2", false), ...coderTask("1.3", false)]),
      build("run-b", [...coderTask("1.1", true), ...coderTask("1.2", false), ...coderTask("1.3", false)]),
    ];
    const report = suggest(runs);
    expect(report.status).toBe("some");
    const out = renderSuggestions(report);
    expect(out).toContain("coder");
    expect(out).toContain("33% (2/6)");
    expect(out).toContain(".software-factory/prompts/coder.md");
    expect(out).toContain('"roles"');
    expect(out).toContain('"coder"');
    expect(out).toContain('"harness"');
    expect(out).toContain('"model"');
  });

  // scenario: suggestions-show-their-evidence/run-ids-listed
  it("lists the ids of the runs a suggestion is based on", () => {
    const runs = [
      build("run-alpha", [...coderTask("1.1", false), ...coderTask("1.2", false), ...coderTask("1.3", true)]),
      build("run-beta", [...coderTask("1.1", false), ...coderTask("1.2", false), ...coderTask("1.3", false)]),
    ];
    const out = text(runs);
    expect(out).toContain("run-alpha");
    expect(out).toContain("run-beta");
  });

  // scenario: low-first-pass-rate-per-role/rate-at-or-above-the-threshold
  it("makes no low first-pass suggestion at exactly 50%", () => {
    const run = build("run-a", [
      ...coderTask("1.1", true), ...coderTask("1.2", true), ...coderTask("1.3", true),
      ...coderTask("1.4", false), ...coderTask("1.5", false), ...coderTask("1.6", false),
    ]);
    const report = suggest([run]);
    expect(report.status).toBe("none");
    expect(renderSuggestions(report)).not.toContain(".software-factory/prompts/coder.md");
  });

  // scenario: low-first-pass-rate-per-role/too-few-units-for-the-role
  it("makes no suggestion with only 4 coder tasks", () => {
    const run = build("run-a", [
      ...coderTask("1.1", false), ...coderTask("1.2", false), ...coderTask("1.3", false), ...coderTask("1.4", false),
    ]);
    const report = suggest([run]);
    expect(report.status).not.toBe("some");
    expect(renderSuggestions(report)).not.toContain(".software-factory/prompts/coder.md");
  });

  // scenario: low-first-pass-rate-per-role/rate-shown-per-binding
  it("shows the rate and unit count for each harness and model", () => {
    const run = build("run-a", [
      ...coderTask("1.1", true, claude), ...coderTask("1.2", true, claude),
      ...coderTask("1.3", false, claude), ...coderTask("1.4", false, claude),
      ...coderTask("1.5", false, codex), ...coderTask("1.6", false, codex),
    ]);
    const out = text([run]);
    expect(out).toContain("33% (2/6)");
    expect(out).toContain("claude");
    expect(out).toContain("model-a");
    expect(out).toContain("50% (2/4)");
    expect(out).toContain("codex");
    expect(out).toContain("model-b");
    expect(out).toContain("0% (0/2)");
  });
});

describe("not enough history and no suggestions", () => {
  // scenario: not-enough-history-and-no-suggestions/empty-repository
  it("says there is not enough run history for no runs", () => {
    const report = suggest([]);
    expect(report.status).toBe("insufficient");
    const out = renderSuggestions(report);
    expect(out).toContain("not enough run history yet");
    expect(out).toMatch(/3 runs|5 units/);
  });

  // scenario: not-enough-history-and-no-suggestions/healthy-history
  it("says no suggestions when rules were evaluated and none triggered", () => {
    const runs = ["1", "2", "3", "4", "5"].map((n) =>
      build(`run-${n}`, [
        { type: "plan.attempt", attempt: 1, ...claude },
        { type: "gate", gate: "plan-valid", ok: true, attempt: 1 },
        ...healthyTask(`${n}.1`),
      ]),
    );
    const report = suggest(runs);
    expect(report.status).toBe("none");
    expect(renderSuggestions(report)).toContain("no suggestions");
  });
});

function failingRun(id: string, gate: string, times = 1): RunData {
  const events: Ev[] = [];
  for (let n = 1; n <= times; n += 1) {
    events.push({ type: "gate", gate, ok: false, taskId: "1.1", attempt: n });
  }
  return build(id, events);
}

describe("recurring gate failure", () => {
  // scenario: recurring-gate-failure/red-gate-failing-across-runs, suggestions-show-their-evidence/run-ids-listed
  it("suggests a change for the red gate failing in 3 runs", () => {
    const report = suggest([failingRun("run-a", "red"), failingRun("run-b", "red"), failingRun("run-c", "red")]);
    expect(report.status).toBe("some");
    const out = renderSuggestions(report);
    expect(out).toContain("red");
    expect(out).toMatch(/reviewer/i);
    expect(out).toMatch(/acceptance test/i);
    expect(out).toContain(".software-factory/prompts/reviewer.verify.md");
    expect(out).toMatch(/3 failures/);
    expect(out).toMatch(/3 runs/);
    for (const id of ["run-a", "run-b", "run-c"]) expect(out).toContain(id);
  });

  // scenario: recurring-gate-failure/review-gate-failing-across-runs
  it("suggests a change for the review gate failing in 3 runs", () => {
    const out = text([failingRun("run-a", "review"), failingRun("run-b", "review"), failingRun("run-c", "review")]);
    expect(out).toContain("review");
    expect(out).toMatch(/coder/i);
    expect(out).toContain(".software-factory/prompts/coder.md");
  });

  // scenario: recurring-gate-failure/failures-concentrated-in-too-few-runs
  it("makes no suggestion for 5 verification failures within 2 runs", () => {
    const runs = [
      failingRun("run-a", "verification", 3),
      failingRun("run-b", "verification", 2),
      build("run-c", [{ type: "gate", gate: "verification", ok: true, taskId: "1.1", attempt: 1 }]),
    ];
    const report = suggest(runs);
    expect(report.status).not.toBe("some");
    expect(renderSuggestions(report)).not.toContain("verification");
  });

  // scenario: recurring-gate-failure/red-gate-failing-across-runs
  it("still names an unmapped gate but without a prompt file", () => {
    const report = suggest([
      failingRun("run-a", "mystery-gate"),
      failingRun("run-b", "mystery-gate"),
      failingRun("run-c", "mystery-gate"),
    ]);
    expect(report.status).toBe("some");
    const out = renderSuggestions(report);
    expect(out).toContain("mystery-gate");
    expect(out).not.toContain(".software-factory/prompts/");
  });
});

type Hashes = Record<string, string>;
const baseHashes: Hashes = { role: "role-1", additions: "add-1", core: "core-1", input: "input-1" };

/** A coder task started on the given day, tagged with prompt layer hashes. */
function hashedCoderTask(taskId: string, day: number, firstPass: boolean, hashes: Hashes): Ev[] {
  const ts = new Date(Date.UTC(2026, 2, day, 12)).toISOString();
  const events: Ev[] = [
    { type: "step", taskId, attempt: 1, ...claude, ts, data: { phase: "code" }, versions: { factory: "test", promptHashes: hashes } },
  ];
  if (!firstPass) {
    events.push({ type: "step", taskId, attempt: 2, ...claude, ts, data: { phase: "code" }, versions: { factory: "test", promptHashes: hashes } });
  }
  events.push({ type: "task.done", taskId, attempt: firstPass ? 1 : 2, ts });
  return events;
}

/** Build one run per task so each unit has its own start day; `passes` lists first-pass results. */
function history(segments: { hashes: Hashes; passes: boolean[] }[]): RunData[] {
  const runs: RunData[] = [];
  let day = 1;
  for (const segment of segments) {
    for (const pass of segment.passes) {
      runs.push(build(`run-d${day}`, hashedCoderTask("1.1", day, pass, segment.hashes)));
      day += 1;
    }
  }
  return runs;
}

describe("prompt change effect", () => {
  // scenario: prompt-change-effect/prompt-edit-followed-by-a-drop
  it("reports a drop from 100% to 25% after the additions layer changed", () => {
    const runs = history([
      { hashes: baseHashes, passes: [true, true, true] },
      { hashes: { ...baseHashes, additions: "add-2" }, passes: [true, false, false, false] },
    ]);
    const report = suggest(runs);
    expect(report.status).toBe("some");
    const out = renderSuggestions(report);
    expect(out).toContain("coder");
    expect(out).toContain("100%");
    expect(out).toContain("25%");
    expect(out).toMatch(/drop/i);
    expect(out).toContain("2026-03-04");
  });

  // scenario: prompt-change-effect/prompt-edit-followed-by-a-drop
  it("reports a rise when the role layer changed and the rate went up", () => {
    const runs = history([
      { hashes: baseHashes, passes: [true, false, false, false] },
      { hashes: { ...baseHashes, role: "role-2" }, passes: [true, true, true] },
    ]);
    const out = text(runs);
    expect(out).toContain("25%");
    expect(out).toContain("100%");
    expect(out).toMatch(/rose|rise|rising|increase/i);
    expect(out).toContain("2026-03-05");
  });

  // scenario: prompt-change-effect/small-change-in-rate
  it("makes no suggestion when the rate moved from 67% to 75%", () => {
    const runs = history([
      { hashes: baseHashes, passes: [true, true, false] },
      { hashes: { ...baseHashes, additions: "add-2" }, passes: [true, true, true, false] },
    ]);
    const report = suggest(runs);
    expect(report.status).toBe("none");
    expect(renderSuggestions(report)).not.toMatch(/drop|rose|rise/i);
  });

  // scenario: prompt-change-effect/core-or-input-layer-change-ignored
  it("ignores a change of only the core or input layer", () => {
    const runs = history([
      { hashes: baseHashes, passes: [true, true, true] },
      { hashes: { ...baseHashes, core: "core-2", input: "input-2" }, passes: [true, false, false, false] },
    ]);
    const report = suggest(runs);
    expect(report.status).not.toBe("some");
    expect(renderSuggestions(report)).not.toMatch(/drop|rose|rise/i);
  });

  // scenario: prompt-change-effect/too-few-units-after-the-change
  it("makes no suggestion when only 2 units follow the change", () => {
    const runs = history([
      { hashes: baseHashes, passes: [true, true, true] },
      { hashes: { ...baseHashes, additions: "add-2" }, passes: [false, false] },
    ]);
    const report = suggest(runs);
    expect(report.status).not.toBe("some");
    expect(renderSuggestions(report)).not.toMatch(/drop|rose|rise/i);
  });
});

/** One task where every role step passes first time; each phase reports the given cost (null = no cost). */
function costedTask(taskId: string, costs: { verify: number | null; code: number | null; review: number | null }): Ev[] {
  return [
    { type: "step", taskId, attempt: 1, ...claude, role: "reviewer", costUsd: costs.verify, data: { phase: "verify" } },
    { type: "gate", gate: "red", ok: true, taskId, attempt: 1 },
    { type: "step", taskId, attempt: 1, ...claude, role: "coder", costUsd: costs.code, data: { phase: "code" } },
    { type: "task.done", taskId, attempt: 1 },
    { type: "step", taskId, attempt: 1, ...claude, role: "reviewer", costUsd: costs.review, data: { phase: "review" } },
    { type: "gate", gate: "review", ok: true, taskId, attempt: 1 },
  ];
}

function costedRun(id: string, costs: { verify: number | null; code: number | null; review: number | null }): RunData {
  return build(id, costedTask(`${id}.1`, costs));
}

const five = ["a", "b", "c", "d", "e"];

describe("cheaper model hint", () => {
  // scenario: cheaper-model-hint/expensive-role-that-rarely-fails
  it("suggests a cheaper model for a reviewer taking 60% of cost", () => {
    const runs = five.map((n) => costedRun(`run-${n}`, { verify: 2, code: 2, review: 6 }));
    const report = suggest(runs);
    expect(report.status).toBe("some");
    const out = renderSuggestions(report);
    expect(out).toMatch(/cheaper model/i);
    expect(out).toMatch(/low confidence/i);
    expect(out).toMatch(/reviewer/i);
    expect(out).toContain("100% (5/5)");
    expect(out).toContain("60%");
  });

  // scenario: cheaper-model-hint/expensive-role-that-rarely-fails
  it("counts planner cost from plan.step events", () => {
    const runs = five.map((n) =>
      build(`run-${n}`, [
        { type: "plan.attempt", attempt: 1, ...claude },
        { type: "plan.step", attempt: 1, role: "planner", ok: true, costUsd: 10 },
        { type: "gate", gate: "plan-valid", ok: true, attempt: 1 },
        ...costedTask(`${n}.1`, { verify: 1, code: 1, review: 1 }),
      ]),
    );
    const out = text(runs);
    expect(out).toMatch(/cheaper model/i);
    expect(out).toMatch(/planner/i);
  });

  // scenario: cheaper-model-hint/steps-without-cost-are-counted
  it("states how many calls without cost were left out", () => {
    const runs = five.map((n, i) =>
      costedRun(`run-${n}`, { verify: i < 4 ? null : 2, code: 2, review: 6 }),
    );
    const out = text(runs);
    expect(out).toMatch(/cheaper model/i);
    expect(out).toMatch(/4 calls without cost/);
  });

  // scenario: cheaper-model-hint/cheap-role-is-not-flagged
  it("makes no hint when every role is under 50% of the cost", () => {
    const runs = five.map((n) => costedRun(`run-${n}`, { verify: 3.5, code: 3.5, review: 3 }));
    const report = suggest(runs);
    expect(report.status).toBe("none");
    expect(renderSuggestions(report)).not.toMatch(/cheaper model/i);
  });
});

describe("advisory output", () => {
  // scenario: suggestions-are-advisory-and-use-metadata-only/no-policy-or-budget-suggestions
  it("never mentions policy or budgets in any rendered suggestion", () => {
    const fixtures: RunData[][] = [
      [],
      five.map((n) => costedRun(`run-${n}`, { verify: 2, code: 2, review: 6 })),
      [failingRun("run-a", "red"), failingRun("run-b", "red"), failingRun("run-c", "red")],
      [failingRun("run-a", "review"), failingRun("run-b", "review"), failingRun("run-c", "review")],
      [build("run-a", [...coderTask("1.1", false), ...coderTask("1.2", false), ...coderTask("1.3", false),
        ...coderTask("1.4", true), ...coderTask("1.5", false), ...coderTask("1.6", false)])],
      history([
        { hashes: baseHashes, passes: [true, true, true] },
        { hashes: { ...baseHashes, additions: "add-2" }, passes: [true, false, false, false] },
      ]),
    ];
    for (const runs of fixtures) {
      expect(text(runs)).not.toMatch(/policy|budgets/i);
    }
    expect(text(fixtures[1]!)).toMatch(/cheaper model/i);
  });
});
