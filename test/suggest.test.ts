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
