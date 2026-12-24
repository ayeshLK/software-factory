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


import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { main } from "../src/cli.js";
import { parseConfig } from "../src/config/load.js";
import { parallelBuildReport, type AdapterSet } from "../src/harness/preflight.js";
import type { HarnessAdapter } from "../src/harness/types.js";
import { world, type World } from "./support/e2e.js";

interface Fake {
  claude?: boolean;
  codex?: boolean;
  /** An error message for a binding whose small call should fail. */
  fail?: (binding: { harness: string; model: string }) => string | undefined;
  /** Whether the adapters report that they can restrict reads. */
  boundary?: boolean;
}

/** Fake harnesses: installed or not, with a small call that records the binding it was made for. */
function fakes(o: Fake = {}) {
  const calls: { harness: string; model: string }[] = [];
  const make = (name: "claude" | "codex", installed: boolean): HarnessAdapter => ({
    name,
    version: async () => {
      if (!installed) throw new Error(`${name}: command not found`);
      return "stub-1";
    },
    ...(o.boundary === undefined ? {} : { canDenyRead: async () => o.boundary! }),
    run: async (req) => {
      calls.push({ harness: name, model: req.model });
      const error = o.fail?.({ harness: name, model: req.model });
      return { ok: !error, output: "PONG", error, exitCode: error ? 1 : 0, timedOut: false, sessionRef: null, costUsd: 0, durationMs: 1, harnessVersion: "stub" };
    },
  });
  const set: AdapterSet = { claude: make("claude", o.claude ?? true), codex: make("codex", o.codex ?? true) };
  return { set, calls };
}

interface Result { code: number; stdout: string; stderr: string; calls: { harness: string; model: string }[]; asked: string }

/** Run `init` with fake harnesses, with answers typed on the terminal when `answers` is given. */
async function init(w: World, args: string[], o: Fake & { answers?: string[]; terminal?: boolean; cwd?: string } = {}): Promise<Result> {
  const f = fakes(o);
  const stdin = new PassThrough();
  stdin.end((o.answers ?? []).map((a) => `${a}\n`).join(""));
  w.clearOutput();
  const code = await main(["init", ...args], w.env({ adapters: f.set, terminal: o.terminal ?? o.answers !== undefined, stdin, ...(o.cwd ? { cwd: o.cwd } : {}) }));
  return { code, stdout: w.stdout(), stderr: w.stderr(), calls: f.calls, asked: w.stdout() };
}

const projectFile = (w: World) => join(w.repo, ".software-factory/config.json");
const userFile = (w: World) => join(w.home, "config.json");
const read = (file: string) => JSON.parse(readFileSync(file, "utf8")) as { roles?: Record<string, { harness: string; model: string }>; budgets?: unknown };

