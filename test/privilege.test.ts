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

import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCommand } from "../src/platform/index.js";
import { changedBetween, findViolations, isTestFile, snapshot, type PathRules } from "../src/roles/privilege.js";
import { defaultRegistry } from "../src/roles/registry.js";

const rules: PathRules = { planDir: "openspec" };
const reg = defaultRegistry();
const paths = (role: string, files: string[]) => findViolations(reg.get(role), files, rules).map((v) => v.path);

describe("path privileges", () => {
  // scenario: role-execution/tester-writes-source
  it("rejects a tester step that changes a non-test file", () => {
    expect(paths("tester", ["src/a.ts", "test/a.test.ts", "tests/b.py", "pkg/test_c.py", "x/y_test.go"])).toEqual(["src/a.ts"]);
  });

  it("rejects a planner step that changes anything outside the plan directory", () => {
    // scenario: role-execution/reviewer-writes-source
    expect(paths("reviewer", ["test/a.test.ts"])).toEqual(["test/a.test.ts"]);
    expect(paths("planner", ["openspec/changes/x/proposal.md", "src/a.ts", "openspec-notes.md"])).toEqual(["src/a.ts", "openspec-notes.md"]);
  });

  it("rejects a coder step that changes the plan, but allows source and tests", () => {
    expect(paths("coder", ["src/a.ts", "test/a.test.ts", "openspec/changes/x/tasks.md"])).toEqual(["openspec/changes/x/tasks.md"]);
  });

  it("never lets the tester write the plan, even where the plan's layout looks like a test directory", () => {
    const planSpec = "openspec/changes/add-slugify/specs/text-utils/spec.md";
    expect(isTestFile(planSpec, rules)).toBe(false);
    expect(isTestFile("specs/user_spec.rb", rules)).toBe(true); // a real specs/ test directory outside the plan
    expect(paths("tester", [planSpec, "test/a.test.ts"])).toEqual([planSpec]);
  });

  // scenario: role-execution/publisher-cannot-write
  it("lets the publisher write nothing: every change it makes is a violation", () => {
    expect(reg.privilegeFor("publisher")).toBe("read-only");
    expect(reg.get("publisher")).toMatchObject({ agent: true, writes: "nothing" });
    expect(paths("publisher", ["a", "test/a.test.ts", "src/b.ts"])).toEqual(["a", "test/a.test.ts", "src/b.ts"]);
  });

  it("lets the approver write nothing", () => {
    expect(paths("approver", ["a"])).toEqual(["a"]);
  });
});

describe("snapshots in a real git repository", () => {
  async function repo(): Promise<string> {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "git-")));
    for (const args of [["init", "-q"], ["config", "user.email", "t@t"], ["config", "user.name", "t"]]) await runCommand("git", args, { cwd: dir });
    writeFileSync(join(dir, "keep.ts"), "1\n");
    await runCommand("git", ["add", "."], { cwd: dir });
    await runCommand("git", ["commit", "-qm", "init"], { cwd: dir });
    return dir;
  }
  const put = (dir: string, rel: string, text: string) => { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), text); };

  it("attributes only this step's changes, even in an already-dirty tree", async () => {
    const dir = await repo();
    put(dir, "test/earlier.test.ts", "from an earlier step\n");
    const before = await snapshot(dir);
    put(dir, "keep.ts", "2\n"); // modified tracked file
    put(dir, "src/new.ts", "new\n"); // new file
    put(dir, "test/earlier.test.ts", "edited again\n"); // already-dirty file, edited again
    const changed = changedBetween(before, await snapshot(dir));
    expect(changed).toEqual(["keep.ts", "src/new.ts", "test/earlier.test.ts"]);
    expect(findViolations(reg.get("tester"), changed, rules).map((v) => v.path)).toEqual(["keep.ts", "src/new.ts"]);
  });

  it("reports nothing when a step changes nothing", async () => {
    const dir = await repo();
    const s = await snapshot(dir);
    expect(changedBetween(s, await snapshot(dir))).toEqual([]);
  });
});

describe("role registry", () => {
  // scenario: role-execution/role-set
  it("defines the six roles with phase privileges for the tester and the reviewer", () => {
    expect(reg.list().map((r) => r.name)).toEqual(["planner", "coder", "tester", "reviewer", "publisher", "approver"]);
    expect(reg.privilegeFor("tester", "verify")).toBe("workspace-write");
    expect(reg.privilegeFor("reviewer", "review")).toBe("read-only");
    expect(reg.get("approver").agent).toBe(false);
  });

  it("registering a new role leaves the existing roles unchanged", () => {
    const fresh = defaultRegistry();
    const before = JSON.stringify(fresh.list());
    fresh.register({ name: "docs", agent: true, privileges: { default: "workspace-write" }, writes: "anything-but-plan" });
    expect(JSON.stringify(fresh.list().slice(0, 6))).toBe(before);
    expect(fresh.list().map((r) => r.name)).toContain("docs");
    expect(() => fresh.register({ name: "docs", agent: true, privileges: { default: "read-only" }, writes: "nothing" })).toThrow();
  });
});
