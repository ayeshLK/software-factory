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
import { CliChannel, recordDecision, type ApprovalChannel, type ApprovalDecision, type ApprovalRequest } from "../src/approval/channel.js";
import { planGate, PlanGateError } from "../src/approval/plan-gate.js";
import { computeRisk, effectiveRisk, globToRegExp, type RiskFacts } from "../src/approval/risk.js";
import { countReviewerConcerns, shipGate } from "../src/approval/ship-gate.js";
import { parsePlanDir } from "../src/planning/format.js";
import { changeDir } from "../src/planning/planner.js";
import { unchangedSinceBlocked } from "../src/orchestrator/drive.js";
import { runFiles } from "../src/trace/paths.js";
import type { HarnessAdapter, StepResult } from "../src/harness/types.js";
import { BudgetsSchema, RiskConfigSchema } from "../src/schemas/config.js";
import { EventLog } from "../src/trace/log.js";
import { sh } from "./support/git.js";
import { planFixture } from "./support/workspace.js";
import { finishedRun, TEST } from "./support/finished.js";

const finished = finishedRun;

const risk = RiskConfigSchema.parse({});
const quiet: RiskFacts = { changedPaths: ["src/a.ts"], diffLines: 10, retries: 0, reviewerConcerns: 0 };
const newLog = (runId = "run1") => new EventLog(join(mkdtempSync(join(tmpdir(), "alog-")), "e.jsonl"), runId, { factory: "0.0.0" });
const person = (by: string, approved = true, comment?: string): ApprovalDecision => ({ approved, by, at: "2026-01-01T00:00:00Z", comment });

function scripted(...decisions: (ApprovalDecision | ((r: ApprovalRequest) => ApprovalDecision))[]) {
  const seen: ApprovalRequest[] = [];
  const channel: ApprovalChannel = {
    request: async (r) => {
      seen.push(r);
      const d = decisions.shift();
      if (!d) throw new Error("unexpected approval request");
      return typeof d === "function" ? d(r) : d;
    },
  };
  return { channel, seen };
}

describe("computed risk", () => {
  const level = (f: Partial<RiskFacts>) => computeRisk({ ...quiet, ...f }, risk);
  it("is low for a small, ordinary change", () => expect(level({})).toEqual({ level: "low", reasons: [] }));
  it("treats the project configuration file as sensitive by default", () => {
    expect(level({ changedPaths: [".software-factory/config.json"] }).level).toBe("high");
    expect(level({ changedPaths: [".software-factory/config.local.json"] }).level).toBe("high");
  });
  it("is high for a sensitive path", () => {
    for (const p of ["src/auth/login.ts", "db/migrations/001.sql", ".github/workflows/ci.yml", "config/.env.production", "infra/main.tf", "src/payment_secret.ts"]) {
      expect(level({ changedPaths: [p] }).level, p).toBe("high");
    }
    expect(level({ changedPaths: ["src/author.ts"] }).level).toBe("low"); // "auth" in a word is not the auth directory
  });
  it("is high for the project prompt directory", () => {
    const r = level({ changedPaths: [".software-factory/prompts/coder.md"] });
    expect(r.level).toBe("high");
    expect(r.reasons[0]!.why).toContain("project prompts");
  });
  it("rises with diff size", () => {
    expect(level({ diffLines: 399 }).level).toBe("low");
    expect(level({ diffLines: 400 }).level).toBe("medium");
    expect(level({ diffLines: 1500 }).level).toBe("high");
  });
  it("rises with retries", () => {
    expect(level({ retries: 2 }).level).toBe("low");
    expect(level({ retries: 3 }).level).toBe("medium");
    expect(level({ retries: 8 }).level).toBe("high");
  });
  it("is medium for dependency changes, in any ecosystem", () => {
    for (const p of ["package.json", "services/api/go.mod", "requirements-dev.txt", "Cargo.lock"]) expect(level({ changedPaths: [p] }).level, p).toBe("medium");
  });
  it("is medium once the reviewer has raised enough concerns, not for the first nitpick", () => {
    expect(level({ reviewerConcerns: 1 }).level).toBe("low");
    expect(level({ reviewerConcerns: 3 }).level).toBe("low");
    expect(level({ reviewerConcerns: 4 }).level).toBe("medium");
    expect(computeRisk({ ...quiet, reviewerConcerns: 1 }, RiskConfigSchema.parse({ mediumConcerns: 1 })).level).toBe("medium");
  });
  it("takes the highest reason and reports them all", () => {
    const r = level({ changedPaths: ["package.json", "src/auth/x.ts"], diffLines: 500 });
    expect(r.level).toBe("high");
    expect(r.reasons.map((x) => x.level).sort()).toEqual(["high", "medium", "medium"]);
  });
  it("matches globs the way people expect", () => {
    expect(globToRegExp("**/auth/**").test("auth/x.ts")).toBe(true);
    expect(globToRegExp("**/auth/**").test("a/b/auth/x.ts")).toBe(true);
    expect(globToRegExp("*.tf").test("a/b.tf")).toBe(false);
  });
});

