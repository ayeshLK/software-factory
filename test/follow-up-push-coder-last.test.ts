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

// The coder's last step of a follow-up round is kept and shown when the push phase stops for a person: a failed final
// check, a branch that cannot be brought up to date, or a branch whose remote history was rewritten. The reply is cleaned and redacted before it is stored, and
// run.json and the trace never hold its text. The coder is a stand-in whose reply is known.

import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { main } from "../src/cli.js";
import type { StepRequest } from "../src/harness/types.js";
import { coreLayer } from "../src/prompts/core.js";
import { startFollowUp } from "../src/run/follow-up.js";
import { RunStore } from "../src/run/store.js";
import { EventLog } from "../src/trace/log.js";
import { runFiles } from "../src/trace/paths.js";
import { factoryDir } from "../src/workspace/git.js";
import { world } from "./support/e2e.js";
import { put, sh } from "./support/git.js";

const LABEL = "the coder's own claim, not checked by the factory";
const FILE = "follow-up-coder-last.txt";
const claimLine = `${LABEL} (evidence/${FILE}):`;

/**
 * A follow-up round whose coder replies with `reply` and whose push phase is then disturbed by `duringCode`
 * (a person's change to the branch, or a change to the scenario claims). Returns the run and what `resume` printed.
 */
async function pushRound(reply: string, duringCode: (clone: string) => Promise<void>, afterReview?: (store: RunStore, id: string) => void) {
  const w = await world();
  await sh(w.repo, ["push", "-q", "origin", "main"]);
  expect(await main(["run", "add a slugify helper"], w.env())).toBe(0);
  const store = new RunStore(join(await factoryDir(w.repo), "runs"));
  const id = store.list().at(-1)!;
  const { path, branch } = store.load(id).workspace!;
  const log = new EventLog(runFiles(store, id).events, id, { factory: "0.0.0" });
  const clone = mkdtempSync(join(tmpdir(), "sf-push-coder-last-"));
  await sh(clone, ["clone", "-q", "--branch", branch, w.bare, "."]);
  await sh(clone, ["config", "user.email", "person@example.test"]);
  await sh(clone, ["config", "user.name", "Person"]);
  const push = () => sh(clone, ["push", "-q", "origin", branch]);

  const env = w.env();
  const adapters = env.adapters!;
  const comment = {
    id: "IC_one", body: "Please rename the helper.", url: "https://example.test/pr/1#comment-IC_one",
    createdAt: "2026-01-01T00:00:00Z", author: { login: "someone", bot: false },
  };
  const cli = (command: string) => main([command, id], w.env({
    adapters: {
      claude: {
        ...adapters.claude,
        run: async (req: StepRequest) => {
          const result = await adapters.claude.run(req);
          if (!req.system.includes(coreLayer("reviewer.triage"))) {
            afterReview?.(store, id);
            return result;
          }
          return {
            ...result,
            output: JSON.stringify({
              comments: [{ id: comment.id, decision: "fix", kind: "other", request: "Rename the helper.", explanation: "asked for" }],
            }),
          };
        },
      },
      codex: {
        ...adapters.codex,
        run: async (req: StepRequest) => {
          // The coder changes the helper, so the round has something to push and its push phase runs.
          const original = readFileSync(join(req.cwd, "lib.js"), "utf8");
          put(req.cwd, "lib.js", original.replace("exports.f1 = () => 1;", "const firstValue = () => 1;\nexports.f1 = firstValue;"));
          await duringCode(clone);
          await push();
          return {
            ok: true, output: reply, exitCode: 0, timedOut: false, durationMs: 1,
            sessionRef: { harness: "codex", sessionId: "follow-up" }, costUsd: null, harnessVersion: "stub-1",
          };
        },
      },
    },
    prClient: {
      ...env.prClient!,
      facts: async () => ({ state: "open", mergeable: "mergeable", threads: [], reviews: [], comments: [comment] }),
    },
  }));

  startFollowUp(store, id, { maxRounds: 3, log });
  w.clearOutput();
  expect(await cli("resume"), w.stderr()).toBe(0);
  return {
    w, store, id, clone, path, log, cli,
    out: w.stdout() + w.stderr(),
    run: () => store.load(id),
    dir: runFiles(store, id),
    /** The trace and the run file together: neither may hold the coder's text. */
    recorded: () => readFileSync(runFiles(store, id).events, "utf8") + readFileSync(join(runFiles(store, id).dir, "run.json"), "utf8"),
  };
}

async function statusOf(r: Awaited<ReturnType<typeof pushRound>>): Promise<string> {
  r.w.clearOutput();
  expect(await main(["status", r.id], r.w.env())).toBe(0);
  return r.w.stdout() + r.w.stderr();
}

