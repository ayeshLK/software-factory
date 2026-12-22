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
import { ConfigSchema, publisherBinding } from "../src/schemas/config.js";
import { EventSchema } from "../src/schemas/events.js";
import { PlanSchema } from "../src/schemas/plan.js";
import { RunSchema } from "../src/schemas/run.js";
import { FACTORY_VERSION } from "../src/version.js";
import { readFileSync } from "node:fs";

const scenario = { id: "S1", name: "ok", when: "a", then: "b" };
const plan = () => ({
  version: 1,
  name: "demo",
  purpose: "demo plan",
  requirements: [{ id: "R1", name: "r", text: "The system SHALL x", scenarios: [scenario] }],
  tasks: [{ id: "T1", description: "do it" }, { id: "T2", description: "then this", dependsOn: ["T1"] }],
  risk: "low",
  verificationCommands: [{ name: "test", command: "npm test" }],
});

describe("plan schema", () => {
  it("accepts a complete plan and defaults optional parts", () => {
    const p = PlanSchema.parse(plan());
    expect(p.assumptions).toEqual([]);
    expect(p.tasks[0]?.dependsOn).toEqual([]);
  });

  it("rejects a requirement without a scenario", () => {
    const p = plan();
    p.requirements[0]!.scenarios = [];
    const r = PlanSchema.safeParse(p);
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.error?.issues)).toContain("at least one scenario");
  });

  it("rejects missing risk and missing verification commands", () => {
    const { risk: _risk, ...noRisk } = plan();
    expect(PlanSchema.safeParse(noRisk).success).toBe(false);
    expect(PlanSchema.safeParse({ ...plan(), verificationCommands: [] }).success).toBe(false);
  });

  it("rejects duplicate ids and unknown task dependencies", () => {
    const dupTask = { ...plan(), tasks: [{ id: "T1", description: "a" }, { id: "T1", description: "b" }] };
    expect(PlanSchema.safeParse(dupTask).success).toBe(false);
    const badDep = { ...plan(), tasks: [{ id: "T1", description: "a", dependsOn: ["T9"] }] };
    expect(PlanSchema.safeParse(badDep).success).toBe(false);
  });
});

describe("run, event and config schemas", () => {
  it("validates a run record and rejects an unknown state", () => {
    const run = { version: 1, id: "r1", createdAt: "t", updatedAt: "t", state: "planning", tasks: [], calls: 0 };
    expect(RunSchema.safeParse(run).success).toBe(true);
    expect(RunSchema.safeParse({ ...run, state: "sleeping" }).success).toBe(false);
  });

  it("accepts an event with a null session reference and rejects a bad harness", () => {
    const ev = { seq: 1, ts: "t", runId: "r1", type: "step", sessionRef: null, versions: { factory: "0" } };
    expect(EventSchema.safeParse(ev).success).toBe(true);
    expect(EventSchema.safeParse({ ...ev, harness: "gemini" }).success).toBe(false);
  });

  const config = () => ({
    roles: {
      planner: { harness: "claude", model: "opus" },
      coder: { harness: "codex", model: "m" },
      reviewer: { harness: "claude", model: "sonnet" },
    },
    policy: { low: "auto", medium: "human", high: "human_plus_reviewer" },
  });

  it("applies budget defaults and rejects an unknown harness or an unmapped risk level", () => {
    const c = ConfigSchema.parse(config());
    expect(c.budgets.maxRetriesPerTask).toBe(3);
    const badHarness = config();
    (badHarness.roles.coder as { harness: string }).harness = "gemini";
    expect(ConfigSchema.safeParse(badHarness).success).toBe(false);
    const { high: _h, ...partial } = config().policy;
    expect(ConfigSchema.safeParse({ ...config(), policy: partial }).success).toBe(false);
  });

  // scenario: role-execution/default-binding
  it("runs the publisher on the reviewer's harness and model when no binding is configured", () => {
    const c = ConfigSchema.parse(config());
    expect(c.roles.publisher).toBeUndefined();
    expect(publisherBinding(c.roles)).toEqual({ harness: "claude", model: "sonnet" });
  });

  // scenario: role-execution/project-binding
  it("uses a bound publisher for the publisher only", () => {
    const c = ConfigSchema.parse({ ...config(), roles: { ...config().roles, publisher: { harness: "codex", model: "small" } } });
    expect(publisherBinding(c.roles)).toEqual({ harness: "codex", model: "small" });
    expect(c.roles.reviewer).toEqual({ harness: "claude", model: "sonnet" });
  });

  it("takes an optional pull request title pattern and rejects one that is not a regular expression", () => {
    expect(ConfigSchema.parse(config()).pullRequest).toEqual({});
    expect(ConfigSchema.parse({ ...config(), pullRequest: { titlePattern: "^(feat|fix): " } }).pullRequest.titlePattern).toBe("^(feat|fix): ");
    expect(ConfigSchema.safeParse({ ...config(), pullRequest: { titlePattern: "(" } }).success).toBe(false);
  });

  it("keeps the exported factory version in sync with package.json", () => {
    expect(FACTORY_VERSION).toBe((JSON.parse(readFileSync("package.json", "utf8")) as { version: string }).version);
  });
});
