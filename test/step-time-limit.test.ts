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

// The step time limit setting (budgets.maxStepMs): its default, its range, and its visibility when a project loosens it.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { main } from "../src/cli.js";
import { ConfigError, resolveConfig } from "../src/config/load.js";
import { RunStore } from "../src/run/store.js";
import { runFiles } from "../src/trace/paths.js";
import { factoryDir } from "../src/workspace/git.js";
import { CONFIG, world, type World } from "./support/e2e.js";

const roles = {
  planner: { harness: "claude", model: "u-planner" },
  coder: { harness: "codex", model: "u-coder" },
  reviewer: { harness: "claude", model: "u-reviewer" },
};

let dir: string;
let repo: string;
let home: string;
let env: NodeJS.ProcessEnv;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "sf-steps-"));
  repo = join(dir, "repo");
  home = join(dir, "home");
  mkdirSync(repo);
  mkdirSync(home);
  env = { HOME: join(dir, "nohome"), SOFTWARE_FACTORY_HOME: home };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function putJson(file: string, content: unknown): void {
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, JSON.stringify(content));
}
const user = (c: unknown) => putJson(join(home, "config.json"), c);
const project = (c: unknown) => putJson(join(repo, ".software-factory", "config.json"), c);
const resolveIt = () => resolveConfig({ repo, env });
function problemsOf(f: () => unknown): string[] {
  try {
    f();
  } catch (e) {
    if (e instanceof ConfigError) return e.problems;
    throw e;
  }
  throw new Error("expected a ConfigError");
}

describe("the step time limit setting", () => {
  // scenario: step-time-limit-setting/limit-not-set
  it("is 600000 milliseconds when no configuration file sets it // scenario: step-time-limit-setting/limit-not-set", () => {
    project({ roles });
    expect(resolveIt().config.budgets.maxStepMs).toBe(600000);
  });

  // scenario: step-time-limit-setting/limit-set
  it("is the value a configuration file sets // scenario: step-time-limit-setting/limit-set", () => {
    project({ roles, budgets: { maxStepMs: 1200000 } });
    expect(resolveIt().config.budgets.maxStepMs).toBe(1200000);
  });

  // scenario: step-time-limit-setting/limit-out-of-range
  it("rejects 0, a negative number, a fraction and 2147483648, and the error names budgets.maxStepMs // scenario: step-time-limit-setting/limit-out-of-range", () => {
    for (const bad of [0, -600000, 1.5, 2147483648]) {
      project({ roles, budgets: { maxStepMs: bad } });
      const p = problemsOf(resolveIt).join("\n");
      expect(p, `value ${bad}`).toContain("budgets.maxStepMs");
    }
    project({ roles, budgets: { maxStepMs: 2147483647 } });
    expect(resolveIt().config.budgets.maxStepMs).toBe(2147483647);
  });
});

describe("a looser step time limit is visible in the resolved configuration", () => {
  const withUser = (maxStepMs?: number) => user({ roles, budgets: { maxCalls: 60, maxRetriesPerTask: 3, ...(maxStepMs === undefined ? {} : { maxStepMs }) } });

  // scenario: a-looser-step-time-limit-is-visible/project-allows-longer-steps
  it("lists budgets.maxStepMs with both values when the project allows longer steps // scenario: a-looser-step-time-limit-is-visible/project-allows-longer-steps", () => {
    withUser(600000);
    project({ budgets: { maxStepMs: 1200000 } });
    const l = resolveIt().loosened;
    expect(l.map((x) => x.split(":")[0])).toEqual(["budgets.maxStepMs"]);
    expect(l[0]).toContain("600000");
    expect(l[0]).toContain("1200000");
  });

  // scenario: a-looser-step-time-limit-is-visible/project-limit-is-not-looser
  it("lists nothing when the project limit is the user's or lower // scenario: a-looser-step-time-limit-is-visible/project-limit-is-not-looser", () => {
    withUser(600000);
    project({ budgets: { maxStepMs: 600000 } });
    expect(resolveIt().loosened).toEqual([]);
    project({ budgets: { maxStepMs: 300000 } });
    expect(resolveIt().loosened).toEqual([]);
  });

  // scenario: a-looser-step-time-limit-is-visible/user-sets-no-step-limit
  it("lists nothing when only the project sets a step limit // scenario: a-looser-step-time-limit-is-visible/user-sets-no-step-limit", () => {
    withUser();
    project({ budgets: { maxStepMs: 1200000 } });
    expect(resolveIt().loosened).toEqual([]);
  });
});