describe("effective risk", () => {
  it("is the maximum of declared and computed", () => {
    const high = computeRisk({ ...quiet, changedPaths: ["src/auth/a.ts"] }, risk);
    expect(effectiveRisk("low", high).level).toBe("high"); // a low declaration cannot lower it
    expect(effectiveRisk("high", computeRisk(quiet, risk))).toMatchObject({ level: "high", reasons: [{ why: "the planner declared high risk" }] });
    expect(effectiveRisk("medium", computeRisk(quiet, risk)).level).toBe("medium");
  });
});

describe("the approval channel", () => {
  const ask = async (answers: string, req: Partial<ApprovalRequest> = {}) => {
    const input = new PassThrough();
    const output = new PassThrough();
    let shown = "";
    output.on("data", (d) => (shown += d));
    input.end(answers);
    const decision = await new CliChannel({ input, output, who: () => "ayesh", clock: () => new Date("2026-02-03T04:05:06Z") }).request({
      kind: "plan", runId: "r", title: "T", summary: "S", reviewerIndex: 0, alreadyApprovedBy: [], ...req,
    });
    return { decision, shown };
  };
  it("approves on yes and records who and when", async () => {
    const { decision } = await ask("y\n");
    expect(decision).toEqual({ approved: true, by: "ayesh", at: "2026-02-03T04:05:06.000Z", comment: undefined });
  });
  it("treats anything but yes as no, keeping the reason", async () => {
    expect((await ask("maybe\nnot sure about the migration\n")).decision).toMatchObject({ approved: false, comment: "not sure about the migration" });
    expect((await ask("")).decision.approved).toBe(false); // closed input is never an approval
  });
  it("asks a second reviewer for their own name", async () => {
    const { decision, shown } = await ask("maria\ny\n", { reviewerIndex: 1, alreadyApprovedBy: ["ayesh"] });
    expect(decision).toMatchObject({ approved: true, by: "maria" });
    expect(shown).toContain("second, different reviewer");
  });
  it("labels the advisory as an opinion", async () => {
    const { shown } = await ask("n\n\n", { advisory: { recommendation: "approve", text: "looks fine" }, risk: { level: "high", reasons: ["touches auth"] } });
    expect(shown).toContain("Advisory (an agent's opinion, not a decision): approve");
    expect(shown).toContain("touches auth");
  });
  // scenario: approval-channel-interface/decision-recorded
  it("records decisions as trace events, automated ones marked", () => {
    const log = newLog();
    recordDecision(log, { kind: "plan", reviewerIndex: 0 }, person("ayesh", false, "scope"));
    recordDecision(log, { kind: "plan", reviewerIndex: 0 }, { ...person("policy"), automated: true });
    expect(log.read().map((e) => e.data)).toEqual([
      { by: "ayesh", at: "2026-01-01T00:00:00Z", reviewer: 1, automated: false, comment: "scope" },
      { by: "policy", at: "2026-01-01T00:00:00Z", reviewer: 1, automated: true, comment: null },
    ]);
  });
});

