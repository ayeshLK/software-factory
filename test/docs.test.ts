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

  it("documents the followUp settings // scenario: follow-up-settings-are-configurable/defaults", () => {
    for (const key of ["followUp", "enabled", "pollMinutes", "settleMinutes", "maxRounds", "comments", "everyone", "trusted"]) {
      expect(doc, key).toMatch(new RegExp(`\\b${key}\\b`));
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
    for (const p of ["planner.openspec.md", "planner.builtin.md", "coder.md", "reviewer.verify.md", "reviewer.review.md", "reviewer.triage.md", "publisher.md"]) expect(doc).toContain(p);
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

  // scenario: decision-endpoints/approve-continues-the-run, decision-endpoints/reject-from-the-dashboard
  it("docs/control-plane.md covers serve, loopback, the token and dashboard decisions", () => {
    const doc = readFileSync("docs/control-plane.md", "utf8");
    expect(doc).toContain("serve");
    expect(doc).toContain("127.0.0.1");
    expect(doc).toMatch(/token/i);
    expect(doc).not.toMatch(/read-only/i);
    expect(doc).toMatch(/\bApprove\b/);
    expect(doc).toMatch(/\bReject\b/);
    expect(doc).toContain("software-factory approve");
    expect(doc).toContain("software-factory reject");
  });
});

describe("follow-up documentation", () => {
  // Line wrapping must not decide whether a sentence is found. Read inside each test, so a missing guide fails the tests, not the file.
  const read = (path: string): string => readFileSync(path, "utf8").replace(/\s+/g, " ");
  const guide = (): string => read("docs/follow-up.md");
  const noSandbox = /unsandboxed|\b(no|not|without|missing)\b[^.]{0,80}sandbox|sandbox[^.]{0,80}\b(no|not|missing)\b/i;

  it("tells how to start the watcher // scenario: one-watcher-follows-runs-in-every-repository/single-pass, runs-enrol-when-their-pull-request-opens/reminder-to-start-the-watcher", () => {
    const doc = guide();
    expect(doc).toContain("software-factory watch");
    expect(doc).toContain("watch --once");
  });

  it("tells what a round does and that it never merges // scenario: follow-up-never-merges-the-pull-request/pull-request-stays-open", () => {
    const doc = guide();
    expect(doc).toMatch(/\bround/i);
    expect(doc).toMatch(/\bcomments?\b/i);
    expect(doc).toMatch(/\bconflicts?\b/i);
    expect(doc).toMatch(/\b(never|not|no)\b[^.]{0,80}\bmerg(e|es|ed|ing)\b[^.]{0,80}pull request|pull request[^.]{0,80}\b(never|not)\b[^.]{0,40}\bmerg/i);
  });

  it("covers approving and rejecting a waiting round // scenario: every-push-is-verified-and-its-risk-recorded/sensitive-path-touched, a-person-can-end-a-waiting-round/round-rejected", () => {
    const doc = guide();
    expect(doc).toMatch(/\bapprove\b/);
    expect(doc).toContain("software-factory approve");
    expect(doc).toContain("software-factory reject");
  });

  it("covers the settings // scenario: follow-up-settings-are-configurable/defaults, whose-comments-a-round-considers/everyone-when-configured", () => {
    const doc = guide();
    for (const key of ["followUp", "enabled", "pollMinutes", "settleMinutes", "maxRounds", "comments", "everyone", "trusted"]) {
      expect(doc, key).toMatch(new RegExp(`\\b${key}\\b`));
    }
  });

  it("states the remaining risk of untrusted comments, the trusted setting and the missing sandbox // scenario: whose-comments-a-round-considers/trusted-by-default", () => {
    const doc = guide();
    expect(doc).toMatch(/untrusted|stranger|anyone/i);
    expect(doc).toMatch(/\brisk/i);
    expect(doc).toMatch(/\btrusted\b/);
    expect(doc).toMatch(/write access/i);
    expect(doc).toMatch(noSandbox);
  });

  it("is linked from the README, which says the run can be followed up after the pull request opens // scenario: runs-enrol-when-their-pull-request-opens/enrolled-by-default", () => {
    const readme = read("README.md");
    expect(readme).toContain("(docs/follow-up.md)");
    expect(readme).toMatch(/\bwatch\b/);
    expect(readme).toMatch(/\bcomments?\b/i);
  });

  it("is reflected in SECURITY.md: comments on the pull request reach agents, without a sandbox // scenario: comments-are-filtered-before-the-coder-starts/harmful-request, whose-comments-a-round-considers/trusted-by-default", () => {
    const security = read("SECURITY.md");
    expect(security).toMatch(/\bcomments?\b/i);
    expect(security).toMatch(/pull request/i);
    expect(security).toMatch(/\btrusted\b/);
    expect(security).toMatch(noSandbox);
  });
});
