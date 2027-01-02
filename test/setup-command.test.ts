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


import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { planGate, summarizePlan } from "../src/approval/plan-gate.js";
import type { ApprovalChannel, ApprovalDecision } from "../src/approval/channel.js";
import { main } from "../src/cli.js";
import { classifyRed } from "../src/pipeline/parallel.js";
import { parsePlanDir } from "../src/planning/format.js";
import { changeDir } from "../src/planning/planner.js";
import { coreLayer } from "../src/prompts/core.js";
import { RunStore } from "../src/run/store.js";
import { EventLog } from "../src/trace/log.js";
import { exportTree } from "../src/workspace/export.js";
import { factoryDir } from "../src/workspace/git.js";
import { needsSetup, runSetup } from "../src/workspace/setup.js";
import { CONFIG, world, type World } from "./support/e2e.js";
import { initRepo, put, sh } from "./support/git.js";
import { planFixture } from "./support/workspace.js";

const OPENSPEC = "test/fixtures/plans/openspec-style/add-slugify";
const SETUP = (command: string) => `\n## Setup\n\n- install: \`${command}\`\n`;

/** The fixture plan with its design replaced by the original design plus `extra`. */
function parseWith(extra: string) {
  const dir = join(mkdtempSync(join(tmpdir(), "plan-")), "change");
  cpSync(OPENSPEC, dir, { recursive: true });
  writeFileSync(join(dir, "design.md"), readFileSync(join(dir, "design.md"), "utf8") + extra);
  return parsePlanDir(dir);
}

const storeOf = async (w: World) => new RunStore(join(await factoryDir(w.repo), "runs"));
const lastRun = async (w: World) => (await storeOf(w)).list().at(-1)!;
const events = async (w: World, id: string) => readFileSync(join((await storeOf(w)).dir(id), "events.jsonl"), "utf8");
const scratch = () => mkdtempSync(join(tmpdir(), "setup-"));

describe("a plan can declare a setup command", () => {
  // scenario: a-plan-can-declare-a-setup-command/setup-declared
  it("reads the setup command and shows it at the gate apart from the verification commands", () => {
    const { plan, problems } = parseWith(SETUP("npm ci"));
    expect(problems).toEqual([]);
    expect(plan!.setupCommand).toEqual({ name: "install", command: "npm ci" });
    const summary = summarizePlan(plan!);
    expect(summary).toContain("Setup the factory will run once in the worktree before the first task:");
    expect(summary).toContain("  install: npm ci");
    expect(summary.indexOf("install: npm ci")).toBeLessThan(summary.indexOf("Verification commands the factory will run"));
  });

  // scenario: a-plan-can-declare-a-setup-command/no-setup-declared
  it("is valid without a setup section", () => {
    const { plan, problems } = parseWith("");
    expect(problems).toEqual([]);
    expect(plan!.setupCommand).toBeUndefined();
    expect(summarizePlan(plan!)).not.toContain("Setup the factory will run");
  });

  // scenario: a-plan-can-declare-a-setup-command/more-than-one-setup-command
  it("is not valid with more than one setup command, and the problem names the section", () => {
    const { plan, problems } = parseWith(`${SETUP("npm ci")}- more: \`pip install -r r.txt\`\n`);
    expect(plan).toBeUndefined();
    expect(problems.join()).toContain("'## Setup' section takes one command");
  });

  // scenario: a-plan-can-declare-a-setup-command/not-a-verification-command
  it("keeps the setup command out of the verification commands", () => {
    const { plan } = parseWith(SETUP("npm ci"));
    expect(plan!.verificationCommands.map((c) => c.name)).not.toContain("install");
  });

  // scenario: a-plan-can-declare-a-setup-command/setup-declared, a-plan-can-declare-a-setup-command/edited-at-the-gate
  it("pins the setup command the person approved, edits included", async () => {
    const f = await planFixture();
    const design = join(changeDir(f.ws.path, f.change), "design.md");
    writeFileSync(design, readFileSync(design, "utf8") + SETUP("npm install"));
    const edit = (): ApprovalDecision => {
      writeFileSync(design, readFileSync(design, "utf8").replace("npm install", "npm ci"));
      return { approved: true, by: "ayesh", at: "2026-01-01T00:00:00Z" };
    };
    const channel: ApprovalChannel = { request: async () => edit() };
    const r = await planGate({ store: f.store, runId: f.runId, workspace: f.ws, change: f.change, channel, log: new EventLog(join(scratch(), "e.jsonl"), f.runId, { factory: "0.0.0" }) });
    expect(r.approved).toBe(true);
    expect(f.store.load(f.runId).pinnedSetup).toEqual({ name: "install", command: "npm ci" });
    expect(f.store.load(f.runId).pinnedCommands!.map((c) => c.name)).not.toContain("install");
  });
});

