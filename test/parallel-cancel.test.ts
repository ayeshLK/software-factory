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

import { describe, expect, it, vi } from "vitest";
import type { HarnessAdapter, StepRequest, StepResult } from "../src/harness/types.js";
import { runTask } from "../src/pipeline/task.js";
import type * as privilege from "../src/roles/privilege.js";
import { BudgetsSchema } from "../src/schemas/config.js";
import { runFiles } from "../src/trace/paths.js";
import { APPROVE, GOOD_TEST, setup, write } from "./support/pipeline.js";

// The coder reads its worktree before its step starts. Holding that back until the tester's cancel fires makes the order
// certain that a loaded machine produces by chance. The first read, at the start of the task, is let through.
const held = vi.hoisted(() => ({ path: "", reads: 0, release: () => {}, cancelled: Promise.resolve() }));
vi.mock("../src/roles/privilege.js", async (original) => {
  const real = await original<typeof privilege>();
  return {
    ...real,
    snapshot: async (cwd: string) => {
      if (cwd === held.path && ++held.reads > 1) await held.cancelled;
      return real.snapshot(cwd);
    },
  };
});

async function giveUpBeforeTheCoderStarts(testSource: string) {
  const t = await setup();
  held.path = t.ws.path;
  held.reads = 0;
  held.cancelled = new Promise((resolve) => (held.release = resolve));
  let coderSteps = 0;
  const adapter = (name: "claude" | "codex"): HarnessAdapter => ({
    name,
    version: async () => "stub",
    canDenyRead: async () => true,
    run: async (req: StepRequest): Promise<StepResult> => {
      if (req.role === "coder") coderSteps++;
      else if (req.prompt.startsWith("PHASE: VERIFY")) {
        req.signal!.addEventListener("abort", () => held.release(), { once: true });
        write(req.cwd, "test/slug.test.js", testSource);
      }
      const output = req.role === "reviewer" && !req.prompt.startsWith("PHASE: VERIFY") ? APPROVE : "";
      return { ok: true, output, exitCode: 0, timedOut: false, sessionRef: null, costUsd: 0, durationMs: 1, harnessVersion: "stub" };
    },
  });
  const outcome = await runTask({
    store: t.store, runId: t.runId, workspace: t.ws, plan: t.plan,
    task: { ...t.plan.tasks[0]!, interface: [{ path: "slug.js", exports: ["slugify"] }] },
    coder: { adapter: adapter("codex"), model: "m" }, reviewer: { adapter: adapter("claude"), model: "m" },
    budgets: BudgetsSchema.parse({ maxRetriesPerTask: 0 }), log: t.log, evidenceDir: runFiles(t.store, t.runId).evidence,
  }).then((o) => ({ status: o.status as string, error: undefined as unknown }), (error: unknown) => ({ status: undefined, error }));
  return { ...outcome, coderSteps, run: t.store.load(t.runId), events: t.log.read() };
}

describe("a tester that gives up before the coder's step has started", () => {
  // scenario: the-coder-s-last-reply-is-kept-when-a-run-stops/coder-step-cancelled
  it("escalates with the tester's reason, not with the factory's own cancel", async () => {
    const r = await giveUpBeforeTheCoderStarts("// claims no scenario\n");
    expect(r.error).toBeUndefined();
    expect(r.coderSteps).toBe(0);
    expect(r.status).toBe("escalated");
    expect(r.events.some((e) => e.type === "escalated")).toBe(true);
    expect(r.run.reason).toContain("acceptance-tests-valid");
  }, 30_000);

  it("stops for a person when the red check finds a broken environment", async () => {
    const r = await giveUpBeforeTheCoderStarts(GOOD_TEST.replace(`require("../slug.js")`, `require("left-pad-that-does-not-exist")`));
    expect(r.error).toBeUndefined();
    expect(r.status).toBe("stopped");
    expect(r.coderSteps).toBe(0);
    expect(r.run.state).toBe("awaiting_human");
    expect(r.run.reason).toContain("broken environment");
  }, 30_000);
});
