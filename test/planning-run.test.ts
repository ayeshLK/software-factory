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

import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { HarnessAdapter, StepRequest, StepResult } from "../src/harness/types.js";
import { BuiltinPlanner } from "../src/planning/builtin.js";
import { OpenSpecPlanner, capabilitiesMissingPurpose } from "../src/planning/openspec.js";
import { changeDir, listChanges } from "../src/planning/planner.js";
import { runPlanning } from "../src/planning/run.js";
import { openspecAvailable, selectPlanner } from "../src/planning/select.js";
import { runCommand } from "../src/platform/index.js";
import { EventLog } from "../src/trace/log.js";
import { assertConformsToPlanContract } from "./support/conformance.js";
import { initRepo, put, sh } from "./support/git.js";

const BUILTIN = "test/fixtures/plans/builtin-style/add-greeter";
const OPENSPEC = "test/fixtures/plans/openspec-style/add-slugify";

const HAS_OPENSPEC = await openspecAvailable();

type Script = (req: StepRequest, call: number) => string | void | Promise<string | void>;

/** A harness whose agent is a function that edits the workspace, like a scripted planner. */
function scripted(script: Script, opts: { interactive?: boolean; fail?: boolean } = {}) {
  const requests: StepRequest[] = [];
  const modes: string[] = [];
  const result = (output: string, req: StepRequest): StepResult => ({
    ok: !opts.fail, output, exitCode: opts.fail ? 1 : 0, timedOut: false, error: opts.fail ? "boom" : undefined,
    sessionRef: { harness: "claude", sessionId: `s${requests.length}` }, costUsd: 0.01, durationMs: 1, harnessVersion: "stub", ...(req ? {} : {}),
  });
  const adapter: HarnessAdapter = {
    name: "claude",
    version: async () => "stub",
    run: async (req) => { requests.push(req); modes.push("run"); return result((await script(req, requests.length)) ?? "", req); },
    ...(opts.interactive === false ? {} : {
      runInteractive: async (req: StepRequest) => { requests.push(req); modes.push("interactive"); return result((await script(req, requests.length)) ?? "", req); },
    }),
  };
  return { adapter, requests, modes };
}

function install(ws: string, fixture: string, name: string): void {
  mkdirSync(join(ws, "openspec", "changes"), { recursive: true });
  cpSync(fixture, join(ws, "openspec", "changes", name), { recursive: true });
}

const base = async () => {
  const ws = await initRepo();
  const dir = mkdtempSync(join(tmpdir(), "plog-"));
  return { ws, log: new EventLog(join(dir, "events.jsonl"), "r1", { factory: "0.0.0" }) };
};