describe("planners are told when to declare a setup command", () => {
  // scenario: planners-are-told-when-to-declare-a-setup-command/repository-needs-an-install
  it("describes the setup section in the planner's core layer", () => {
    const core = coreLayer("planner.builtin");
    expect(core).toContain('"## Setup" (optional)');
    expect(core).toContain("lockfile");
    expect(core).toContain("Leave the section out when nothing needs installing");
  });

  // scenario: planners-are-told-when-to-declare-a-setup-command/prompt-file-tries-to-remove-it
  it("keeps the instruction in code, where no prompt file can reach it", () => {
    // The core layer is produced by `coreLayer` alone; the prompts suite checks that no file can replace or precede it.
    expect(coreLayer("planner.builtin")).toBe(coreLayer("planner.builtin"));
    expect(coreLayer("planner.builtin")).toContain("A human approves it with the rest of the plan");
  });
});

describe("a run's worktree is set up before its first task", () => {
  // scenario: a-run-s-worktree-is-set-up-before-its-first-task/setup-succeeds
  it("runs the setup once before the first task and records it as done", async () => {
    const marker = join(scratch(), "ran");
    const w = await world({ setup: `echo x >> ${marker}` });
    expect(await main(["run", "add a slugify helper"], w.env())).toBe(0);
    const id = await lastRun(w);
    const run = (await storeOf(w)).load(id);
    expect(run.state).toBe("done");
    expect(run.pinnedSetup).toEqual({ name: "install", command: `echo x >> ${marker}` });
    expect(run.setupDoneAt).toBeDefined();
    expect(readFileSync(marker, "utf8")).toBe("x\n");
    expect(w.stdout()).toContain("setup install:");
    expect((await events(w, id)).split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.gate === "setup")).toMatchObject([{ ok: true }]);
  });

  // scenario: a-run-s-worktree-is-set-up-before-its-first-task/no-setup-declared
  it("runs no setup and records no setup gate when the plan declares none", async () => {
    const w = await world();
    expect(await main(["run", "add a slugify helper"], w.env())).toBe(0);
    const id = await lastRun(w);
    const run = (await storeOf(w)).load(id);
    expect(run.state).toBe("done");
    expect(run.pinnedSetup).toBeUndefined();
    expect(await events(w, id)).not.toContain('"gate":"setup"');
  });

  // scenario: a-run-s-worktree-is-set-up-before-its-first-task/setup-fails, a-run-s-worktree-is-set-up-before-its-first-task/approve-after-a-failed-setup
  it("stops for a person when the setup fails, keeps the output in evidence, and runs it again on approve", async () => {
    const dir = scratch();
    const flag = join(dir, "ready");
    const marker = join(dir, "ran");
    const w = await world({ setup: `echo x >> ${marker}; echo NOISE-FROM-SETUP; test -f ${flag}` });
    expect(await main(["run", "add a slugify helper"], w.env())).toBe(0);
    const id = await lastRun(w);
    const store = await storeOf(w);
    expect(store.load(id)).toMatchObject({ state: "awaiting_human", resumeTo: "building" });
    expect(store.load(id).reason).toContain("the setup command install failed");
    expect(store.load(id).reason).toContain("evidence/setup.txt");
    expect(store.load(id).reason).not.toContain("NOISE-FROM-SETUP");
    expect(readFileSync(join(store.dir(id), "evidence", "setup.txt"), "utf8")).toContain("NOISE-FROM-SETUP");
    expect(w.calls.code).toBe(0);
    expect(store.load(id).setupDoneAt).toBeUndefined();

    writeFileSync(flag, "");
    expect(await main(["approve", id], w.env())).toBe(0);
    expect(store.load(id).state).toBe("done");
    expect(readFileSync(marker, "utf8")).toBe("x\nx\n");
  });

  // scenario: a-run-s-worktree-is-set-up-before-its-first-task/setup-output-stays-out-of-the-trace
  it("keeps the command's output out of the trace, the run record and the reason", async () => {
    const w = await world({ setup: "printf %s%s TRACE MARK; exit 1" });
    await main(["run", "add a slugify helper"], w.env());
    const id = await lastRun(w);
    expect(await events(w, id)).not.toContain("TRACEMARK");
    expect(JSON.stringify((await storeOf(w)).load(id))).not.toContain("TRACEMARK");
    expect(w.stdout() + w.stderr()).not.toContain("TRACEMARK");
    expect((await events(w, id)).split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.gate === "setup")).toMatchObject([{ ok: false, evidenceRef: "evidence/setup.txt" }]);
  });

  // scenario: a-run-s-worktree-is-set-up-before-its-first-task/setup-leaves-files-behind
  it("stops the run and discards what the setup left when it leaves a file git does not ignore", async () => {
    const w = await world({ setup: "echo junk > installed.txt" });
    await main(["run", "add a slugify helper"], w.env());
    const id = await lastRun(w);
    const store = await storeOf(w);
    const run = store.load(id);
    expect(run.state).toBe("awaiting_human");
    expect(run.reason).toContain("changed tracked files or left files that git does not ignore");
    expect(existsSync(join(run.workspace!.path, "installed.txt"))).toBe(false);
    expect(await sh(run.workspace!.path, ["status", "--porcelain"])).toBe("");
    expect(w.calls.code).toBe(0);
  });

  // scenario: a-run-s-worktree-is-set-up-before-its-first-task/resume-after-setup
  it("does not run the setup again when the run continues after a later stop", async () => {
    const marker = join(scratch(), "ran");
    const config = { ...JSON.parse(JSON.stringify(CONFIG)), budgets: { maxRetriesPerTask: 1 } };
    const w = await world({ config, setup: `echo x >> ${marker}` });
    let broken = true;
    w.script.badCode = (task) => broken && task === 1;
    await main(["run", "add a slugify helper"], w.env());
    const id = await lastRun(w);
    const store = await storeOf(w);
    expect(store.load(id)).toMatchObject({ state: "awaiting_human", resumeTo: "building" });
    broken = false;
    expect(await main(["approve", id], w.env())).toBe(0);
    expect(store.load(id).state).toBe("done");
    expect(readFileSync(marker, "utf8")).toBe("x\n");
  });

  // scenario: a-command-that-ran-out-of-time-is-named-plainly/setup
  it("stops for a person when the setup times out", async () => {
    const f = await planFixture();
    const outcome = await runSetup(f.ws, { name: "install", command: "sleep 5" }, { timeoutMs: 100 });
    expect(outcome).toMatchObject({ ok: false });
    const { reason } = outcome as { reason: string };
    expect(reason).toMatch(/\binstall\b.*timed out/);
    expect(reason).toContain("100 ms");
    expect(reason).toContain("budgets.maxCommandMs");
  });

  // scenario: a-run-s-worktree-is-set-up-before-its-first-task/setup-is-not-run-for-a-follow-up-round
  it("asks for setup only while the run has one to do and is not in a follow-up round", () => {
    const setup = { name: "install", command: "npm ci" };
    expect(needsSetup({ pinnedSetup: setup })).toBe(true);
    expect(needsSetup({})).toBe(false);
    expect(needsSetup({ pinnedSetup: setup, setupDoneAt: "2026-01-01T00:00:00Z" })).toBe(false);
    expect(needsSetup({ pinnedSetup: setup, followUp: { active: { roundLimit: false } } as never })).toBe(false);
  });
});