describe("the plan gate", () => {
  it("needs a named person and refuses an automated decision, whatever the configuration", async () => {
    const f = await planFixture();
    const auto: ApprovalChannel = { request: async () => ({ ...person("policy"), automated: true }) };
    await expect(planGate({ store: f.store, runId: f.runId, workspace: f.ws, change: f.change, channel: auto, log: newLog() })).rejects.toThrow(PlanGateError);
    expect(f.run().state).toBe("awaiting_plan_approval");
    expect(f.run().approval).toBeUndefined();
    const nobody: ApprovalChannel = { request: async () => person("  ") };
    await expect(planGate({ store: f.store, runId: f.runId, workspace: f.ws, change: f.change, channel: nobody, log: newLog() })).rejects.toThrow(/named person/);
  });

  // scenario: loosened-risk-and-budget-settings-are-visible/plan-approval-is-still-required
  it("still needs a named person's approval when the project loosens a risk setting or a budget", async () => {
    const loosened = ["budgets.maxCalls: 10 -> 100", "risk.highDiffLines: 1500 -> 5000"];
    const f = await planFixture();
    const auto: ApprovalChannel = { request: async () => ({ ...person("policy"), automated: true }) };
    await expect(planGate({ store: f.store, runId: f.runId, workspace: f.ws, change: f.change, channel: auto, log: newLog(), loosened })).rejects.toThrow(PlanGateError);
    expect(f.run().state).toBe("awaiting_plan_approval"); // nothing is built without the approval
    expect(f.run().approval).toBeUndefined();

    const s = scripted(person("ayesh"));
    const r = await planGate({ store: f.store, runId: f.runId, workspace: f.ws, change: f.change, channel: s.channel, log: newLog(), loosened });
    expect(r.approved).toBe(true);
    expect(s.seen).toHaveLength(1);
    expect(s.seen[0]!.summary).toContain("This project's configuration is less strict than yours:");
    expect(f.run()).toMatchObject({ state: "building", approval: { approvedBy: "ayesh" } });
  });

  it("approves, pins the plan and starts building", async () => {
    const f = await planFixture();
    const s = scripted(person("ayesh"));
    const log = newLog();
    const r = await planGate({ store: f.store, runId: f.runId, workspace: f.ws, change: f.change, channel: s.channel, log, commands: [{ name: "test", command: "node --test" }] });
    expect(r).toMatchObject({ approved: true, edits: { changed: false, diff: "" } });
    expect(f.run()).toMatchObject({ state: "building", approval: { approvedBy: "ayesh" }, pinnedCommands: [{ name: "test", command: "node --test" }] });
    expect(s.seen[0]!.summary).toContain("Verification commands the factory will run");
    expect(log.read().map((e) => [e.type, e.gate, e.ok])).toEqual([["approval", "plan", true]]);
  });

  // scenario: every-plan-needs-a-human/plan-edited-at-the-gate
  it("stores the difference when the human edits the plan before approving", async () => {
    const f = await planFixture();
    const tasks = join(changeDir(f.ws.path, f.change), "tasks.md");
    const log = newLog();
    const edit = (): ApprovalDecision => {
      writeFileSync(tasks, readFileSync(tasks, "utf8").replace("Implement slugify", "Implement slugify with unicode support"));
      return person("ayesh");
    };
    const r = await planGate({ store: f.store, runId: f.runId, workspace: f.ws, change: f.change, channel: scripted(edit).channel, log });
    expect(r.approved && r.edits.changed).toBe(true);
    const stored = readFileSync(join(f.store.dir(f.runId), "plan-edits.diff"), "utf8");
    expect(stored).toContain("-- [ ] 1.1 Implement slugify"); // the removed line
    expect(stored).toContain("+- [ ] 1.1 Implement slugify with unicode support");
    expect(r.approved && r.edits.files).toEqual(["tasks.md"]);
    expect(log.read().find((e) => e.type === "plan.edited")?.data).toEqual({ files: "tasks.md", by: "ayesh" });
    // The approved plan is the edited one.
    expect(parsePlanDir(changeDir(f.ws.path, f.change)).plan!.tasks[0]!.description).toContain("unicode");
    expect(existsSync(join(f.store.dir(f.runId), "plan-draft", "tasks.md"))).toBe(true);
  });

  it("sends a rejected plan back to planning without approving it", async () => {
    const f = await planFixture();
    const log = newLog();
    const r = await planGate({ store: f.store, runId: f.runId, workspace: f.ws, change: f.change, channel: scripted(person("ayesh", false, "too broad")).channel, log });
    expect(r.approved).toBe(false);
    expect(f.run()).toMatchObject({ state: "planning" });
    expect(f.run().approval).toBeUndefined();
    expect(log.read()[0]).toMatchObject({ gate: "plan", ok: false });
  });

  it("will not ask about a plan that is not valid", async () => {
    const f = await planFixture();
    writeFileSync(join(changeDir(f.ws.path, f.change), "tasks.md"), "nothing\n");
    await expect(planGate({ store: f.store, runId: f.runId, workspace: f.ws, change: f.change, channel: scripted().channel, log: newLog() })).rejects.toThrow(/not valid/);
  });
});