describe("planning loop", () => {
  it("plans headless on the first attempt, reading the change name from the reply", async () => {
    const { ws, log } = await base();
    const { adapter, modes, requests } = scripted(() => { install(ws, BUILTIN, "add-greeter"); return '{"change": "add-greeter"}'; });
    const r = await runPlanning({ idea: "a greeter", workspace: ws, planner: new BuiltinPlanner(), adapter, model: "opus", mode: "headless", log });
    expect(r).toMatchObject({ ok: true, change: "add-greeter", attempts: 1 });
    if (r.ok) expect(r.plan.tasks).toHaveLength(2);
    expect(modes).toEqual(["run"]);
    expect(requests[0]).toMatchObject({ role: "planner", privilege: "plan-write", model: "opus" });
    expect(requests[0]!.system).toContain("NON-INTERACTIVE");
    expect(requests[0]!.system).not.toContain("clarifying questions");
    expect(log.read().filter((e) => e.type === "gate").map((e) => [e.gate, e.ok])).toEqual([["planner-plan-dir-only", true], ["plan-valid", true], ["plan-purpose", true]]);
  });

  it("returns validator output to the planner and succeeds on the retry", async () => {
    const { ws, log } = await base();
    const { adapter, requests } = scripted((_req, call) => {
      install(ws, BUILTIN, "add-greeter");
      if (call === 1) { const f = join(ws, "openspec/changes/add-greeter/design.md"); writeFileSync(f, readFileSync(f, "utf8").replace(/## Risk[\s\S]*?(?=## Verification)/, "")); }
      return "";
    });
    const r = await runPlanning({ idea: "a greeter", workspace: ws, planner: new BuiltinPlanner(), adapter, model: "m", mode: "headless", log });
    expect(r).toMatchObject({ ok: true, attempts: 2 });
    expect(requests[1]!.prompt).toContain("missing '## Risk'");
    expect(requests[1]!.prompt).toContain("do not create another one");
    expect(log.read().filter((e) => e.gate === "plan-valid").map((e) => e.ok)).toEqual([false, true]);
  });

  it("stops after the attempt limit with the validation output, for escalation to a human", async () => {
    const { ws, log } = await base();
    const { adapter, requests } = scripted(() => { install(ws, BUILTIN, "add-greeter"); rmSync(join(ws, "openspec/changes/add-greeter/tasks.md")); });
    const r = await runPlanning({ idea: "x", workspace: ws, planner: new BuiltinPlanner(), adapter, model: "m", mode: "headless", maxAttempts: 2, log });
    expect(r.ok).toBe(false);
    if (!r.ok) { expect(r.reason).toBe("invalid"); expect(r.attempts).toBe(2); expect(r.problems.join()).toContain("tasks.md"); }
    expect(requests).toHaveLength(2);
  });

  it("asks for a purpose when the proposal does not state one", async () => {
    const { ws } = await base();
    const { adapter } = scripted(() => { install(ws, BUILTIN, "add-greeter"); writeFileSync(join(ws, "openspec/changes/add-greeter/proposal.md"), "# Proposal\n\n## Why\n\nBecause.\n"); });
    const r = await runPlanning({ idea: "x", workspace: ws, planner: new BuiltinPlanner(), adapter, model: "m", mode: "headless", maxAttempts: 1 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problems.join()).toContain("at least 50 characters");
  });

  it("stops immediately when the planner touches anything outside the plan directory", async () => {
    const { ws, log } = await base();
    const { adapter, requests } = scripted(() => { install(ws, BUILTIN, "add-greeter"); put(ws, "src/sneaky.ts", "export {}\n"); });
    const r = await runPlanning({ idea: "x", workspace: ws, planner: new BuiltinPlanner(), adapter, model: "m", mode: "headless", log });
    expect(r).toMatchObject({ ok: false, reason: "privilege" });
    if (!r.ok) expect(r.problems.join()).toContain("src/sneaky.ts");
    expect(requests).toHaveLength(1); // no retry for a privilege violation
    expect(log.read().find((e) => e.gate === "planner-plan-dir-only")?.ok).toBe(false);
  });

  it("asks for a change when none was created, and reports a failed step", async () => {
    const { ws } = await base();
    const none = scripted(() => undefined);
    const r = await runPlanning({ idea: "x", workspace: ws, planner: new BuiltinPlanner(), adapter: none.adapter, model: "m", mode: "headless", maxAttempts: 2 });
    expect(r).toMatchObject({ ok: false, reason: "invalid" });
    expect(none.requests[1]!.prompt).toContain("no new change was created");
    const failing = scripted(() => undefined, { fail: true });
    expect(await runPlanning({ idea: "x", workspace: ws, planner: new BuiltinPlanner(), adapter: failing.adapter, model: "m", mode: "headless" })).toMatchObject({ ok: false, reason: "step-failed", problems: ["boom"] });
  });

  it("runs interactive planning as a conversation with the clarifying-questions instructions", async () => {
    const { ws } = await base();
    const { adapter, modes, requests } = scripted(() => { install(ws, BUILTIN, "add-greeter"); });
    const r = await runPlanning({ idea: "a greeter", workspace: ws, planner: new BuiltinPlanner(), adapter, model: "m", mode: "interactive" });
    expect(r.ok).toBe(true);
    expect(modes).toEqual(["interactive"]);
    expect(requests[0]!.system).toContain("clarifying questions");
    expect(requests[0]!.system).not.toContain("NON-INTERACTIVE");
  });

  it("fails clearly when interactive planning is asked of a harness that cannot do it", async () => {
    const { ws } = await base();
    const { adapter } = scripted(() => undefined, { interactive: false });
    const r = await runPlanning({ idea: "x", workspace: ws, planner: new BuiltinPlanner(), adapter, model: "m", mode: "interactive" });
    expect(r).toMatchObject({ ok: false, reason: "step-failed" });
  });

  it("headless planning records assumptions instead of waiting for input", async () => {
    const { ws } = await base();
    const { adapter, requests } = scripted(() => { install(ws, BUILTIN, "add-greeter"); });
    const r = await runPlanning({ idea: "x", workspace: ws, planner: new BuiltinPlanner(), adapter, model: "m", mode: "headless" });
    expect(requests[0]!.system).toContain('record each under "## Assumptions"');
    if (r.ok) expect(r.plan.assumptions).toEqual(["Node 22."]);
  });
});

/** Replace the installed plan's task list. */
function setTasks(ws: string, name: string, ...lines: string[]): void {
  writeFileSync(join(ws, "openspec/changes", name, "tasks.md"), `# Tasks\n\n${lines.join("\n")}\n`);
}

describe("planner validation of scenario coverage", () => {
  const GIVEN = "greet-by-name/name-given";
  const UNNAMED = "greet-by-name/no-name-given";

  async function validate(...lines: string[]) {
    const { ws } = await base();
    install(ws, BUILTIN, "add-greeter");
    setTasks(ws, "add-greeter", ...lines);
    return new BuiltinPlanner().validate(ws, "add-greeter");
  }

  // scenario: every-scenario-has-an-owner/scenario-without-an-owner
  it("returns the id of a scenario no task covers to the planner, which can then fix it", async () => {
    const { ws, log } = await base();
    const { adapter, requests } = scripted((_req, call) => {
      if (call === 1) {
        install(ws, BUILTIN, "add-greeter");
        setTasks(ws, "add-greeter", `- [ ] 1 Add the handler (covers: ${GIVEN})`);
      } else setTasks(ws, "add-greeter", "- [ ] 1 Add the handler (covers: greet-by-name)");
    });
    const r = await runPlanning({ idea: "a greeter", workspace: ws, planner: new BuiltinPlanner(), adapter, model: "m", mode: "headless", log });
    expect(r).toMatchObject({ ok: true, attempts: 2 });
    expect(requests[1]!.prompt).toContain(UNNAMED);
    expect(log.read().filter((e) => e.gate === "plan-valid").map((e) => e.ok)).toEqual([false, true]);
  });

  // scenario: every-scenario-has-an-owner/unknown-id-in-the-marker
  it("names the task and the id when a covers marker lists an id that is not in the plan", async () => {
    const v = await validate("- [ ] 7.3 Add the handler (covers: greet-by-name, greet-by-name/shouted)");
    const problem = v.structural.find((p) => p.includes("greet-by-name/shouted"));
    expect(problem).toBeDefined();
    expect(problem).toContain("7.3");
  });

  // scenario: every-scenario-has-an-owner/verification-only-task-with-the-marker
  it("names a verification-only task that has a covers marker", async () => {
    const v = await validate("- [ ] 7.3 Add the handler (covers: greet-by-name)", `- [ ] 8.4 Run the checks (covers: ${GIVEN}) (verify-only)`);
    expect(v.structural.join("\n")).toContain("8.4");
    expect(v.structural.join("\n")).not.toContain("7.3");
  });

  // scenario: every-scenario-has-an-owner/fully-covered-plan, every-scenario-has-an-owner/scenario-without-an-owner
  it("accepts full coverage with a shared scenario and an unmarked task, and refuses once an owner is dropped", async () => {
    const full = await validate("- [ ] 1 Handler (covers: greet-by-name)", `- [ ] 2 Name (covers: ${GIVEN})`, "- [ ] 3 Docs");
    expect([...full.structural, ...full.purpose]).toEqual([]);
    const partial = await validate(`- [ ] 2 Name (covers: ${GIVEN})`, "- [ ] 3 Docs");
    expect(partial.structural.join("\n")).toContain(UNNAMED);
  });
});

describe("planner selection", () => {
  it("uses the built-in planner when the OpenSpec CLI is not installed", async () => {
    const repo = await initRepo();
    mkdirSync(join(repo, "openspec"));
    expect((await selectPlanner(repo, { openspecBin: "/nonexistent/openspec" })).name).toBe("builtin");
  });

  it("uses the built-in planner in a project that does not use OpenSpec, even with the CLI installed", async () => {
    const repo = await initRepo();
    expect((await selectPlanner(repo)).name).toBe("builtin");
  });

  it.skipIf(!HAS_OPENSPEC)("uses the OpenSpec planner when the CLI is installed and the project uses OpenSpec", async () => {
    const repo = await initRepo();
    mkdirSync(join(repo, "openspec"));
    expect((await selectPlanner(repo)).name).toBe("openspec");
  });

  it("lets an explicit choice win, and refuses OpenSpec without the CLI", async () => {
    const repo = await initRepo();
    mkdirSync(join(repo, "openspec"));
    expect((await selectPlanner(repo, { override: "builtin" })).name).toBe("builtin");
    await expect(selectPlanner(repo, { override: "openspec", openspecBin: "/nonexistent/openspec" })).rejects.toThrow(/not installed/);
  });
});

describe.skipIf(!HAS_OPENSPEC)("OpenSpec planner (real CLI)", () => {
  async function project(): Promise<string> {
    const ws = await initRepo();
    const init = await runCommand("openspec", ["init", "--tools", "none", "--no-animation", "."], { cwd: ws, timeoutMs: 60_000 });
    expect(init.code).toBe(0);
    await sh(ws, ["add", "-A"]);
    await sh(ws, ["commit", "-qm", "openspec init"]);
    return ws;
  }

  it("accepts a plan the OpenSpec CLI validates and reads it into the contract", async () => {
    const ws = await project();
    const { adapter } = scripted(() => { install(ws, OPENSPEC, "add-slugify"); return '{"change":"add-slugify"}'; });
    const r = await runPlanning({ idea: "slugs", workspace: ws, planner: new OpenSpecPlanner(), adapter, model: "m", mode: "headless" });
    expect(r).toMatchObject({ ok: true, change: "add-slugify" });
    assertConformsToPlanContract(changeDir(ws, "add-slugify"));
  });

  // scenario: every-scenario-has-an-owner/scenario-without-an-owner
  it("rejects a plan with a scenario no task covers", async () => {
    const ws = await project();
    install(ws, OPENSPEC, "add-slugify");
    setTasks(ws, "add-slugify", "- [ ] 1.1 Implement slugify (covers: slugify-text)");
    const v = await new OpenSpecPlanner().validate(ws, "add-slugify");
    expect(v.structural.join("\n")).toContain("truncate-by-words/invalid-limit");
  });

  it("requires a Purpose on a new capability", async () => {
    const ws = await project();
    install(ws, OPENSPEC, "add-slugify");
    const spec = join(ws, "openspec/changes/add-slugify/specs/text-utils/spec.md");
    writeFileSync(spec, readFileSync(spec, "utf8").replace(/## Purpose[\s\S]*?(?=## ADDED)/, "## Purpose\n\nShort.\n\n"));
    expect(capabilitiesMissingPurpose(ws, "add-slugify")).toEqual(["text-utils"]);
    const v = await new OpenSpecPlanner().validate(ws, "add-slugify");
    expect(v.purpose.join()).toContain("text-utils");
  });

  it("finalizes by archiving, which merges the delta spec into the main specs", async () => {
    const ws = await project();
    install(ws, OPENSPEC, "add-slugify");
    const res = await new OpenSpecPlanner().finalize(ws, "add-slugify");
    expect(res.ok).toBe(true);
    expect(listChanges(ws)).toEqual([]);
    expect(existsSync(join(ws, "openspec/specs/text-utils/spec.md"))).toBe(true);
  });
});

describe("built-in planner", () => {
  it("keeps the plan as a record when finalized", async () => {
    const ws = await initRepo();
    install(ws, BUILTIN, "add-greeter");
    expect((await new BuiltinPlanner().finalize(ws, "add-greeter")).ok).toBe(true);
    expect(listChanges(ws)).toEqual(["add-greeter"]);
  });
});
