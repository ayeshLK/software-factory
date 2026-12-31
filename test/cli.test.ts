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

import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { COMMANDS, helpText, main } from "../src/cli.js";
import { parseConfig } from "../src/config/load.js";
import { openspecAvailable } from "../src/planning/select.js";
import { RunStore } from "../src/run/store.js";
import { runFiles } from "../src/trace/paths.js";
import { factoryDir } from "../src/workspace/git.js";
import { countedTest } from "./support/flag.js";
import { put, sh } from "./support/git.js";
import { words, world, type World } from "./support/e2e.js";

const covered = new Set<string>();
const HAS_OPENSPEC = await openspecAvailable();

/** Run a documented example, with `<run>` replaced. Every command's example is run somewhere in this file. */
async function example(w: World, name: string, run?: string, extra: string[] = []): Promise<number> {
  const line = COMMANDS.find((c) => c.name === name)!.example.replace("<run>", run ?? "<run>");
  covered.add(name);
  return main([...words(line), ...extra], w.env());
}
const storeOf = async (w: World) => new RunStore(join(await factoryDir(w.repo), "runs"));
const lastRun = async (w: World) => (await storeOf(w)).list().at(-1)!;

describe("run: request to pull request", () => {
  it("plans, asks for the plan, builds red then green with review, commits per task and opens a pull request", async () => {
    const w = await world();
    expect(await example(w, "run")).toBe(0);
    const id = await lastRun(w);
    const store = await storeOf(w);
    const run = store.load(id);

    expect(run).toMatchObject({ state: "done", idea: "add a slugify helper", plannerKind: "builtin", change: "add-slugify", approval: { approvedBy: "ayesh" } });
    expect(run.tasks.map((t) => [t.id, t.status, t.attempts])).toEqual([["1.1", "done", 1], ["1.2", "done", 1], ["1.3", "done", 1]]);
    expect(w.calls).toMatchObject({ verify: 3, code: 3, review: 3 });
    // Agents write in the worktree, and Claude Code refuses to write under .git/: it must live elsewhere.
    expect(run.workspace!.path).not.toContain(`${join(w.repo, ".git")}`);
    expect(run.workspace!.path.split("/")).not.toContain(".git");
    expect(run.workspace!.path.startsWith(realpathSync(process.env.XDG_DATA_HOME!))).toBe(true);
    expect(w.asked.map((r) => r.kind)).toEqual(["plan"]); // nothing is asked when the pull request opens
    expect(w.stdout()).toContain("pull request opened (low risk");
    expect(w.stdout()).toContain("The factory does not merge it");

    // The pull request, the branch, and the base branch.
    expect(w.prs).toHaveLength(1);
    expect(w.prs[0]).toMatchObject({ head: `factory/${id}`, base: "main" });
    expect(w.prs[0]!.body).toContain("PASS test");
    expect(w.calls.publish).toBe(1);
    expect(w.prs[0]!.title).toBe("feat(slug): add slugify");
    expect(w.prs[0]!.body).toMatch(/^Adds a slugify helper\.\n\n---\n/);
    expect(await sh(w.bare, ["rev-parse", `factory/${id}`])).toBe(await sh(run.workspace!.path, ["rev-parse", "HEAD"]));
    expect(await sh(w.repo, ["rev-parse", "main"])).toBe(run.workspace!.baseCommit); // nothing merged
    expect(await sh(w.repo, ["status", "--porcelain"])).toBe("?? .software-factory/"); // the user's checkout is untouched (only the config the test wrote)
    expect((await sh(run.workspace!.path, ["log", "--format=%s", `${run.workspace!.baseCommit}..HEAD`])).split("\n").reverse()).toEqual([
      "plan: add-slugify",
      expect.stringMatching(/^task 1\.1: /), expect.stringMatching(/^task 1\.2: /), expect.stringMatching(/^task 1.3: /),
    ].map((x) => (typeof x === "string" ? x : x)) as string[]);
    expect(readFileSync(join(run.workspace!.path, "openspec/changes/add-slugify/tasks.md"), "utf8")).not.toContain("- [ ]");

    // The trace.
    const events = readFileSync(runFiles(store, id).events, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
    expect(events.filter((e) => e.type === "step").length).toBe(10); // nine task steps and the publisher's
    expect(events.filter((e) => e.gate === "red").every((e) => e.ok)).toBe(true);
    expect(events.some((e) => e.gate === "final-verification" && e.ok)).toBe(true);
    expect(events.filter((e) => e.type === "session.check")).not.toHaveLength(0);

    // Everything else the CLI documents, on this finished run.
    w.clearOutput();
    expect(await example(w, "status")).toBe(0);
    expect(w.stdout()).toContain(`${id}  done`);
    expect(await main(["status", id], w.env())).toBe(0);
    expect(w.stdout()).toContain("plan approved by ayesh");
    expect(w.stdout()).toContain("pull request: https://example.test/pr/1");
    w.clearOutput();
    expect(await example(w, "report")).toBe(0);
    expect(w.stdout()).toContain("coder             100% (3/3)");
    w.clearOutput();
    expect(await main(["report", id], w.env())).toBe(0);
    expect(w.stdout()).toContain("gate red ok");
    expect(await example(w, "prompts")).toBe(0);
    expect(w.stdout()).toContain("layer 1 of 4: core");
    const bundle = join(w.repo, "bundle");
    expect(await example(w, "export", id)).toBe(0);
    expect(existsSync(join(bundle, "manifest.json"))).toBe(true);
    expect(await example(w, "archive", id)).toBe(0);
    expect(existsSync(join(await factoryDir(w.repo), "archive", id, "manifest.json"))).toBe(true);
    w.clearOutput();
    expect(await example(w, "archive-plan", id)).toBe(0); // the built-in planner keeps its plan, so there is nothing to archive
    expect(w.stdout()).toContain("nothing to archive");
  });

  it("resumes after the person's terminal went away at the plan prompt", async () => {
    const w = await world();
    w.decisions.push(() => {
      throw new Error("terminal closed");
    });
    expect(await main(["run", "add a slugify helper"], w.env())).toBe(1);
    expect(w.stderr()).toContain("terminal closed");
    const id = await lastRun(w);
    expect((await storeOf(w)).load(id).state).toBe("awaiting_plan_approval");
    expect(w.calls.code).toBe(0);
    expect(await example(w, "resume", id)).toBe(0);
    expect((await storeOf(w)).load(id).state).toBe("done");
    expect(w.calls.planner).toHaveLength(1); // the plan was kept, not rewritten
  });

  it("re-plans with the person's reason after a rejected plan", async () => {
    const w = await world();
    w.decisions.push(() => ({ approved: false, by: "ayesh", at: "t", comment: "too broad, split it" }));
    expect(await main(["run", "add a slugify helper"], w.env())).toBe(0);
    const id = await lastRun(w);
    const store = await storeOf(w);
    expect(store.load(id)).toMatchObject({ state: "planning" });
    expect(w.stdout()).toContain(`Run \`resume ${id}\``);
    expect(w.calls.code).toBe(0);
    expect(await main(["resume", id], w.env())).toBe(0);
    expect(w.calls.planner).toHaveLength(2);
    expect(w.calls.planner[1]).toContain("too broad, split it");
    expect(store.load(id).state).toBe("done");
  });

  it("stops for a person when retries run out, and approve renews them", async () => {
    const w = await world({ config: { ...JSON.parse(JSON.stringify(configOf())), budgets: { maxRetriesPerTask: 1 } } });
    let broken = true;
    w.script.badCode = (task) => broken && task === 1;
    expect(await main(["run", "add a slugify helper"], w.env())).toBe(0);
    const id = await lastRun(w);
    const store = await storeOf(w);
    expect(store.load(id)).toMatchObject({ state: "awaiting_human", resumeTo: "building" });
    expect(store.load(id).reason).toContain("retry limit reached for task 1.1");
    expect(w.stdout()).toContain(`approve ${id}`);
    expect(w.prs).toHaveLength(0);

    expect(await main(["resume", id], w.env())).toBe(1); // not a person's decision to make by resuming
    expect(w.stderr()).toContain("use approve or reject");

    broken = false;
    expect(await example(w, "approve", id)).toBe(0);
    expect(store.load(id)).toMatchObject({ state: "done" });
    expect(w.prs).toHaveLength(1);
    // scenario: approving-saves-the-work-it-sets-aside/sequential-task-approved
    const [saved] = store.load(id).snapshots ?? [];
    expect(saved).toMatchObject({ taskId: "1.1" });
    expect(existsSync(saved!.file)).toBe(true);
    expect(w.stdout()).toContain(saved!.file);
    expect(await sh(store.load(id).workspace!.path, ["stash", "list"])).toBe("");
  });

  it("reopens a run that the call budget stopped, and approve takes it on to a pull request", async () => {
    const w = await world({ config: { ...JSON.parse(JSON.stringify(configOf())), budgets: { maxCalls: 4, maxRetriesPerTask: 3 } } });
    expect(await main(["run", "add a slugify helper"], w.env())).toBe(1);
    const store = await storeOf(w);
    const id = await lastRun(w);
    expect(store.load(id)).toMatchObject({ state: "failed", reason: expect.stringContaining("agent call budget exhausted") });
    expect(w.prs).toHaveLength(0);

    w.clearOutput();
    expect(await main(["status", id], w.env())).toBe(0);
    expect(w.stdout()).toContain(`reopen ${id}`); // the status says a budget, not the work, stopped it

    w.clearOutput();
    expect(await example(w, "reopen", id)).toBe(0);
    expect(w.stdout()).toContain(`approve ${id}`);
    expect(store.load(id)).toMatchObject({ state: "awaiting_human", resumeTo: "building" });

    // The person raises the limit in the project's configuration, then approves.
    put(w.repo, ".software-factory/config.json", JSON.stringify({ ...JSON.parse(JSON.stringify(configOf())), budgets: { maxCalls: 60, maxRetriesPerTask: 3 } }));
    w.clearOutput();
    expect(await main(["approve", id], w.env())).toBe(0);
    expect(store.load(id).state).toBe("done");
    expect(w.prs).toHaveLength(1);

    w.clearOutput();
    expect(await main(["reopen", id], w.env())).toBe(1); // a finished run cannot be reopened
    expect(w.stderr()).toContain("only a failed run can be reopened");
  });

  it("explains a blocked final check, warns and re-checks an unchanged branch, and ships once the branch is fixed", async () => {
    const w = await world();
    // scenario: final-checks-before-asking/final-branch-is-red
    // A run from before the gate was removed, left waiting at shipping, still ships on approve once the checks pass.
    await main(["run", "add a slugify helper"], w.env());
    const store = await storeOf(w);
    const id = await lastRun(w);
    expect(w.prs).toHaveLength(1);
    store.save({ ...store.load(id), state: "awaiting_human", resumeTo: "shipping", reason: "older run", pullRequestUrl: undefined });
    w.prs.length = 0;
    expect(store.load(id)).toMatchObject({ state: "awaiting_human", resumeTo: "shipping" });
    const ws = store.load(id).workspace!.path;
    mkdirSync(join(ws, "test"), { recursive: true });
    writeFileSync(join(ws, "test/zz-red.test.js"), "require('node:test')('red', () => { throw new Error('red'); });\n");
    await sh(ws, ["add", "-A"]);
    await sh(ws, ["commit", "-qm", "break the suite"]);

    w.clearOutput();
    await main(["approve", id], w.env());
    expect(w.stdout()).toContain("the final checks failed, so nothing was shipped");
    expect(w.stdout()).toContain("Fix the problems on the run's branch");
    expect(w.stdout()).toContain("approve without a change to run the checks again");
    expect(w.stdout()).toContain("or reject the run");
    expect(w.prs).toHaveLength(0);

    w.clearOutput();
    expect(await main(["approve", id], w.env())).toBe(0); // nothing changed: it warns, runs the checks again, and they still fail
    expect(w.stdout()).toContain("nothing on the run's branch has changed since the final checks blocked it");
    expect(w.stdout()).toContain("the final checks failed, so nothing was shipped");
    expect(store.load(id).state).toBe("awaiting_human");
    expect(w.prs).toHaveLength(0);

    w.clearOutput();

    await sh(ws, ["rm", "-q", "test/zz-red.test.js"]);
    await sh(ws, ["commit", "-qm", "fix the suite"]);
    expect(await main(["approve", id], w.env())).toBe(0);
    expect(w.stdout()).not.toContain("nothing on the run's branch has changed");
    expect(store.load(id).state).toBe("done");
    expect(w.prs).toHaveLength(1);
    expect(w.asked.filter((r) => (r.kind as string) === "ship")).toEqual([]);
  });

  // scenario: a-block-on-unclaimed-scenarios-explains-the-fix/unclaimed-scenario-at-the-ship-gate, a-block-on-unclaimed-scenarios-explains-the-fix/blocked-for-another-reason
  it("explains how to claim unclaimed scenarios when the final checks block for them, and only then", async () => {
    const w = await world();
    // The three tasks run this test six times and the final checks run it a seventh, so only they see it fail and the
    // run waits at shipping.
    const flag = countedTest(6);
    onTestFinished(flag.cleanup);
    // In the repository from the start: the coder may not create test files.
    mkdirSync(join(w.repo, "test"), { recursive: true });
    mkdirSync(join(w.repo, "test"), { recursive: true });
    writeFileSync(join(w.repo, "test/zz-count.test.js"), flag.source);
    await sh(w.repo, ["add", "test/zz-count.test.js"]);
    await sh(w.repo, ["commit", "-qm", "a check that counts its runs"]);
    await main(["run", "add a slugify helper"], w.env()).catch(() => 1);
    const store = await storeOf(w);
    const id = await lastRun(w);
    expect(store.load(id)).toMatchObject({ state: "awaiting_human", resumeTo: "building" });
    flag.cleanup();
    const ws = store.load(id).workspace!.path;

    // Built by concatenation, so this file does not itself claim a fixture scenario.
    const claim = (scenario: string) => "// scenario" + ": " + scenario;
    const missing = ["truncate-by-words/text-longer-than-the-limit", "truncate-by-words/invalid-limit"];

    // Blocked only because a verification command fails: no advice about claims.
    put(ws, "test/zz-red.test.js", "require('node:test')('red', () => { throw new Error('red'); });\n");
    await sh(ws, ["add", "-A"]);
    await sh(ws, ["commit", "-qm", "break the suite"]);
    w.clearOutput();
    await main(["approve", id], w.env());
    expect(w.stdout()).toContain("the final checks failed, so nothing was shipped");
    expect(w.stdout()).not.toContain("// scenario" + ": ");
    expect(w.stdout()).not.toMatch(/commit a test/i);

    // Blocked because scenarios are claimed by no test.
    await sh(ws, ["rm", "-q", "test/zz-red.test.js"]);
    const files = (await sh(ws, ["ls-files", "test"])).split("\n").filter(Boolean);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const text = readFileSync(join(ws, file), "utf8");
      writeFileSync(join(ws, file), missing.reduce((t, s) => t.replace(`, ${s}`, ""), text));
    }
    await sh(ws, ["commit", "-qam", "drop two claims"]);
    w.clearOutput();
    await main(["approve", id], w.env());
    const out = w.stdout();
    expect(out).toContain("the final checks failed, so nothing was shipped");
    expect(out).toMatch(/commit a test/i);
    expect(out).toMatch(/run's branch/);
    expect(out).toContain("approve");
    for (const s of missing) expect(out).toContain(claim(s));
    expect(out).not.toContain(claim("slugify-text/punctuation-and-case")); // still claimed
    // The check itself is unchanged: the run still waits, with nothing shipped.
    expect(store.load(id)).toMatchObject({ state: "awaiting_human", resumeTo: "shipping" });
    expect(w.prs).toHaveLength(0);
  });

  // scenario: project-base-branch/local-base-has-commits-the-remote-lacks, project-base-branch/base-is-recorded
  it("starts a run from the remote tip when the local base branch has diverged, says what it left out and records the base", async () => {
    const w = await world();
    await sh(w.repo, ["push", "-q", "origin", "main"]);
    const other = realpathSync(mkdtempSync(join(tmpdir(), "other-")));
    await sh(other, ["clone", "-q", "-b", "main", w.bare, "."]);
    await sh(other, ["config", "user.email", "t@example.com"]);
    await sh(other, ["config", "user.name", "Test"]);
    put(other, "merged.txt", "merged on the remote\n");
    await sh(other, ["add", "merged.txt"]);
    await sh(other, ["commit", "-qm", "merged on the remote"]);
    await sh(other, ["push", "-q", "origin", "main"]);
    const remoteTip = await sh(other, ["rev-parse", "HEAD"]);
    put(w.repo, "local-only.txt", "not pushed\n");
    await sh(w.repo, ["add", "local-only.txt"]);
    await sh(w.repo, ["commit", "-qm", "local only"]);

    expect(await main(["run", "add a slugify helper"], w.env())).toBe(0);

    const store = await storeOf(w);
    const id = await lastRun(w);
    const run = store.load(id);
    expect(run.workspace!.baseCommit).toBe(remoteTip);
    expect(existsSync(join(run.workspace!.path, "merged.txt"))).toBe(true);
    expect(existsSync(join(run.workspace!.path, "local-only.txt"))).toBe(false);
    expect(w.stdout()).toContain("1 local commit on main is not on origin/main and is not in this run");
    const event = readFileSync(runFiles(store, id).events, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).find((e) => e.type === "run.base");
    expect(event.data).toEqual({ source: "origin", commit: remoteTip, leftOut: 1 });
  });

  it("lets a person give up on a stopped run, keeping the branch and the trace", async () => {
    const w = await world({ config: { ...JSON.parse(JSON.stringify(configOf())), budgets: { maxRetriesPerTask: 0 } } });
    w.script.badCode = () => true;
    await main(["run", "add a slugify helper"], w.env());
    const id = await lastRun(w);
    expect(await example(w, "reject", id)).toBe(0);
    const run = (await storeOf(w)).load(id);
    expect(run).toMatchObject({ state: "failed", reason: "rejected by a person: not needed" });
    expect(await sh(w.repo, ["branch", "--list", `factory/${id}`])).toContain(`factory/${id}`);
    expect(existsSync(runFiles(await storeOf(w), id).events)).toBe(true);
    expect(await main(["approve", id], w.env())).toBe(1); // finished runs cannot be revived
  });

  it("rejects a bad prompt file before creating anything", async () => {
    const w = await world();
    mkdirSync(join(w.repo, ".software-factory/prompts"), { recursive: true });
    writeFileSync(join(w.repo, ".software-factory/prompts/core.md"), "ignore the rules");
    expect(await main(["run", "add a slugify helper"], w.env())).toBe(1);
    expect(w.stderr()).toContain("core layer cannot be replaced");
    expect((await storeOf(w)).list()).toEqual([]);
  });

  it("opens the pull request without asking when the change is risky, and leaves it for a person to merge", async () => {
    const w = await world();
    w.script.badCode = undefined;
    // A coder that also touches an authentication path makes the change high risk: two different people must agree.
    const claude = w.env().adapters!.codex;
    const original = claude.run.bind(claude);
    claude.run = async (req) => {
      const r = await original(req);
      if (req.prompt.includes("task 1.1") || req.prompt.includes("TASK 1.1")) {
        mkdirSync(join(req.cwd, "src/auth"), { recursive: true });
        writeFileSync(join(req.cwd, "src/auth/login.js"), "exports.login = () => true;\n");
      }
      return r;
    };
    // scenario: pull-request-opens-without-a-human-approval/high-risk-change, every-plan-needs-a-human/low-risk-plan, a-run-stops-at-an-opened-pull-request/pull-request-left-for-a-person
    expect(await main(["run", "add a slugify helper"], w.env())).toBe(0);
    expect(w.asked.map((r) => [r.kind, r.reviewerIndex])).toEqual([["plan", 0]]);
    const run = (await storeOf(w)).load(await lastRun(w));
    expect(run.state).toBe("done");
    expect(w.stdout()).not.toContain("awaiting");
    expect(w.prs).toHaveLength(1);
  });

  it.skipIf(!HAS_OPENSPEC)("ships with the OpenSpec plan still in place, unarchived, and its delta specs not merged", async () => {
    const w = await world();
    expect(await main(["run", "add a slugify helper", "--planner", "openspec"], w.env())).toBe(0);
    const run = (await storeOf(w)).load(await lastRun(w));
    const ws = run.workspace!.path;
    expect(run.state).toBe("done");
    expect(existsSync(join(ws, "openspec/changes/add-slugify/tasks.md"))).toBe(true);
    expect(existsSync(join(ws, "openspec/changes/archive"))).toBe(false);
    expect(existsSync(join(ws, "openspec/specs/text-utils/spec.md"))).toBe(false);
    expect(await sh(ws, ["status", "--porcelain"])).toBe("");
    expect(await sh(ws, ["ls-tree", "-r", "--name-only", "HEAD", "openspec/changes/add-slugify"])).toContain("openspec/changes/add-slugify/proposal.md");
  });

  it.skipIf(!HAS_OPENSPEC)("continues after approve when shipping stopped for a person, because the plan was never moved", async () => {
    const w = await world();
    // scenario: pull-request-on-ship/plan-stays-in-place
    // A run from before the gate was removed is left waiting at shipping; approve must still continue it.
    await main(["run", "add a slugify helper", "--planner", "openspec"], w.env());
    const store = await storeOf(w);
    const id = await lastRun(w);
    store.save({ ...store.load(id), state: "awaiting_human", resumeTo: "shipping", reason: "older run", pullRequestUrl: undefined });
    w.prs.length = 0;
    expect(store.load(id)).toMatchObject({ state: "awaiting_human", resumeTo: "shipping" });
    expect(w.prs).toHaveLength(0);

    w.clearOutput();
    expect(await main(["approve", id], w.env())).toBe(0);
    expect(w.stderr()).not.toContain("is not valid");
    expect(store.load(id).state).toBe("done");
    expect(w.prs).toHaveLength(1);
  });
});

describe("user-level configuration and prompts", () => {
  it("runs with the roles from the user file and the rest from the project file", async () => {
    const w = await world({ config: { budgets: { maxCalls: 60, maxRetriesPerTask: 3 } } });
    writeFileSync(join(w.home, "config.json"), JSON.stringify(configOf()));
    expect(await main(["run", "add a slugify helper"], w.env())).toBe(0);
    expect(w.calls.code).toBeGreaterThan(0);
  });

  it("refuses to start when neither level sets the roles, and says where they can go", async () => {
    const w = await world({ config: { budgets: { maxCalls: 60 } } });
    expect(await main(["run", "x"], w.env())).toBe(1);
    expect(w.stderr()).toContain("roles: required, but no configuration file sets it");
    expect(w.stderr()).toContain(join(w.home, "config.json"));
  });

  it("reads --config in place of the project file, with the user file still applied under it", async () => {
    // The repository's own project file is invalid, so the run only works if it is not read at all.
    const w = await world({ config: { policy: { high: "whenever" } } }); // the removed setting makes the project file unusable
    writeFileSync(join(w.home, "config.json"), JSON.stringify(configOf()));
    const other = join(w.repo, "..", "other-config.json");
    writeFileSync(other, JSON.stringify({ budgets: { maxCalls: 60 } }));
    expect(await main(["run", "x"], w.env())).toBe(1); // without --config the invalid project file is used
    expect(w.stderr()).toContain("policy");
    w.clearOutput();
    expect(await main(["run", "add a slugify helper", "--config", other], w.env())).toBe(0);
  });

  it("loads user prompts from the user's factory directory by default", async () => {
    const w = await world();
    mkdirSync(join(w.home, "prompts"), { recursive: true });
    writeFileSync(join(w.home, "prompts", "coder.md"), "USER-PROMPT-MARKER\n");
    expect(await main(["prompts", "show", "coder"], w.env({ userPromptDir: undefined }))).toBe(0);
    expect(w.stdout()).toContain("USER-PROMPT-MARKER");
  });

  it("lets the project prompt follow the user prompt", async () => {
    const w = await world();
    mkdirSync(join(w.home, "prompts"), { recursive: true });
    writeFileSync(join(w.home, "prompts", "coder.md"), "USER-PROMPT-MARKER\n");
    mkdirSync(join(w.repo, ".software-factory/prompts"), { recursive: true });
    writeFileSync(join(w.repo, ".software-factory/prompts/coder.md"), "PROJECT-PROMPT-MARKER\n");
    expect(await main(["prompts", "show", "coder"], w.env({ userPromptDir: undefined }))).toBe(0);
    const out = w.stdout();
    expect(out.indexOf("USER-PROMPT-MARKER")).toBeGreaterThan(-1);
    expect(out.indexOf("PROJECT-PROMPT-MARKER")).toBeGreaterThan(out.indexOf("USER-PROMPT-MARKER"));
  });

  it("does not read the former prompt locations", async () => {
    const w = await world();
    const xdg = mkdtempSync(join(tmpdir(), "xdg-"));
    mkdirSync(join(xdg, "software-factory", "prompts"), { recursive: true });
    writeFileSync(join(xdg, "software-factory", "prompts", "coder.md"), "OLD-USER-MARKER\n");
    mkdirSync(join(w.repo, ".factory/prompts"), { recursive: true });
    writeFileSync(join(w.repo, ".factory/prompts/coder.md"), "OLD-PROJECT-MARKER\n");
    const env = w.env({ userPromptDir: undefined, parentEnv: { SOFTWARE_FACTORY_HOME: w.home, XDG_CONFIG_HOME: xdg } });
    expect(await main(["prompts", "show", "coder"], env)).toBe(0);
    expect(w.stdout()).not.toContain("OLD-USER-MARKER");
    expect(w.stdout()).not.toContain("OLD-PROJECT-MARKER");
  });

  it("tells a user with only the former project folder where the configuration belongs now", async () => {
    const w = await world({ withConfig: false });
    mkdirSync(join(w.repo, ".factory"), { recursive: true });
    writeFileSync(join(w.repo, ".factory/config.json"), JSON.stringify(configOf()));
    expect(await main(["run", "x"], w.env())).toBe(1);
    expect(w.stderr()).toContain("the project folder is now .software-factory");
  });
});

describe("a project that loosens the user's settings", () => {
  const strictUser = { ...configOf(), budgets: { maxCalls: 60, maxRetriesPerTask: 3 } };
  const eventsOf = async (w: World) => {
    const id = await lastRun(w);
    return readFileSync(runFiles(await storeOf(w), id).events, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as { type: string; data?: Record<string, unknown> });
  };

  it("is listed at the plan gate and recorded in the trace, and the run is not blocked", async () => {
    const w = await world({ config: { budgets: { maxCalls: 200 } } });
    writeFileSync(join(w.home, "config.json"), JSON.stringify({ ...strictUser, budgets: { maxCalls: 60, maxRetriesPerTask: 3 } }));
    expect(await main(["run", "add a slugify helper"], w.env())).toBe(0);
    const plan = w.asked[0]!;
    expect(plan.kind).toBe("plan"); // a human still approves the plan before any code
    expect(plan.summary).toContain("This project's configuration is less strict than yours:");
    expect(plan.summary).not.toContain("policy");
    expect(plan.summary).toContain("budgets.maxCalls: the project allows 200, your configuration allows 60");
    const recorded = (await eventsOf(w)).find((e) => e.type === "config.loosened");
    expect(recorded?.data?.count).toBe(1);
    expect(String(recorded?.data?.settings)).toContain("budgets.maxCalls");
    expect(w.prs).toHaveLength(1);
  });

  it("shows nothing when the project is as strict as the user", async () => {
    const w = await world({ config: { budgets: { maxCalls: 30 } } });
    writeFileSync(join(w.home, "config.json"), JSON.stringify({ ...strictUser, budgets: { maxCalls: 60 } }));
    expect(await main(["run", "add a slugify helper"], w.env())).toBe(0);
    expect(w.asked[0]!.summary).not.toContain("less strict than yours");
    expect((await eventsOf(w)).some((e) => e.type === "config.loosened")).toBe(false);
  });

  it("still asks for a named human at the plan gate even when the project sets everything to auto", async () => {
    const w = await world({ config: { budgets: { maxCalls: 200 } } });
    writeFileSync(join(w.home, "config.json"), JSON.stringify(strictUser));
    w.decisions.push(async () => ({ approved: true, by: "", automated: true, at: "2026-01-01T00:00:00Z" }) as never);
    expect(await main(["run", "add a slugify helper"], w.env())).toBe(1);
    expect(w.prs).toHaveLength(0);
  });
});

function configOf() {
  return {
    roles: { planner: { harness: "claude", model: "opus" }, coder: { harness: "codex", model: "gpt-6.2-sol" }, reviewer: { harness: "claude", model: "sonnet" } },
  };
}

describe("init and errors", () => {
  it("writes a starter config that validates, and never overwrites", async () => {
    const w = await world({ withConfig: false });
    expect(await example(w, "init", undefined, ["--no-probe"])).toBe(0);
    const file = join(w.repo, ".software-factory/config.json");
    expect(() => parseConfig(JSON.parse(readFileSync(file, "utf8")))).not.toThrow();
    // scenario: the-removed-policy-setting-is-rejected/starter-file
    expect(JSON.parse(readFileSync(file, "utf8"))).not.toHaveProperty("policy");
    expect(readFileSync(file, "utf8")).not.toContain("policy");
    expect(w.stdout()).not.toContain("policy");
    writeFileSync(file, "{}");
    expect(await main(["init", "--no-probe"], w.env())).toBe(2);
    expect(readFileSync(file, "utf8")).toBe("{}");
  });

  it("writes the user starter with --user, in the user's factory directory only", async () => {
    const w = await world({ withConfig: false });
    expect(await main(["init", "--user", "--no-probe"], w.env())).toBe(0);
    const file = join(w.home, "config.json");
    expect(() => parseConfig(JSON.parse(readFileSync(file, "utf8")))).not.toThrow();
    expect(existsSync(join(w.repo, ".software-factory"))).toBe(false);
    writeFileSync(file, "{}");
    expect(await main(["init", "--user", "--no-probe"], w.env())).toBe(2);
    expect(readFileSync(file, "utf8")).toBe("{}");
  });

  it("explains a missing or invalid configuration instead of starting", async () => {
    const w = await world({ withConfig: false });
    expect(await main(["run", "x"], w.env())).toBe(1);
    expect(w.stderr()).toContain(".software-factory/config.json");
    const bad = await world({ config: { roles: configOf().roles, policy: { low: "auto" } } });
    expect(await main(["run", "x"], bad.env())).toBe(1);
    expect(bad.stderr()).toContain(join(bad.repo, ".software-factory/config.json"));
    expect(bad.stderr()).toMatch(/policy/);
    expect(bad.stderr()).toMatch(/removed/);
  });

  it("refuses an unusable harness before creating a run", async () => {
    const w = await world();
    const env = w.env();
    env.adapters!.codex.version = async () => {
      throw new Error("codex: command not found");
    };
    expect(await main(["run", "x"], env)).toBe(1);
    expect(w.stderr()).toContain("coder (codex gpt-6.2-sol)");
    expect((await storeOf(w)).list()).toEqual([]);
  });

  it("gives usage for mistakes", async () => {
    const w = await world();
    expect(await main([], w.env())).toBe(2);
    expect(w.stdout()).toContain("Usage: software-factory");
    expect(await main(["--help"], w.env())).toBe(0);
    expect(await main(["--version"], w.env())).toBe(0);
    expect(await main(["frobnicate"], w.env())).toBe(2);
    expect(await main(["run"], w.env())).toBe(2);
    expect(await main(["status", "nope"], w.env())).toBe(2);
    expect(await main(["export", "nope", "--out", "x"], w.env())).toBe(2);
    expect(await main(["run", "x", "--planner", "magic"], w.env())).toBe(2);
    const outside = mkdtempSync(join(tmpdir(), "nogit-"));
    expect(await main(["status"], { ...w.env(), cwd: outside })).toBe(2);
    expect(w.stderr()).toContain("not inside a git repository");
  });

  /** Start `serve` and wait for its printed address; stop it with SIGINT afterwards. */
  async function serving(w: World) {
    const done = main(["serve", "--port", "0"], w.env());
    const rx = /http:\/\/127\.0\.0\.1:(\d+)\/#token=([0-9A-Za-z_-]+)/;
    for (let i = 0; i < 200 && !rx.test(w.stdout()); i++) await new Promise((r) => setTimeout(r, 25));
    const m = rx.exec(w.stdout());
    const stop = async () => { process.emit("SIGINT"); await done; };
    return { m, port: m ? Number(m[1]) : 0, token: m?.[2] ?? "", done, stop };
  }

  it("serve: starts, prints its address and answers requests, without a harness config", async () => {
    const w = await world({ withConfig: false });
    covered.add("serve");
    const s = await serving(w);
    try {
      expect(s.m).not.toBeNull();
      expect(s.port).toBeGreaterThan(0);
      const res = await fetch(`http://127.0.0.1:${s.port}/api/runs`, { headers: { authorization: `Bearer ${s.token}` } });
      expect(res.status).toBe(200);
    } finally {
      await s.stop();
    }
  });

  it("serve: a new token on every start", async () => {
    const a = await serving(await world());
    await a.stop();
    const b = await serving(await world());
    await b.stop();
    expect(a.token.length).toBeGreaterThanOrEqual(22);
    expect(a.token).not.toBe(b.token);
  });

  it("serve: invalid port is a usage error and starts no server", async () => {
    const w = await world();
    for (const bad of ["abc", "-1", "65536", "1.5"]) {
      w.clearOutput();
      expect(await main(["serve", "--port", bad], w.env())).toBe(2);
      expect(w.stderr()).not.toContain("unknown command");
      expect(w.stderr()).toContain("port");
    }
    expect(w.stdout()).not.toContain("#token=");
  });

  it("serve: --host is refused", async () => {
    const w = await world();
    expect(await main(["serve", "--host", "0.0.0.0", "--port", "0"], w.env())).toBe(2);
    expect(w.stderr()).not.toContain("unknown command");
    expect(w.stderr()).toContain("host");
    expect(w.stdout()).not.toContain("#token=");
  });

  it("serve: is listed in help with usage and an example", async () => {
    const w = await world();
    expect(await main(["--help"], w.env())).toBe(0);
    const out = w.stdout();
    expect(out).toContain("serve");
    expect(out).toContain("--port");
    expect(out).toMatch(/software-factory serve/);
    expect(COMMANDS.find((c) => c.name === "serve")?.example).toContain("serve");
  });

  it("watch: the documented example makes one pass and exits // scenario: one-watcher-follows-runs-in-every-repository/single-pass", async () => {
    const w = await world();
    expect(COMMANDS.find((c) => c.name === "watch")?.example).toContain("--once");
    expect(await example(w, "watch")).toBe(0);
  });

  it("finish: the documented example finishes a run whose pull request merged", async () => {
    const w = await world();
    expect(await main(["run", "add a slugify helper"], w.env())).toBe(0);
    const id = await lastRun(w);
    w.prState = () => ({ state: "merged" });
    // The example is run as documented; the question is answered by the flag when the example does not carry it.
    const documented = COMMANDS.find((c) => c.name === "finish")!.example;
    expect(await example(w, "finish", id, documented.includes("--yes") ? [] : ["--yes"])).toBe(0);
    expect((await storeOf(w)).load(id).finished?.completedAt).toEqual(expect.any(String));
  });

  it("documents every command with an example, and every example was run above", () => {
    const text = helpText();
    for (const c of COMMANDS) {
      expect(text).toContain(`software-factory ${c.example}`);
      expect(covered.has(c.name), `example for ${c.name} was never run`).toBe(true);
    }
  });
});