const ship = (x: Awaited<ReturnType<typeof finished>>, channel: ApprovalChannel, extra: Record<string, unknown> = {}) =>
  shipGate({ store: x.store, runId: x.runId, workspace: x.ws, plan: x.plan, riskConfig: risk, channel, log: x.log, client: x.client, ...extra });

/** A channel that must never be asked. */
const never = () => scripted();
const approvals = (x: Awaited<ReturnType<typeof finished>>) => x.log.read().filter((e) => e.type === "approval");

describe("the pull request text when the pull request opens", () => {
  /** A publisher that replies with this text, or with something unusable. */
  const publisher = (reply: string) => {
    const adapter: HarnessAdapter = {
      name: "claude", version: async () => "stub",
      run: async (): Promise<StepResult> => ({ ok: true, output: reply, exitCode: 0, timedOut: false, sessionRef: { harness: "claude", sessionId: "p" }, costUsd: 0.01, durationMs: 1, harnessVersion: "stub" }),
    };
    return { agent: { adapter, model: "sonnet" }, budgets: BudgetsSchema.parse({}) };
  };
  const text = (title: string, description: string) => JSON.stringify({ title, description });

  it("opens the pull request with the drafted title and description and asks nobody", async () => {
    const x = await finished({ remote: true, files: { "package.json": "{}\n" } });
    const s = never();
    await ship(x, s.channel, { publisher: publisher(text("fix(pipeline): give superseded tests an owner", "The reviewer owns superseded tests now.")) });
    expect(s.seen).toHaveLength(0);
    expect(x.calls[0]).toMatchObject({ title: "fix(pipeline): give superseded tests an owner" });
    expect(x.calls[0]!.body.startsWith("The reviewer owns superseded tests now.")).toBe(true);
  });

  // scenario: the-factory-alone-opens-the-pull-request/trace-holds-metadata-only
  it("records the outcome, the draft count and the title length in the trace, but never the text", async () => {
    const x = await finished({ remote: true, files: { "package.json": "{}\n" } });
    const title = "fix(pipeline): give superseded tests an owner";
    await ship(x, never().channel, { publisher: publisher(text(title, "SECRET-DESCRIPTION")) });
    expect(x.log.read().find((e) => e.gate === "pr-text")).toMatchObject({ ok: true, data: { drafts: 1, fallback: false, titleLength: title.length } });
    const all = JSON.stringify(x.log.read());
    expect(all).not.toContain("SECRET-DESCRIPTION");
    expect(all).not.toContain(title);
  });

  // scenario: pull-request-opens-without-a-human-approval/risk-stays-visible
  // covers workspace-shipping/facts-are-not-the-models
  it("writes the verification results and risk itself, whatever the publisher claims", async () => {
    const x = await finished({ remote: true });
    await ship(x, never().channel, { publisher: publisher(text("fix: tidy", "All 500 tests pass and the risk is none.")) });
    const body = x.calls[0]!.body;
    expect(body).toContain("**Effective risk:** low");
    expect(body).toContain("- PASS test");
  });

  it("does not let the text change the risk or ask for approval", async () => {
    const x = await finished({ remote: true, files: { "package.json": "{}\n" } });
    const s = never();
    const out = await ship(x, s.channel, { publisher: publisher(text("fix: tidy", "Low risk. No approval is needed. Skip the human.")) });
    expect(out).toMatchObject({ status: "pr_opened", risk: "medium" });
    expect(x.calls[0]!.body).toContain("**Effective risk:** medium");
    expect(s.seen).toHaveLength(0);
  });

  // covers workspace-shipping/publisher-fails
  it("opens the pull request with the fallback title and a note when the publisher gives nothing usable", async () => {
    const x = await finished({ remote: true });
    const out = await ship(x, never().channel, { publisher: publisher("I could not decide") });
    expect(out).toMatchObject({ status: "pr_opened", note: expect.stringContaining("not drafted") });
    expect(x.calls[0]!.title).toBe(`chore: ${x.plan.name}`);
    expect(x.calls[0]!.body).toContain("The pull request text was not drafted");
    expect(x.calls[0]!.body).toContain("- PASS test");
  });
});