describe("the push phase keeps the coder's last step when it stops for a person", () => {
  it("keeps and shows the reply when a final check fails", async () => {
    const r = await pushRound("PUSH-CHECK-REPLY\nsecond line", async (clone) => {
      const tests = (await sh(clone, ["ls-files", "test"])).split("\n");
      for (const test of tests) put(clone, test, readFileSync(join(clone, test), "utf8").replace(/^\/\/ scenario: .*\n/m, ""));
      await sh(clone, ["commit", "-qam", "Remove the scenario claims"]);
    });

    expect(r.run()).toMatchObject({ state: "awaiting_human", reason: expect.stringContaining("scenarios not claimed") });
    expect(readFileSync(join(r.dir.evidence, FILE), "utf8")).toContain("PUSH-CHECK-REPLY\nsecond line");
    const want = `${claimLine}\n  PUSH-CHECK-REPLY\n  second line`;
    expect(r.out).toContain(want);
    expect(await statusOf(r)).toContain(want);
    expect(r.recorded()).not.toContain("PUSH-CHECK-REPLY");
  });

  it("keeps and shows the reply when the branch cannot be brought up to date", async () => {
    const r = await pushRound("BRANCH-STOP-REPLY", async (clone) => {
      const original = readFileSync(join(clone, "lib.js"), "utf8");
      put(clone, "lib.js", original.replace("exports.f1 = () => 1;", "exports.f1 = function () { return 1; };"));
      await sh(clone, ["commit", "-qam", "Change the same helper"]);
    });

    expect(r.run()).toMatchObject({ state: "awaiting_human", reason: expect.stringContaining("could not merge") });
    const want = `${claimLine}\n  BRANCH-STOP-REPLY`;
    expect(r.out).toContain(want);
    expect(await statusOf(r)).toContain(want);
    expect(r.recorded()).not.toContain("BRANCH-STOP-REPLY");
  });

  it("cleans and redacts the kept reply before it is stored", async () => {
    const token = `ghp_${"a".repeat(36)}`;
    const r = await pushRound(`\u001b[32mkept words\u001b[0m and ${token}`, async (clone) => {
      const tests = (await sh(clone, ["ls-files", "test"])).split("\n");
      for (const test of tests) put(clone, test, readFileSync(join(clone, test), "utf8").replace(/^\/\/ scenario: .*\n/m, ""));
      await sh(clone, ["commit", "-qam", "Remove the scenario claims"]);
    });

    const kept = readFileSync(join(r.dir.evidence, FILE), "utf8");
    expect(kept).toContain("kept words");
    expect(kept).not.toContain("\u001b");
    expect(kept).not.toContain(token);
    expect(kept).toContain("[REDACTED]");
    expect(r.out).not.toContain(token);
    expect(await statusOf(r)).not.toContain(token);
    expect(existsSync(join(r.dir.evidence, FILE))).toBe(true);
  });

  it("does not revive the reply after a budget stop, at a later stop with no coder step", async () => {
    let spent = false;
    const r = await pushRound("BUDGET-DROPPED-REPLY", async (clone) => {
      // Makes the final checks fail once the push is tried again.
      const tests = (await sh(clone, ["ls-files", "test"])).split("\n");
      for (const test of tests) put(clone, test, readFileSync(join(clone, test), "utf8").replace(/^\/\/ scenario: .*\n/m, ""));
      await sh(clone, ["commit", "-qam", "Remove the scenario claims"]);
    }, (store, id) => {
      // The round's calls are used up once its work is reviewed, so the push stops on the budget.
      if (!spent) store.save({ ...store.load(id), calls: 1_000 });
      spent = true;
    });
    expect(r.run()).toMatchObject({ state: "awaiting_human", reason: expect.stringContaining("budget") });
    expect(await statusOf(r)).not.toContain(LABEL);
    expect(existsSync(join(r.dir.evidence, FILE))).toBe(false);

    r.w.clearOutput();
    expect(await r.cli("approve"), r.w.stderr()).toBe(0);
    expect(r.run()).toMatchObject({ state: "awaiting_human", reason: expect.stringContaining("scenarios not claimed") });
    const shown = r.w.stdout() + r.w.stderr() + (await statusOf(r));
    for (const text of ["BUDGET-DROPPED-REPLY", LABEL, FILE]) expect(shown).not.toContain(text);
  });

  it("keeps and shows the cleaned reply when the remote branch history is rewritten during the round", async () => {
    let rewritten = "";
    const reply = "\u001b[36mREWRITE-REPLY\u001b[0m\nsecond line";
    const r = await pushRound(reply, async (clone) => {
      // A person amends the branch's last commit and force-pushes it, so the remote history no longer contains the run's commits.
      await sh(clone, ["commit", "-q", "--amend", "-m", "reworded"]);
      await sh(clone, ["push", "-q", "--force", "origin", "HEAD"]);
      rewritten = await sh(clone, ["rev-parse", "HEAD"]);
    });

    expect(r.run()).toMatchObject({ state: "awaiting_human", reason: expect.stringMatching(/rewrit|force/i) });
    // The rewritten history is not forced over.
    expect(await sh(r.w.bare, ["rev-parse", `refs/heads/${r.run().workspace!.branch}`])).toBe(rewritten);
    const kept = readFileSync(join(r.dir.evidence, FILE), "utf8");
    expect(kept).toContain("REWRITE-REPLY\nsecond line");
    expect(kept).not.toContain("\u001b");
    const want = `${claimLine}\n  REWRITE-REPLY\n  second line`;
    expect(r.out).toContain(want);
    expect(await statusOf(r)).toContain(want);
    expect(r.recorded()).not.toContain("REWRITE-REPLY");
  });
});
