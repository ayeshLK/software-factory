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

import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { StepRequest } from "../src/harness/types.js";
import { runWorkItem } from "../src/pipeline/loop.js";
import { BudgetsSchema } from "../src/schemas/config.js";
import { runFiles } from "../src/trace/paths.js";
import { sh } from "./support/git.js";
import { agents, APPROVE, GOOD_IMPL, GOOD_TEST, setup, write } from "./support/pipeline.js";

type Setup = Awaited<ReturnType<typeof setup>>;
type Sessions = Parameters<typeof setup>[1];

/** The folder the plan names: `factory/snapshots` in the repository's common git directory. */
async function snapshotsPath(t: Setup): Promise<string> {
  const common = resolve(t.ws.path, await sh(t.ws.path, ["rev-parse", "--git-common-dir"]));
  return join(realpathSync(common), "factory", "snapshots");
}

/** A snapshots folder holding one snapshot, of this run or of another one. */
async function addSnapshot(t: Setup, runId: string): Promise<string> {
  const root = await snapshotsPath(t);
  mkdirSync(join(root, runId), { recursive: true, mode: 0o700 });
  writeFileSync(join(root, runId, "1.1-1.patch"), "", { mode: 0o600 });
  return root;
}

interface Options {
  canDenyRead?: boolean;
  retrySession?: Sessions;
}

/**
 * Build one task in sequence. The first review rejects, so the run has a tester step, two coder steps
 * and two reviewer steps. Every request the harnesses get is recorded.
 */
async function build(t: Setup, options: Options = {}) {
  const steps: StepRequest[] = [];
  const a = agents({
    verify: (_n, ws) => write(ws, "test/slug.test.js", GOOD_TEST),
    code: (_n, ws) => write(ws, "slug.js", GOOD_IMPL),
    review: (n) => (n === 1 ? JSON.stringify({ approve: false, comments: "please rename the helper", concerns: [] }) : APPROVE),
  });
  for (const { adapter } of [a.coder, a.reviewer]) {
    const run = adapter.run.bind(adapter);
    adapter.run = (req) => {
      steps.push({ ...req, denyRead: req.denyRead && [...req.denyRead] });
      return run(req);
    };
    if (options.canDenyRead !== false) adapter.canDenyRead = async () => true;
  }
  const outcome = await runWorkItem({
    store: t.store, runId: t.runId, workspace: t.ws, log: t.log,
    coder: a.coder, reviewer: a.reviewer, budgets: BudgetsSchema.parse({ maxRetriesPerTask: 2 }),
    retrySession: options.retrySession, evidenceDir: runFiles(t.store, t.runId).evidence,
  }, {
    id: "1.1", plan: t.plan, testsFirst: true, claimsRequired: true,
    prompts: {
      verify: () => "PHASE: VERIFY",
      code: () => "PHASE: CODE",
      review: () => "PHASE: REVIEW",
      supersede: () => "PHASE: SUPERSEDE",
    },
    // Returns the commit the task made, as the loop's contract asks. Nothing here reads it.
    onSuccess: async () => "0000000",
  });
  const boundaryEvents = () => t.log.read().filter((e) => e.gate === "snapshot-boundary");
  return { a, steps, outcome, boundaryEvents };
}

const roles = (steps: StepRequest[]) => [...new Set(steps.map((s) => s.role))].sort();

/** Every step of the build was denied the whole folder, and was told nothing of what is in it. */
function expectAllDenied(steps: StepRequest[], root: string): void {
  // the tester's step, two coder steps and two reviews
  expect(steps.map((s) => s.prompt.split("\n")[0]!.slice(0, 11)).sort()).toEqual(["PHASE: CODE", "PHASE: CODE", "PHASE: REVI", "PHASE: REVI", "PHASE: VERI"]);
  for (const step of steps) expect(step.denyRead ?? [], `${step.role} step`).toContain(root);
}