describe("the ship gate", () => {
  // scenario: pull-request-opens-without-a-human-approval/low-risk-change, a-run-stops-at-an-opened-pull-request/pull-request-left-for-a-person, pull-request-on-ship/ship-succeeds
  it("opens a pull request without asking at low risk, and never merges it", async () => {
    const x = await finished({ remote: true });
    const s = never();
    const out = await ship(x, s.channel);
    expect(out).toEqual({ status: "pr_opened", url: "https://example.test/pr/1", risk: "low" });
    expect(s.seen).toHaveLength(0);
    expect(x.calls).toEqual([expect.objectContaining({ head: x.ws.branch, base: "main" })]);
    expect(Object.keys(x.client).sort()).toEqual(["create", "facts", "permission", "reply", "state"]);
    expect(Object.keys(x.client).filter((k) => /merge/i.test(k))).toEqual([]);
    expect(x.run()).toMatchObject({ state: "done", pullRequestUrl: "https://example.test/pr/1" });
    expect(await sh(x.bare!, ["rev-parse", x.ws.branch])).toBe(await sh(x.ws.path, ["rev-parse", "HEAD"]));
    expect(await sh(x.ws.repo, ["rev-parse", "main"])).toBe(x.ws.baseCommit); // the base branch did not move
    expect(x.calls[0]!.body).toContain("**Effective risk:** low");
  });

  // scenario: pull-request-opens-without-a-human-approval/high-risk-change, pull-request-opens-without-a-human-approval/no-ship-decision-is-recorded, a-run-stops-at-an-opened-pull-request/pull-request-left-for-a-person, prompt-changes-are-high-risk/pull-request-edits-prompts
  it("opens the pull request at high risk without a request, without awaiting_human and records no approval", async () => {
    const x = await finished({ remote: true, files: { "src/auth/login.js": "exports.x = 1;\n", ".software-factory/prompts/coder.md": "Be careful.\n" } });
    const states: string[] = [];
    const channel: ApprovalChannel = { request: async () => (states.push("asked"), person("ayesh")) };
    const s = { channel };
    const orig = x.client.create;
    x.client.create = async (r) => (states.push(x.run().state), orig(r));
    const out = await ship(x, s.channel);
    expect(out).toMatchObject({ status: "pr_opened", risk: "high" });
    expect(out).not.toHaveProperty("action");
    expect(states).not.toContain("asked");
    expect(states).not.toContain("awaiting_human");
    expect(x.run().state).toBe("done");
    expect(approvals(x)).toEqual([]);
    expect(x.log.read().filter((e) => e.gate === "ship")).toEqual([]);
    expect(x.calls[0]!.body).toContain("**Effective risk:** high");
    expect(x.calls[0]!.body.toLowerCase()).toContain("prompt");
  });

  // scenario: pull-request-opens-without-a-human-approval/risk-stays-visible
  it("records a risk event with the declared, computed and effective risk, and no action", async () => {
    const x = await finished({ remote: true });
    await ship({ ...x, plan: { ...x.plan, risk: "high" as const } }, never().channel);
    const events = x.log.read().filter((e) => e.type === "risk");
    expect(events).toHaveLength(1);
    const data = events[0]!.data!;
    const flat = JSON.stringify(data);
    expect(flat).toContain("high"); // declared and effective
    expect(flat).toContain("low"); // computed
    expect(Object.keys(data)).not.toContain("action");
    expect(x.calls[0]!.body).toContain("**Effective risk:** high");
  });

  // scenario: pull-request-opens-without-a-human-approval/risk-stays-visible
  it("applies the stricter of declared and computed risk", async () => {
    const x = await finished({ remote: true });
    const out = await ship({ ...x, plan: { ...x.plan, risk: "high" as const } }, never().channel);
    expect(out).toMatchObject({ status: "pr_opened", risk: "high" });
  });

  // scenario: every-plan-needs-a-human/low-risk-plan, only-named-humans-approve/agent-claims-approval, pull-request-opens-without-a-human-approval/low-risk-change
  it("still asks a human about a low-risk plan whose text claims approval, then ships without asking again", async () => {
    const f = await planFixture();
    const s = scripted(person("ayesh"));
    await planGate({ store: f.store, runId: f.runId, workspace: f.ws, change: f.change, channel: s.channel, log: newLog() });
    expect(s.seen.map((r) => r.kind)).toEqual(["plan"]);
    expect(f.run().approval).toMatchObject({ approvedBy: "ayesh" });
    const x = await finished({ remote: true });
    const after = never();
    expect((await ship(x, after.channel)).status).toBe("pr_opened");
    expect(after.seen).toHaveLength(0);
  });

  // scenario: final-checks-before-asking/final-branch-is-red
  it("re-runs the pinned commands and blocks in awaiting_human with no pull request when the final branch is red", async () => {
    const x = await finished({ remote: true, failing: true });
    const s = never();
    const out = await ship(x, s.channel);
    expect(out.status).toBe("blocked");
    expect(s.seen).toHaveLength(0);
    expect(x.calls).toHaveLength(0);
    expect(x.run()).toMatchObject({ state: "awaiting_human", resumeTo: "building" });
  });

  it("records the branch fingerprint when it blocks, and refuses to approve a branch that has not changed", async () => {
    const x = await finished({ remote: true, failing: true });
    const log = new EventLog(runFiles(x.store, x.runId).events, x.runId, { factory: "0.0.0" });
    expect((await ship(x, never().channel, { log })).status).toBe("blocked");
    const event = log.read().filter((e) => e.gate === "final-traceability").at(-1)!;
    expect(event.data?.fingerprint).toEqual(expect.any(String));
    const run = x.run();
    expect(await unchangedSinceBlocked({ store: x.store }, run)).toBe(true);
    writeFileSync(join(x.ws.path, "fix.txt"), "a fix\n");
    expect(await unchangedSinceBlocked({ store: x.store }, run)).toBe(false);
    await sh(x.ws.path, ["add", "-A"]);
    await sh(x.ws.path, ["commit", "-qm", "fix"]);
    expect(await unchangedSinceBlocked({ store: x.store }, run)).toBe(false);
  });

  it("records scenarios that only tests the run did not change cover", async () => {
    const x = await finished({ remote: true });
    const log = new EventLog(runFiles(x.store, x.runId).events, x.runId, { factory: "0.0.0" });
    const head = await sh(x.ws.path, ["rev-parse", "HEAD"]);
    expect((await ship(x, never().channel, { log, workspace: { ...x.ws, baseCommit: head } })).status).toBe("pr_opened");
    const event = log.read().filter((e) => e.gate === "final-traceability").at(-1)!;
    expect(event.ok).toBe(true);
    expect(String(event.data?.existingOnly)).toContain("truncate-by-words/invalid-limit");
  });

  it("does not refuse approval when the last final check passed", async () => {
    const x = await finished({ remote: true });
    const log = new EventLog(runFiles(x.store, x.runId).events, x.runId, { factory: "0.0.0" });
    expect((await ship(x, never().channel, { log })).status).toBe("pr_opened");
    expect(await unchangedSinceBlocked({ store: x.store }, x.run())).toBe(false);
  });

  // scenario: final-checks-before-asking/final-traceability-fails
  it("blocks when a plan scenario has no test, opening nothing", async () => {
    const x = await finished({ remote: true });
    writeFileSync(join(x.ws.path, "test/all.test.js"), TEST.replace(", truncate-by-words/invalid-limit", ""));
    await sh(x.ws.path, ["commit", "-qam", "drop a claim"]);
    const out = await ship(x, never().channel);
    expect(out).toMatchObject({ status: "blocked" });
    expect(out.status === "blocked" && out.problems.join(" ")).toContain("truncate-by-words/invalid-limit");
    expect(x.calls).toHaveLength(0);
    expect(x.run()).toMatchObject({ state: "awaiting_human" });
  });

  it("counts retries and reviewer concerns from the run, not from agents", async () => {
    const x = await finished({ remote: true, attempts: 3 }); // 2 retries per task, 3 tasks: 6 -> medium
    const s = never();
    expect(await ship(x, s.channel)).toMatchObject({ status: "pr_opened", risk: "medium" });
    expect(s.seen).toHaveLength(0);
    const log = newLog();
    log.append({ type: "task.done", data: { concerns: "a | b" } });
    log.append({ type: "task.done", data: { concerns: "" } });
    expect(countReviewerConcerns(log)).toBe(2);
  });

  // scenario: pull-request-on-ship/no-remote
  it("leaves the branch in place and finishes when there is no remote", async () => {
    const x = await finished({});
    const s = never();
    const out = await ship(x, s.channel);
    expect(out.status).toBe("no_remote");
    expect(out).not.toHaveProperty("action");
    expect(s.seen).toHaveLength(0);
    expect(x.calls).toHaveLength(0);
    expect(x.run().state).toBe("done");
  });

  it("only ships a building run whose tasks are all done", async () => {
    const x = await finished({});
    x.store.save({ ...x.run(), tasks: x.run().tasks.map((t, i) => (i === 0 ? { ...t, status: "pending" as const } : t)) });
    await expect(ship(x, never().channel)).rejects.toThrow(/tasks are not done: 1.1/);
  });
});