describe("a looser step time limit at the plan gate and in the trace", () => {
  const strictUser = { ...CONFIG, budgets: { maxCalls: 60, maxRetriesPerTask: 3, maxStepMs: 600000 } };

  async function eventsOf(w: World) {
    const store = new RunStore(join(await factoryDir(w.repo), "runs"));
    return readFileSync(runFiles(store, store.list().at(-1)!).events, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l) as { type: string; data?: Record<string, unknown> });
  }

  // scenario: a-looser-step-time-limit-is-visible/project-allows-longer-steps
  it("is listed at the plan gate with both values and recorded as config.loosened // scenario: a-looser-step-time-limit-is-visible/project-allows-longer-steps", async () => {
    const w = await world({ config: { budgets: { maxStepMs: 1200000 } } });
    writeFileSync(join(w.home, "config.json"), JSON.stringify(strictUser));
    expect(await main(["run", "add a slugify helper"], w.env())).toBe(0);
    const plan = w.asked[0]!;
    expect(plan.kind).toBe("plan");
    expect(plan.summary).toContain("This project's configuration is less strict than yours:");
    const line = plan.summary.split("\n").find((l) => l.includes("budgets.maxStepMs"));
    expect(line).toBeDefined();
    expect(line).toContain("600000");
    expect(line).toContain("1200000");
    const recorded = (await eventsOf(w)).find((e) => e.type === "config.loosened");
    expect(recorded).toBeDefined();
    expect(String(recorded?.data?.settings)).toContain("budgets.maxStepMs");
  });

  // scenario: a-looser-step-time-limit-is-visible/project-limit-is-not-looser
  it("is not listed at the plan gate when the project limit is not looser // scenario: a-looser-step-time-limit-is-visible/project-limit-is-not-looser", async () => {
    const w = await world({ config: { budgets: { maxStepMs: 600000 } } });
    writeFileSync(join(w.home, "config.json"), JSON.stringify(strictUser));
    expect(await main(["run", "add a slugify helper"], w.env())).toBe(0);
    expect(w.asked[0]!.summary).not.toContain("budgets.maxStepMs");
    expect((await eventsOf(w)).some((e) => e.type === "config.loosened")).toBe(false);
  });

  // scenario: a-looser-step-time-limit-is-visible/user-sets-no-step-limit
  it("is not listed at the plan gate when only the project sets a step limit // scenario: a-looser-step-time-limit-is-visible/user-sets-no-step-limit", async () => {
    const w = await world({ config: { budgets: { maxStepMs: 1200000 } } });
    writeFileSync(join(w.home, "config.json"), JSON.stringify(CONFIG));
    expect(await main(["run", "add a slugify helper"], w.env())).toBe(0);
    expect(w.asked[0]!.summary).not.toContain("budgets.maxStepMs");
    expect((await eventsOf(w)).some((e) => e.type === "config.loosened")).toBe(false);
  });
});

describe("the step time limit in docs/configuration.md", () => {
  const doc = readFileSync("docs/configuration.md", "utf8");
  /** The text under a heading, up to the next heading of the given depth or shallower. */
  function section(heading: RegExp, depth: 2 | 3): string {
    const m = heading.exec(doc);
    expect(m, heading.source).not.toBeNull();
    const rest = doc.slice(m!.index + m![0].length);
    const end = rest.search(new RegExp(`^#{1,${depth}} `, "m"));
    return end === -1 ? rest : rest.slice(0, end);
  }

  // scenario: a-looser-step-time-limit-is-visible/project-allows-longer-steps
  it("documents the setting and its default in the budgets section // scenario: a-looser-step-time-limit-is-visible/project-allows-longer-steps", () => {
    const s = section(/^## Budgets and retries$/m, 2);
    expect(s).toContain("maxStepMs");
    expect(s).toMatch(/600000|10 minutes/);
  });

  // scenario: a-looser-step-time-limit-is-visible/project-allows-longer-steps
  it("names the setting in the less-strict section, where the loosening notice is described // scenario: a-looser-step-time-limit-is-visible/project-allows-longer-steps", () => {
    expect(section(/^### When a project is less strict than you$/m, 3)).toContain("maxStepMs");
  });
});
