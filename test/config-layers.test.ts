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

import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConfigError, factoryHome, mergeLayers, resolveConfig } from "../src/config/load.js";

const roles = (h: string) => ({
  planner: { harness: "claude", model: `${h}-planner` },
  coder: { harness: "codex", model: `${h}-coder` },
  reviewer: { harness: "claude", model: `${h}-reviewer` },
});
const policy = { low: "auto", medium: "human", high: "human_plus_reviewer" };

let dir: string;
let repo: string;
let home: string;
let env: NodeJS.ProcessEnv;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "sf-layers-"));
  repo = join(dir, "repo");
  home = join(dir, "home");
  mkdirSync(repo);
  mkdirSync(home);
  env = { HOME: join(dir, "nohome"), SOFTWARE_FACTORY_HOME: home };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function put(file: string, content: unknown): string {
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, typeof content === "string" ? content : JSON.stringify(content));
  return file;
}
const user = (c: unknown) => put(join(home, "config.json"), c);
const project = (c: unknown) => put(join(repo, ".software-factory", "config.json"), c);
const resolveIt = (extra: { configFile?: string } = {}) => resolveConfig({ repo, env, ...extra });
const problems = (f: () => unknown): string[] => {
  try {
    f();
  } catch (e) {
    if (e instanceof ConfigError) return e.problems;
    throw e;
  }
  throw new Error("expected a ConfigError");
};

describe("the user's factory directory", () => {
  it("is ~/.software-factory by default", () => {
    expect(factoryHome({ HOME: "/home/someone" })).toBe("/home/someone/.software-factory");
  });
  it("is relocated by SOFTWARE_FACTORY_HOME", () => {
    expect(factoryHome({ HOME: "/home/someone", SOFTWARE_FACTORY_HOME: "/srv/factory" })).toBe("/srv/factory");
  });
  it("reads the user file from the relocated directory", () => {
    user({ roles: roles("u"), policy });
    expect(resolveIt().config.roles.coder.model).toBe("u-coder");
  });
});

