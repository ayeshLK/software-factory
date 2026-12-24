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

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { mergeLayers, parseConfig } from "../src/config/load.js";

describe("docs/configuration.md", () => {
  const doc = readFileSync("docs/configuration.md", "utf8");
  const blocks = [...doc.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => m[1]!);

  it("has examples, and every one validates against the configuration schema", () => {
    expect(blocks.length).toBeGreaterThanOrEqual(6);
    for (const [i, b] of blocks.entries()) expect(() => parseConfig(JSON.parse(b)), `example ${i + 1}`).not.toThrow();
  });

  it("documents each setting the schema has", () => {
    for (const key of ["roles", "budgets", "retrySession", "baseBranch", "risk", "prompts", "trace", "sensitivePaths", "promptDir", "allowReplace", "redactPatterns", "redactEnv", "maxCalls", "maxRetriesPerTask", "maxElapsedMs", "publisher", "titlePattern"]) {
      expect(doc, key).toContain(key);
    }
  });

  it("has a layering example whose user and project files merge into a valid configuration", () => {
    const user = /```jsonc user\n([\s\S]*?)```/.exec(doc)?.[1];
    const project = /```jsonc project\n([\s\S]*?)```/.exec(doc)?.[1];
    expect(user).toBeTruthy();
    expect(project).toBeTruthy();
    const config = parseConfig(mergeLayers(JSON.parse(user!), JSON.parse(project!)));
    expect(config.roles.planner.model).toBe("opus"); // from the user file
    expect(config.roles.reviewer.harness).toBe("codex"); // from the project file
    expect(() => parseConfig(JSON.parse(project!))).toThrow(); // the project file alone is not a complete configuration
  });

  it("documents the user level: locations, the override, init --user and the loosening notice", () => {
    for (const t of ["~/.software-factory/config.json", ".software-factory/config.json", "~/.software-factory/prompts", "SOFTWARE_FACTORY_HOME", "init --user", "--config", "config.loosened", "less strict"]) {
      expect(doc, t).toContain(t);
    }
    expect(doc).not.toMatch(/`\.factory\/(config|prompts)/); // the former folder is only mentioned as history
  });

  it("no longer documents a policy setting and says removing it is required // scenario: the-removed-policy-setting-is-rejected/project-file-still-sets-policy, the-removed-policy-setting-is-rejected/starter-file", () => {
    expect(doc).not.toMatch(/"policy"\s*:/);
    expect(doc).not.toMatch(/^#+\s*Approval policy/im);
    expect(doc).not.toMatch(/human_plus_reviewer/);
    expect(doc).toMatch(/`policy`[^\n]*(removed|delete)|(removed|delete)[^\n]*`policy`/i);
    expect(doc).toMatch(/(must|required|refuse|rejected)[^\n]*(delete|remov)|(delete|remov)[^\n]*(must|required|refuse|rejected)/i);
  });

  it("documents each prompt the factory can assemble", () => {
    for (const p of ["planner.openspec.md", "planner.builtin.md", "coder.md", "reviewer.verify.md", "reviewer.review.md", "publisher.md"]) expect(doc).toContain(p);
  });
});

describe("README approval wording", () => {
  const readme = readFileSync("README.md", "utf8");

  it("says pull requests open without an approval and the merge is the human gate // scenario: pull-request-opens-without-a-human-approval/high-risk-change, a-run-stops-at-an-opened-pull-request/pull-request-left-for-a-person", () => {
    expect(readme).not.toMatch(/approval policy/i);
    expect(readme).not.toMatch(/Approval comes from your policy/i);
    expect(readme).not.toMatch(/approves? shipping/i);
    expect(readme).toMatch(/without (an |any )?approval/i);
    expect(readme).toMatch(/merg\w+[^\n]*(human|person|gate)|(human|person|gate)[^\n]*merg/i);
  });
});

describe("control-plane documentation", () => {
  it("lists every command in COMMANDS in the README command table", async () => {
    const { COMMANDS } = await import("../src/cli.js");
    const readme = readFileSync("README.md", "utf8");
    const rows = readme.split("\n").filter((l) => l.startsWith("|"));
    for (const c of COMMANDS) {
      expect(
        rows.some((r) => new RegExp(`\`${c.name}[\\s\`]|/ \`${c.name}[\\s\`]`).test(r)),
        `README table row for ${c.name}`,
      ).toBe(true);
    }
  });

  it("docs/control-plane.md covers serve, loopback, the token and read-only use", () => {
    const doc = readFileSync("docs/control-plane.md", "utf8");
    expect(doc).toContain("serve");
    expect(doc).toContain("127.0.0.1");
    expect(doc).toMatch(/token/i);
    expect(doc).toMatch(/read-only/i);
    expect(doc).toContain("software-factory approve");
    expect(doc).toContain("software-factory reject");
  });
});