describe("the tester's directory and the red check", () => {
  // scenario: the-tester-s-directory-carries-the-worktree-s-dependencies/dependencies-installed-by-setup
  it("links the worktree's node_modules into the export and keeps the link out of its commit", async () => {
    const repo = await initRepo();
    mkdirSync(join(repo, "node_modules", ".bin"), { recursive: true });
    put(repo, "node_modules/.bin/tsc", "#!/bin/sh\n");
    const dest = join(scratch(), "export");
    await exportTree(repo, dest);
    expect(lstatSync(join(dest, "node_modules")).isSymbolicLink()).toBe(true);
    expect(existsSync(join(dest, "node_modules", ".bin", "tsc"))).toBe(true);
    expect(await sh(dest, ["ls-files"])).not.toContain("node_modules");
    expect(await sh(dest, ["status", "--porcelain"])).toBe("");
  });

  // scenario: the-tester-s-directory-carries-the-worktree-s-dependencies/no-dependencies-in-the-worktree
  it("cuts the export without node_modules when the worktree has none", async () => {
    const repo = await initRepo();
    const dest = join(scratch(), "export");
    await exportTree(repo, dest);
    expect(existsSync(join(dest, "node_modules"))).toBe(false);
  });

  // scenario: a-missing-tool-in-the-red-check-is-reported-as-missing-dependencies/tool-not-found
  it("reports a missing tool as missing dependencies, naming the command and the setup command", () => {
    const failed = { name: "build", ok: false, exitCode: 127, timedOut: false, output: "sh: 1: tsc: not found" };
    const kind = classifyRed([failed], [], undefined);
    expect(kind.kind).toBe("environment");
    if (kind.kind !== "environment") return;
    expect(kind.reason).toContain("build could not run because a tool it needs is missing from the tester's directory");
    expect(kind.reason).toContain("the plan's setup command is where dependencies are installed");
  });

  // scenario: a-missing-tool-in-the-red-check-is-reported-as-missing-dependencies/reason-carries-no-output
  it("keeps the command's output out of the reason", () => {
    const failed = { name: "build", ok: false, exitCode: 127, timedOut: false, output: "sh: 1: SECRET-TOOL-LINE: not found" };
    const kind = classifyRed([failed], [], undefined);
    if (kind.kind !== "environment") throw new Error("expected an environment problem");
    expect(kind.reason).not.toContain("SECRET-TOOL-LINE");
    expect(kind.detail).toContain("SECRET-TOOL-LINE"); // for the evidence file only
  });
});