describe("agents are kept from snapshots", () => {
  // scenario: agents-are-kept-from-snapshots/retry-after-a-stop
  it("denies every step of a run that has a snapshot, and names it in no input", async () => {
    const t = await setup();
    const root = await addSnapshot(t, t.runId);

    const r = await build(t);

    expect(r.outcome.status).toBe("done");
    expect(r.a.counts).toEqual({ verify: 1, code: 2, review: 2 });
    expectAllDenied(r.steps, root);
    for (const step of r.steps) {
      expect(step.prompt).not.toContain("snapshots");
      expect(step.prompt).not.toContain(".patch");
    }
    expect(r.boundaryEvents()).toEqual([]);
  });

  // scenario: agents-are-kept-from-snapshots/another-run
  it("denies the whole folder to the steps of a run that has no snapshot of its own", async () => {
    const t = await setup();
    const root = await addSnapshot(t, "another-run");

    const r = await build(t);

    expect(r.outcome.status).toBe("done");
    expectAllDenied(r.steps, root);
    for (const step of r.steps) expect(step.denyRead).not.toContain(join(root, "another-run"));
  });

  // scenario: agents-are-kept-from-snapshots/session-not-resumed
  it("starts a new session with the denial although the coder's retry is set to resume", async () => {
    const t = await setup();
    const root = await addSnapshot(t, t.runId);

    const r = await build(t, { retrySession: { coder: "resume" } });

    expect(r.outcome.status).toBe("done");
    const coder = r.steps.filter((s) => s.role === "coder");
    expect(coder).toHaveLength(2);
    expect(coder[1]!.resumeSessionId).toBeUndefined();
    expect(coder[1]!.denyRead ?? []).toContain(root);
  });

  // scenario: agents-are-kept-from-snapshots/session-not-resumed
  it("starts a new session with the denial although the reviewer's retry is set to resume", async () => {
    const t = await setup();
    const root = await addSnapshot(t, t.runId);

    const r = await build(t, { retrySession: { reviewer: "resume" } });

    const reviews = r.steps.filter((s) => s.role === "reviewer");
    expect(reviews).toHaveLength(2);
    expect(reviews[1]!.resumeSessionId).toBeUndefined();
    expect(reviews[1]!.denyRead ?? []).toContain(root);
  });

  // scenario: agents-are-kept-from-snapshots/harness-cannot-deny-reads
  it("runs the steps without the denial and records that once for each role", async () => {
    const t = await setup();
    await addSnapshot(t, t.runId);

    const r = await build(t, { canDenyRead: false });

    expect(r.outcome.status).toBe("done");
    // Two coder and two reviewer steps, so "once for each role" differs from once for each step.
    expect(r.a.counts).toEqual({ verify: 1, code: 2, review: 2 });
    for (const step of r.steps) expect(step.denyRead, `${step.role} step`).toBeUndefined();
    const events = r.boundaryEvents();
    expect(roles(r.steps)).toContain("coder");
    expect(roles(r.steps)).toContain("reviewer");
    expect(events.map((e) => e.role).sort()).toEqual(roles(r.steps));
    for (const event of events) {
      expect(event).toMatchObject({ type: "gate", gate: "snapshot-boundary", ok: true, data: { mode: "unavailable" } });
    }
  });

  // scenario: agents-are-kept-from-snapshots/harness-cannot-deny-reads
  it("starts fresh sessions on retry without the denial, and still records it once for each role", async () => {
    const resume: Sessions = { coder: "resume", reviewer: "resume" };
    const retries = (steps: StepRequest[]) => ["coder", "reviewer"].map((role) => steps.filter((s) => s.role === role)[1]!);

    // Without a snapshots folder this setting resumes both retries, so a fresh session below is the folder's doing.
    const without = await build(await setup(), { canDenyRead: false, retrySession: resume });
    for (const step of retries(without.steps)) expect(step.resumeSessionId, `${step.role} retry`).toBeDefined();

    const t = await setup();
    await addSnapshot(t, t.runId);
    const r = await build(t, { canDenyRead: false, retrySession: resume });

    expect(r.outcome.status).toBe("done");
    expect(r.a.counts).toEqual({ verify: 1, code: 2, review: 2 });
    for (const step of retries(r.steps)) expect(step.resumeSessionId, `${step.role} retry`).toBeUndefined();
    for (const step of r.steps) expect(step.denyRead, `${step.role} step`).toBeUndefined();
    const events = r.boundaryEvents();
    expect(events.map((e) => e.role).sort()).toEqual(roles(r.steps));
    for (const event of events) {
      expect(event).toMatchObject({ type: "gate", gate: "snapshot-boundary", ok: true, data: { mode: "unavailable" } });
    }
  });

  // scenario: agents-are-kept-from-snapshots/no-snapshots
  it("adds no denied path without a snapshots folder, and denies it once there is one", async () => {
    const without = await setup();

    const r = await build(without, { retrySession: { coder: "resume" } });

    expect(r.outcome.status).toBe("done");
    expect(r.steps).toHaveLength(5);
    for (const step of r.steps) expect(step.denyRead ?? [], `${step.role} step`).toEqual([]);
    // Without the folder, a retry still resumes its session as before.
    expect(r.steps.filter((s) => s.role === "coder")[1]!.resumeSessionId).toBeDefined();
    expect(r.boundaryEvents()).toEqual([]);

    // The same build, with the folder, shows that its absence is what left the steps alone.
    const having = await setup();
    const root = await addSnapshot(having, having.runId);
    expectAllDenied((await build(having, { retrySession: { coder: "resume" } })).steps, root);
  });
});
