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


import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { assemble } from "../src/prompts/assemble.js";
import { loadPromptSet } from "../src/prompts/load.js";
import { ConfigSchema, testerBinding } from "../src/schemas/config.js";
import type { FactoryEvent } from "../src/schemas/events.js";
import { renderSuggestions, suggest } from "../src/trace/suggest.js";
import type { RunData } from "../src/trace/report.js";

const sonnet = { harness: "claude", model: "sonnet" };
const roles = { planner: { harness: "claude", model: "opus" }, coder: { harness: "codex", model: "gpt-6.2-sol" }, reviewer: sonnet };

describe("the tester binding", () => {
  // scenario: tester-role/no-tester-binding
  it("runs on the reviewer's harness and model when none is configured", () => {
    const config = ConfigSchema.parse({ roles });
    expect(config.roles.tester).toBeUndefined();
    expect(testerBinding(config.roles)).toEqual(sonnet);
  });

  // scenario: tester-role/tester-bound-separately
  it("uses its own binding when a project sets one, and the reviewer keeps its own", () => {
    const tester = { harness: "codex", model: "gpt-6.2-sol" };
    const config = ConfigSchema.parse({ roles: { ...roles, tester } });
    expect(testerBinding(config.roles)).toEqual(tester);
    expect(config.roles.reviewer).toEqual(sonnet);
  });
});

describe("the tester's prompt file", () => {
  const files = (entries: Record<string, string>) => {
    const dir = mkdtempSync(join(tmpdir(), "tester-prompts-"));
    for (const [name, text] of Object.entries(entries)) {
      mkdirSync(join(dir, name, ".."), { recursive: true });
      writeFileSync(join(dir, name), text);
    }
    return dir;
  };
  const text = (projectDir: string) => assemble(loadPromptSet({ userDir: files({}), projectDir }), "tester.verify", { runInput: "" });

  // scenario: tester-role/old-prompt-file-name
  it("still applies a project's file under the old name, and the customizations name it", () => {
    const built = text(files({ "reviewer.verify.md": "Prefer table-driven tests." }));
    expect(built.prompt + JSON.stringify(built.layers)).toContain("Prefer table-driven tests.");
    expect(built.customizations.join(" ")).toContain("reviewer.verify.md");
  });

  it("uses the file under the new name when both exist", () => {
    const built = text(files({ "reviewer.verify.md": "old text", "tester.verify.md": "new text" }));
    const all = built.prompt + JSON.stringify(built.layers);
    expect(all).toContain("new text");
    expect(all).not.toContain("old text");
  });
});

type Ev = Partial<FactoryEvent> & Pick<FactoryEvent, "type">;
let clock = 0;
function run(id: string, events: Ev[]): RunData {
  return {
    id,
    events: events.map((event, index) => {
      clock += 1;
      return { seq: index + 1, ts: new Date(Date.UTC(2026, 0, 1, 0, clock)).toISOString(), runId: id, versions: { factory: "test" }, ...event } as FactoryEvent;
    }),
  };
}
const failing = (id: string, gate: string) => run(id, [{ type: "gate", gate, ok: false, taskId: "1.1", attempt: 1 }]);

describe("history recorded under the reviewer's names", () => {
  // scenario: tuning-suggestions/old-and-new-gate-names-count-together
  it("counts two old failures and one new failure toward one suggestion for the tester", () => {
    const report = suggest([failing("run-a", "reviewer-verify-step"), failing("run-b", "reviewer-verify-step"), failing("run-c", "tester-verify-step")]);
    expect(report.status).toBe("some");
    const out = renderSuggestions(report);
    expect(out).toMatch(/tester/i);
    expect(out).toContain(".software-factory/prompts/tester.verify.md");
    for (const id of ["run-a", "run-b", "run-c"]) expect(out).toContain(id);
  });
});