describe("the starter fits the installed harnesses", () => {
  // scenario: the-starter-fits-the-installed-harnesses/both-installed
  it("spreads the roles over both providers when both CLIs are installed", async () => {
    const w = await world({ withConfig: false });
    const r = await init(w, ["--user", "--no-probe"]);
    expect(r.code).toBe(0);
    const roles = read(userFile(w)).roles!;
    expect(Object.fromEntries(Object.entries(roles).map(([k, v]) => [k, v.harness]))).toEqual({ planner: "claude", coder: "claude", tester: "claude", reviewer: "codex" });
    expect(() => parseConfig(read(userFile(w)))).not.toThrow();
  });

  // scenario: the-starter-fits-the-installed-harnesses/claude-code-only
  it("uses only Claude Code, with a reviewer that is not the coder's model, when only it is installed", async () => {
    const w = await world({ withConfig: false });
    const r = await init(w, ["--user", "--no-probe"], { codex: false });
    expect(r.code).toBe(0);
    const roles = read(userFile(w)).roles!;
    expect(new Set(Object.values(roles).map((b) => b.harness))).toEqual(new Set(["claude"]));
    expect(roles.reviewer!.model).not.toBe(roles.coder!.model);
    expect(roles.tester).toBeDefined();
    expect(() => parseConfig(read(userFile(w)))).not.toThrow();
    // scenario: the-starter-fits-the-installed-harnesses/single-provider-note
    expect(r.stdout).toContain("Using both CLIs gives the reviewer a different provider from the coder");
  });

  // scenario: the-starter-fits-the-installed-harnesses/codex-only
  it("uses only Codex, with a reviewer that is not the coder's model, when only it is installed", async () => {
    const w = await world({ withConfig: false });
    const r = await init(w, ["--user", "--no-probe"], { claude: false });
    expect(r.code).toBe(0);
    const roles = read(userFile(w)).roles!;
    expect(new Set(Object.values(roles).map((b) => b.harness))).toEqual(new Set(["codex"]));
    expect(roles.reviewer!.model).not.toBe(roles.coder!.model);
    expect(() => parseConfig(read(userFile(w)))).not.toThrow();
  });

  // scenario: the-starter-fits-the-installed-harnesses/harness-named
  it("uses the named harness and not what is installed", async () => {
    const w = await world({ withConfig: false });
    const r = await init(w, ["--user", "--no-probe", "--harness", "codex"]);
    expect(r.code).toBe(0);
    expect(new Set(Object.values(read(userFile(w)).roles!).map((b) => b.harness))).toEqual(new Set(["codex"]));
  });

  it("rejects a harness that is not claude, codex or both", async () => {
    const w = await world({ withConfig: false });
    const r = await init(w, ["--user", "--harness", "gemini"]);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("--harness must be claude, codex or both");
    expect(existsSync(userFile(w))).toBe(false);
  });

  // scenario: starter-files-for-both-levels/output-names-the-starter
  it("says which starter it wrote and whether the bindings were checked", async () => {
    const w = await world({ withConfig: false });
    const r = await init(w, ["--user"]);
    expect(r.stdout).toContain("starter for Claude Code and Codex");
    expect(r.stdout).toContain("were checked with a small call each");
  });
});

describe("no harness found", () => {
  // scenario: no-harness-found/neither-installed-one-chosen
  it("writes the chosen starter with a warning, and makes no call, when the person answers", async () => {
    const w = await world({ withConfig: false });
    const r = await init(w, ["--user"], { claude: false, codex: false, answers: ["claude"] });
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("Which harness do you use?");
    expect(r.stdout).toMatch(/warning: .*claude not found/);
    expect(r.stdout).toContain("run --probe");
    expect(r.calls).toEqual([]);
    expect(new Set(Object.values(read(userFile(w)).roles!).map((b) => b.harness))).toEqual(new Set(["claude"]));
  });

  // scenario: no-harness-found/neither-installed-no-answer
  it("stops and writes nothing when the question gets no answer", async () => {
    const w = await world({ withConfig: false });
    for (const answers of [[], [""], ["gemini"]]) {
      const r = await init(w, ["--user"], { claude: false, codex: false, answers });
      expect(r.code).toBe(2);
      expect(r.stderr).toContain("--harness");
      expect(existsSync(userFile(w))).toBe(false);
    }
  });

  // scenario: no-harness-found/neither-installed-no-terminal
  it("stops at once without a terminal, naming --harness", async () => {
    const w = await world({ withConfig: false });
    const r = await init(w, ["--user"], { claude: false, codex: false, terminal: false });
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("--harness claude|codex|both");
    expect(existsSync(userFile(w))).toBe(false);
  });
});

