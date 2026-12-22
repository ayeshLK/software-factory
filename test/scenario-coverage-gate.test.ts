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

// The plan's coverage rules at the two approval points, and that an approved plan is not judged by them again.

import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ApprovalChannel, ApprovalDecision, ApprovalRequest } from "../src/approval/channel.js";
import { planGate } from "../src/approval/plan-gate.js";
import { main } from "../src/cli.js";
import { planContentHash } from "../src/planning/format.js";
import { changeDir } from "../src/planning/planner.js";
import { RunStore } from "../src/run/store.js";
import { EventLog } from "../src/trace/log.js";
import { approvePlan } from "../src/verify/approval.js";
import { factoryDir } from "../src/workspace/git.js";
import { world } from "./support/e2e.js";
import { sh } from "./support/git.js";
import { planFixture, type Fixture } from "./support/workspace.js";

const newLog = () => new EventLog(join(mkdtempSync(join(tmpdir(), "alog-")), "e.jsonl"), "run1", { factory: "0.0.0" });
const person: ApprovalDecision = { approved: true, by: "ayesh", at: "2026-01-01T00:00:00Z" };

const tasksOf = (f: Fixture) => join(changeDir(f.ws.path, f.change), "tasks.md");
const rewrite = (file: string, from: string | RegExp, to: string) => writeFileSync(file, readFileSync(file, "utf8").replace(from, to));

/** A channel that approves once, after `before` has had its say, and records what it was asked. */
function approver(before: () => void = () => {}) {
  const seen: ApprovalRequest[] = [];
  const channel: ApprovalChannel = {
    request: async (r) => {
      seen.push(r);
      before();
      return person;
    },
  };
  return { channel, seen };
}

const gate = (f: Fixture, channel: ApprovalChannel) =>
  planGate({ store: f.store, runId: f.runId, workspace: f.ws, change: f.change, channel, log: newLog() });

describe("scenario coverage at plan approval", () => {
  // scenario: plan-approval-re-checks-scenario-coverage/uncovered-plan-reaches-the-gate
  it("asks nobody about a plan with an uncovered scenario, and names the scenario", async () => {
    const f = await planFixture();
    rewrite(tasksOf(f), "(covers: slugify-text)", "(covers: slugify-text/punctuation-and-case)");
    const a = approver();
    await expect(gate(f, a.channel)).rejects.toThrow("slugify-text/surrounding-separators");
    expect(a.seen).toEqual([]);
    expect(f.run().state).toBe("awaiting_plan_approval");
    expect(f.run().approval).toBeUndefined();
  });

  // scenario: plan-approval-re-checks-scenario-coverage/edit-removes-an-owner
  it("fails approval when the person's edit at the gate leaves a scenario without an owner", async () => {
    const f = await planFixture();
    const a = approver(() => rewrite(tasksOf(f), " (covers: truncate-by-words)", ""));
    await expect(gate(f, a.channel)).rejects.toThrow("truncate-by-words/invalid-limit");
    expect(a.seen).toHaveLength(1); // the plan was fine when it was shown
    expect(f.run().state).toBe("awaiting_plan_approval");
    expect(f.run().approval).toBeUndefined();
  });

  // scenario: plan-approval-re-checks-scenario-coverage/edit-removes-an-owner
  it("re-checks the files as they stand, and commits nothing when a scenario lost its owner", async () => {
    const f = await planFixture();
    rewrite(tasksOf(f), " (covers: truncate-by-words)", "");
    const head = await sh(f.ws.path, ["rev-parse", "HEAD"]);
    await expect(approvePlan(f.store, f.runId, f.ws, f.change, { approvedBy: "a" })).rejects.toThrow("truncate-by-words/text-longer-than-the-limit");
    expect(f.run().state).toBe("awaiting_plan_approval");
    expect(f.run().approval).toBeUndefined();
    expect(await sh(f.ws.path, ["rev-parse", "HEAD"])).toBe(head);
  });
});

describe("a plan approved before scenario coverage was required", () => {
  // scenario: approved-plans-are-not-re-judged-for-coverage/run-approved-before-the-marker-existed
  it("is refused at approval now, but a run already building on it continues", async () => {
    const unmark = (file: string) => rewrite(file, / \(covers: [^)]*\)/g, "");
    const fresh = await planFixture();
    unmark(tasksOf(fresh));
    await expect(approvePlan(fresh.store, fresh.runId, fresh.ws, fresh.change, { approvedBy: "a" })).rejects.toThrow("slugify-text/punctuation-and-case");

    // A run that stops as its first task starts, so it is left building on an approved plan.
    const w = await world();
    const claude = w.env().adapters!.claude;
    const original = claude.run.bind(claude);
    let interrupted = false;
    claude.run = async (req) => {
      if (!interrupted && req.prompt.startsWith("PHASE: VERIFY")) {
        interrupted = true;
        throw new Error("interrupted");
      }
      return original(req);
    };
    await main(["run", "add a slugify helper"], w.env()).catch(() => 1);
    const store = new RunStore(join(await factoryDir(w.repo), "runs"));
    const id = store.list().at(-1)!;
    const run = store.load(id);
    expect(run.state).toBe("building");

    // Put the run into the shape an older factory would have left: the approved plan has no markers.
    const dir = changeDir(run.workspace!.path, run.change!);
    unmark(join(dir, "tasks.md"));
    await sh(run.workspace!.path, ["commit", "-qm", "plan without markers", "--", join(dir, "tasks.md")]);
    store.save({ ...run, approval: { ...run.approval!, contentHash: planContentHash(dir) } });
    expect(w.calls.code).toBe(0);

    expect(await main(["resume", id], w.env())).toBe(0);
    expect(w.calls.code).toBeGreaterThan(0);
    expect(store.load(id).state).toBe("done");
  });
});