describe("layered configuration", () => {
  it("uses the project file alone when there is no user file", () => {
    project({ roles: roles("p"), policy });
    const r = resolveIt();
    expect(r.config.roles.planner.model).toBe("p-planner");
    expect(r.layers.map((l) => l.kind)).toEqual(["project"]);
  });

  it("lets the project override the user", () => {
    user({ roles: roles("u"), policy, budgets: { maxCalls: 10 } });
    project({ budgets: { maxCalls: 99 } });
    expect(resolveIt().config.budgets.maxCalls).toBe(99);
  });

  it("takes from the user what the project omits", () => {
    user({ roles: roles("u"), policy });
    project({ risk: { mediumDiffLines: 123 } });
    const c = resolveIt().config;
    expect(c.roles.reviewer.model).toBe("u-reviewer");
    expect(c.risk.mediumDiffLines).toBe(123);
  });

  it("merges the sections field by field, so a partial budget keeps the user's other fields", () => {
    user({ roles: roles("u"), policy, budgets: { maxCalls: 10, maxRetriesPerTask: 1 } });
    project({ budgets: { maxCalls: 20 } });
    expect(resolveIt().config.budgets).toMatchObject({ maxCalls: 20, maxRetriesPerTask: 1 });
  });

  it("changes one role without restating the others", () => {
    user({ roles: roles("u"), policy });
    project({ roles: { reviewer: { harness: "codex", model: "p-reviewer" } } });
    const c = resolveIt().config;
    expect(c.roles.planner.model).toBe("u-planner");
    expect(c.roles.coder.model).toBe("u-coder");
    expect(c.roles.reviewer).toEqual({ harness: "codex", model: "p-reviewer" });
  });

  it("replaces a list instead of merging it", () => {
    user({ roles: roles("u"), policy, risk: { sensitivePaths: ["a/**", "b/**"] } });
    project({ risk: { sensitivePaths: ["c/**"] } });
    expect(resolveIt().config.risk.sensitivePaths).toEqual(["c/**"]);
  });

  it("does not let a configuration file reach the object prototype", () => {
    user({ roles: roles("u"), policy });
    project(`{"__proto__": {"polluted": true}, "budgets": {"constructor": {"x": 1}}}`);
    resolveIt();
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    // The guard is what keeps the merged object's own prototype intact (assigning __proto__ would swap it).
    const merged = mergeLayers({}, JSON.parse(`{"__proto__": {"polluted": true}, "a": {"__proto__": {"b": 1}}}`));
    expect(Object.getPrototypeOf(merged)).toBe(Object.prototype);
    expect((merged as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.getPrototypeOf(merged.a)).toBe(Object.prototype);
    const fromBase = mergeLayers(JSON.parse(`{"__proto__": {"polluted": true}}`), {});
    expect(Object.getPrototypeOf(fromBase)).toBe(Object.prototype);
  });
});

describe("validation and error sources", () => {
  it("fails when no layer sets the required settings, saying where they can go", () => {
    project({ budgets: { maxCalls: 5 } });
    const p = problems(resolveIt).join("\n");
    expect(p).toContain("roles: required, but no configuration file sets it");
    expect(p).toContain("policy: required, but no configuration file sets it");
    expect(p).toContain(join(repo, ".software-factory", "config.json"));
    expect(p).toContain(join(home, "config.json"));
    expect(p).toContain("software-factory init");
  });

  it("names the project file for an invalid value that it sets", () => {
    user({ roles: roles("u"), policy });
    const f = project({ policy: { high: "whenever" } });
    const p = problems(resolveIt).find((x) => x.startsWith("policy.high"));
    expect(p).toContain(f);
  });

  it("names the user file for an invalid value that it sets", () => {
    const f = user({ roles: roles("u"), policy: { ...policy, low: "never" } });
    project({ budgets: { maxCalls: 5 } });
    expect(problems(resolveIt).find((x) => x.startsWith("policy.low"))).toContain(f);
  });

  it("names the file whose section is incomplete, and says the setting is missing", () => {
    const f = project({ roles: roles("p"), policy: { low: "auto" } });
    const p = problems(resolveIt).find((x) => x.startsWith("policy.medium"));
    expect(p).toContain(f);
    expect(p).toContain("required, but no configuration file sets it");
  });

  it("names a file that is not valid JSON", () => {
    user({ roles: roles("u"), policy });
    const f = project("{ not json");
    expect(problems(resolveIt)[0]).toContain(f);
  });

  it("rejects a file that is not an object", () => {
    const f = project("[1, 2]");
    expect(problems(resolveIt)[0]).toContain(f);
  });
});

describe("--config", () => {
  it("is read in place of the project file, with the user file still below it", () => {
    user({ roles: roles("u"), policy, budgets: { maxCalls: 10 } });
    project({ budgets: { maxCalls: 77 } });
    const other = put(join(dir, "other.json"), { risk: { highDiffLines: 4321 } });
    const r = resolveIt({ configFile: other });
    expect(r.config.risk.highDiffLines).toBe(4321);
    expect(r.config.budgets.maxCalls).toBe(10); // the repository's own project file was not read
    expect(r.config.roles.coder.model).toBe("u-coder");
  });

  it("must exist", () => {
    user({ roles: roles("u"), policy });
    expect(problems(() => resolveIt({ configFile: join(dir, "missing.json") }))[0]).toContain("missing.json");
  });
});

describe("one layer when the folders coincide", () => {
  it("reads the file once when the repository is the home directory", () => {
    const f = put(join(repo, ".software-factory", "config.json"), { roles: roles("h"), policy });
    const r = resolveConfig({ repo, env: { HOME: repo } });
    expect(r.layers).toHaveLength(1);
    expect(r.layers[0]).toMatchObject({ kind: "user", file: f });
  });

  it("sees through a symbolic link to the same folder", () => {
    put(join(home, "config.json"), { roles: roles("h"), policy });
    mkdirSync(repo, { recursive: true });
    symlinkSync(home, join(repo, ".software-factory"));
    expect(resolveIt().layers).toHaveLength(1);
  });
});

describe("the former project folder", () => {
  it("is not read, and the error says where the file belongs now", () => {
    put(join(repo, ".factory", "config.json"), { roles: roles("old"), policy });
    const p = problems(resolveIt).join("\n");
    expect(p).toContain(".software-factory");
    expect(p).toContain(join(repo, ".factory", "config.json"));
  });

  it("is ignored when a current file exists", () => {
    put(join(repo, ".factory", "config.json"), { roles: roles("old"), policy });
    project({ roles: roles("new"), policy });
    expect(resolveIt().config.roles.coder.model).toBe("new-coder");
  });
});

describe("no configuration at all", () => {
  it("is undefined when it is optional", () => {
    expect(resolveConfig({ repo, env }, true)).toBeUndefined();
  });
  it("is an error that says where to put it otherwise", () => {
    const p = problems(resolveIt).join("\n");
    expect(p).toContain("no configuration found");
    expect(p).toContain("software-factory init");
  });
});

describe("settings the project loosens", () => {
  const base = { roles: roles("u") };
  const loosened = (u: object, pr: object): string[] => {
    user({ ...base, policy, ...u });
    project(pr);
    return resolveIt().loosened;
  };

  it("lists a less strict approval action, for each risk level", () => {
    const l = loosened({}, { policy: { low: "auto", medium: "auto", high: "human" } });
    expect(l).toHaveLength(2);
    expect(l[0]).toContain("policy.medium");
    expect(l[1]).toContain("policy.high");
    expect(l.join()).toContain("human_plus_reviewer");
  });

  it("lists nothing for equal or stricter actions", () => {
    expect(loosened({ policy: { low: "auto", medium: "human", high: "human" } }, { policy: { low: "human", medium: "human", high: "human_plus_reviewer" } })).toEqual([]);
  });

  it("lists larger budgets and nothing for smaller ones", () => {
    const l = loosened({ budgets: { maxCalls: 10, maxRetriesPerTask: 2, maxElapsedMs: 1000 } }, { budgets: { maxCalls: 11, maxRetriesPerTask: 1, maxElapsedMs: 2000 } });
    expect(l.map((x) => x.split(":")[0])).toEqual(["budgets.maxCalls", "budgets.maxElapsedMs"]);
  });

  it("lists higher risk thresholds and nothing for lower ones", () => {
    const l = loosened({ risk: { mediumDiffLines: 400, highDiffLines: 1500, mediumConcerns: 4 } }, { risk: { mediumDiffLines: 800, highDiffLines: 1000, mediumConcerns: 5 } });
    expect(l.map((x) => x.split(":")[0])).toEqual(["risk.mediumDiffLines", "risk.mediumConcerns"]);
  });

  it("lists a sensitive pattern the project drops, but not one it adds", () => {
    const l = loosened({ risk: { sensitivePaths: ["a/**", "b/**"] } }, { risk: { sensitivePaths: ["b/**", "c/**"] } });
    expect(l).toHaveLength(1);
    expect(l[0]).toContain("a/**");
    expect(l[0]).not.toContain("b/**");
    expect(loosened({ risk: { sensitivePaths: ["a/**"] } }, { risk: { sensitivePaths: ["a/**", "c/**"] } })).toEqual([]);
  });

  it("lists nothing for budgets and thresholds equal to the user's", () => {
    const same = { budgets: { maxCalls: 10, maxRetriesPerTask: 2, maxElapsedMs: 1000 }, risk: { mediumDiffLines: 400, highDiffLines: 1500, mediumRetries: 3, highRetries: 8, mediumConcerns: 4 } };
    expect(loosened(same, same)).toEqual([]);
  });

  it("lists nothing for a setting the user file does not set", () => {
    expect(loosened({}, { budgets: { maxCalls: 100000 }, risk: { sensitivePaths: [], highDiffLines: 99999 } })).toEqual([]);
  });

  it("lists nothing without both layers, or when both levels are one file", () => {
    project({ roles: roles("p"), policy: { low: "auto", medium: "auto", high: "auto" } });
    expect(resolveIt().loosened).toEqual([]);
    rmSync(join(repo, ".software-factory"), { recursive: true });
    user({ roles: roles("u"), policy });
    expect(resolveIt().loosened).toEqual([]);
    const f = put(join(repo, ".software-factory", "config.json"), { roles: roles("h"), policy: { low: "auto", medium: "auto", high: "auto" }, budgets: { maxCalls: 5 } });
    expect(resolveConfig({ repo, env: { HOME: repo } }).loosened).toEqual([]);
    expect(f).toContain(".software-factory");
  });

  it("compares the explicit --config file, not the repository's own project file", () => {
    user({ ...base, policy });
    project({ policy: { low: "auto", medium: "auto", high: "auto" } });
    const other = put(join(dir, "other.json"), { budgets: { maxCalls: 1 } });
    expect(resolveIt({ configFile: other }).loosened).toEqual([]);
  });
});

describe("follow-up settings", () => {
  const defaults = { enabled: true, pollMinutes: 5, settleMinutes: 10, maxRounds: 3, comments: "everyone" };

  it("has defaults when there is no followUp section, and fills the rest of a partial one // scenario: follow-up-settings-are-configurable/defaults", () => {
    project({ roles: roles("p"), policy });
    expect(resolveIt().config).toHaveProperty("followUp", defaults);
    project({ roles: roles("p"), policy, followUp: { comments: "trusted", maxRounds: 1 } });
    expect(resolveIt().config).toHaveProperty("followUp", { ...defaults, comments: "trusted", maxRounds: 1 });
  });

  const loosened = (u: object, pr: object): string[] => {
    user({ roles: roles("u"), policy, followUp: u });
    project({ followUp: pr });
    return resolveIt().loosened;
  };

  it("lists a project that accepts everyone when the user accepts trusted commenters only, not the reverse // scenario: follow-up-settings-are-configurable/project-loosens-a-follow-up-setting", () => {
    const l = loosened({ comments: "trusted" }, { comments: "everyone" });
    expect(l).toHaveLength(1);
    expect(l[0]).toContain("followUp.comments");
    expect(l[0]).toContain("everyone");
    expect(l[0]).toContain("trusted");
    expect(loosened({ comments: "everyone" }, { comments: "trusted" })).toEqual([]);
  });

  it("lists more rounds than the user allows, not fewer // scenario: follow-up-settings-are-configurable/project-loosens-a-follow-up-setting", () => {
    const l = loosened({ maxRounds: 2 }, { maxRounds: 7 });
    expect(l).toHaveLength(1);
    expect(l[0]).toContain("followUp.maxRounds");
    expect(l[0]).toContain("7");
    expect(l[0]).toContain("2");
    expect(loosened({ maxRounds: 7 }, { maxRounds: 2 })).toEqual([]);
  });

  it("lists a project that enables follow-up the user disabled, not the reverse // scenario: follow-up-settings-are-configurable/project-loosens-a-follow-up-setting", () => {
    const l = loosened({ enabled: false }, { enabled: true });
    expect(l).toHaveLength(1);
    expect(l[0]).toContain("followUp.enabled");
    expect(loosened({ enabled: true }, { enabled: false })).toEqual([]);
  });
});