describe("the project starter takes the user file into account", () => {
  const roles = { planner: { harness: "claude", model: "p" }, coder: { harness: "codex", model: "c" }, reviewer: { harness: "claude", model: "r" } };

  // scenario: the-project-starter-takes-the-user-file-into-account/user-file-binds-every-required-role
  it("writes no bindings, asks nothing and detects nothing when the user file binds every required role", async () => {
    const w = await world({ withConfig: false });
    writeFileSync(userFile(w), JSON.stringify({ roles }));
    const r = await init(w, ["--no-probe"], { claude: false, codex: false, terminal: false });
    expect(r.code).toBe(0);
    expect(r.stdout).not.toContain("warning");
    expect(read(projectFile(w))).toEqual({});
    expect(r.stdout).toContain("repository settings only");
  });

  // scenario: the-project-starter-takes-the-user-file-into-account/probe-covers-what-will-run
  it("checks the user file's bindings when the project file has none", async () => {
    const w = await world({ withConfig: false });
    writeFileSync(userFile(w), JSON.stringify({ roles }));
    const r = await init(w, []);
    expect(r.code).toBe(0);
    expect(r.calls.map((c) => c.model).sort()).toEqual(["c", "p", "r"]);
  });

  // scenario: the-project-starter-takes-the-user-file-into-account/user-file-binds-some-roles
  it("writes only the roles the user file does not bind", async () => {
    const w = await world({ withConfig: false });
    writeFileSync(userFile(w), JSON.stringify({ roles: { planner: roles.planner } }));
    const r = await init(w, ["--no-probe"]);
    expect(r.code).toBe(0);
    expect(Object.keys(read(projectFile(w)).roles!).sort()).toEqual(["coder", "reviewer", "tester"]);
    expect(() => parseConfig({ roles: { ...read(userFile(w)).roles, ...read(projectFile(w)).roles } })).not.toThrow();
  });

  // scenario: the-project-starter-takes-the-user-file-into-account/user-file-binds-none
  it("writes the starter bindings and says the file sets models for everyone when there is no user file", async () => {
    const w = await world({ withConfig: false });
    const r = await init(w, ["--no-probe"]);
    expect(r.code).toBe(0);
    expect(Object.keys(read(projectFile(w)).roles!).sort()).toEqual(["coder", "planner", "reviewer", "tester"]);
    expect(r.stdout).toContain("sets the role models for everyone who uses the repository");
  });

  it("stops and names the user file when it cannot be read", async () => {
    const w = await world({ withConfig: false });
    writeFileSync(userFile(w), "{ not json");
    const r = await init(w, ["--no-probe"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain(userFile(w));
    expect(existsSync(projectFile(w))).toBe(false);
  });

  it("leaves a repository-only file that loads and keeps the default protected paths", async () => {
    const w = await world({ withConfig: false });
    writeFileSync(userFile(w), JSON.stringify({ roles }));
    await init(w, ["--no-probe"]);
    const merged = parseConfig({ roles, ...read(projectFile(w)) });
    expect(merged.risk.sensitivePaths.length).toBeGreaterThan(0);
  });
});

describe("the starter's bindings are checked before it is written", () => {
  // scenario: starter-bindings-are-checked-before-they-are-written/every-binding-works
  it("makes one call per distinct binding and writes the file", async () => {
    const w = await world({ withConfig: false });
    const r = await init(w, ["--user"]);
    expect(r.code).toBe(0);
    expect(r.calls).toHaveLength(4);
    expect(new Set(r.calls.map((c) => `${c.harness}:${c.model}`)).size).toBe(4);
    expect(existsSync(userFile(w))).toBe(true);
  });

  const failHaiku = (b: { model: string }) => (b.model === "claude-haiku-5-5" ? "needs usage credits" : undefined);

  // scenario: starter-bindings-are-checked-before-they-are-written/a-binding-fails-with-a-terminal
  it("lists a failing binding and writes only when the person says yes", async () => {
    const no = await world({ withConfig: false });
    const declined = await init(no, ["--user"], { fail: failHaiku, answers: ["n"] });
    expect(declined.code).toBe(2);
    expect(declined.stdout).toMatch(/tester \(claude claude-haiku-5-5\): probe failed: needs usage credits/);
    expect(existsSync(userFile(no))).toBe(false);

    const yes = await world({ withConfig: false });
    const accepted = await init(yes, ["--user"], { fail: failHaiku, answers: ["y"] });
    expect(accepted.code).toBe(0);
    expect(existsSync(userFile(yes))).toBe(true);
    expect(accepted.stdout).toContain("were not checked");
  });

  // scenario: starter-bindings-are-checked-before-they-are-written/a-binding-fails-without-a-terminal
  it("stops with the list and writes nothing without a terminal", async () => {
    const w = await world({ withConfig: false });
    const r = await init(w, ["--user"], { fail: failHaiku, terminal: false });
    expect(r.code).toBe(2);
    expect(r.stderr).toMatch(/tester \(claude claude-haiku-5-5\): probe failed: needs usage credits/);
    expect(r.stderr).toContain("--no-probe");
    expect(existsSync(userFile(w))).toBe(false);
  });

  // scenario: starter-bindings-are-checked-before-they-are-written/check-skipped
  it("makes no call with --no-probe and says the bindings were not checked", async () => {
    const w = await world({ withConfig: false });
    const r = await init(w, ["--user", "--no-probe"], { fail: () => "would fail" });
    expect(r.code).toBe(0);
    expect(r.calls).toEqual([]);
    expect(r.stdout).toContain("The role bindings were not checked");
  });

  it("checks an explicitly named harness that is not installed and lists it", async () => {
    const w = await world({ withConfig: false });
    const r = await init(w, ["--user", "--harness", "claude"], { claude: false, terminal: false });
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("claude is not installed");
  });
});

describe("where init runs", () => {
  // scenario: the-user-starter-needs-no-repository/user-starter-outside-a-repository
  it("writes the user file outside a git repository", async () => {
    const w = await world({ withConfig: false });
    const elsewhere = mkdtempSync(join(tmpdir(), "not-a-repo-"));
    const r = await init(w, ["--user", "--no-probe"], { cwd: elsewhere });
    expect(r.code).toBe(0);
    expect(existsSync(userFile(w))).toBe(true);
  });

  // scenario: the-user-starter-needs-no-repository/project-starter-outside-a-repository
  it("still needs a repository for the project file", async () => {
    const w = await world({ withConfig: false });
    const elsewhere = mkdtempSync(join(tmpdir(), "not-a-repo-"));
    const r = await init(w, ["--no-probe"], { cwd: elsewhere });
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("not inside a git repository");
  });

  // scenario: starter-files-for-both-levels/two-inits-at-once
  it("lets one of two simultaneous inits write and leaves the file unchanged for the other", async () => {
    const w = await world({ withConfig: false });
    const codes = (await Promise.all([init(w, ["--user", "--no-probe"]), init(w, ["--user", "--no-probe"])])).map((r) => r.code).sort();
    expect(codes).toEqual([0, 2]);
    expect(() => parseConfig(read(userFile(w)))).not.toThrow();
  });
});

describe("the parallel-build line of the probe", () => {
  const config = parseConfig({ roles: { planner: { harness: "claude", model: "p" }, coder: { harness: "claude", model: "c" }, reviewer: { harness: "codex", model: "r" } } });

  // scenario: the-probe-reports-whether-parallel-build-is-available/both-harnesses-can-restrict-reads
  it("says parallel build is available when both roles' harnesses can restrict reads", async () => {
    expect(await parallelBuildReport(config, fakes({ boundary: true }).set)).toBe("parallel build: available");
  });

  // scenario: the-probe-reports-whether-parallel-build-is-available/a-harness-cannot-restrict-reads
  it("names the role, the harness and what is missing when one cannot", async () => {
    const line = await parallelBuildReport(config, fakes({ boundary: false }).set);
    expect(line).toContain("not available");
    expect(line).toContain("in sequence");
    expect(line).toMatch(/the tester's harness codex/); // the tester falls back to the reviewer's binding
    expect(line).toMatch(/the coder's harness claude/);
  });

  it("treats an adapter that does not report as one that cannot", async () => {
    expect(await parallelBuildReport(config, fakes().set)).toContain("does not report that it can restrict reads");
  });
});
