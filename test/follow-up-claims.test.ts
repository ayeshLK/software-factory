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

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { main } from "../src/cli.js";
import type { StepRequest } from "../src/harness/types.js";
import { coreLayer } from "../src/prompts/core.js";
import { startFollowUp } from "../src/run/follow-up.js";
import { RunStore } from "../src/run/store.js";
import { EventLog } from "../src/trace/log.js";
import { runFiles } from "../src/trace/paths.js";
import { factoryDir } from "../src/workspace/git.js";
import { world } from "./support/e2e.js";
import { sh } from "./support/git.js";

// These markers belong to test files generated in the throwaway repository.
const fixtureClaim = (id: string) => `// scenario: ${id}\n`;

it.each([
  { label: "keeps an archived claim", added: "", state: "done", removed: false },
  { label: "restores a claim the run's base had", added: "", state: "done", removed: true },
  { label: "rejects an invented claim", added: fixtureClaim("invented/new-claim"), state: "awaiting_human", removed: false },
])("scenario: fixes-go-through-the-coder-reviewer-loop/request-about-a-test - $label", async ({ added, state, removed }) => {
  const w = await world();
  const env = w.env();
  expect(await main(["run", "add a slugify helper"], env)).toBe(0);
  const initialCoderCalls = w.calls.code;
  const store = new RunStore(join(await factoryDir(w.repo), "runs"));
  const id = store.list().at(-1)!;
  const { path, branch } = store.load(id).workspace!;
  const file = join(path, "test/t1.test.js");
  const archivedClaim = fixtureClaim("archived-requirement/archived-scenario");
  const baseline = archivedClaim + readFileSync(file, "utf8");
  writeFileSync(file, baseline);
  await sh(path, ["add", "test/t1.test.js"]);
  await sh(path, ["commit", "-qm", "Preserve coverage from an older plan"]);
  if (removed) {
    // The run started from a commit that had the claim, and the pull request has since dropped it.
    const run = store.load(id);
    store.save({ ...run, workspace: { ...run.workspace!, baseCommit: await sh(path, ["rev-parse", "HEAD"]) } });
    writeFileSync(file, baseline.replace(archivedClaim, ""));
    await sh(path, ["commit", "-qam", "Drop the claim"]);
  }
  await sh(path, ["push", "origin", branch]);
  const before = await sh(path, ["rev-parse", "HEAD"]);
  const log = new EventLog(runFiles(store, id).events, id, { factory: "0.0.0" });

  const commentId = "IC_test";
  const changed = baseline + "// f1 returns one\n" + added;
  const claude = {
    ...env.adapters!.claude,
    run: async (req: StepRequest) => {
      let output: string;
      if (req.system.includes(coreLayer("reviewer.triage"))) {
        output = JSON.stringify({ comments: [{ id: commentId, decision: "fix", kind: "test", request: "Explain what f1 returns in the test." }] });
      } else if (req.privilege === "read-only") {
        output = JSON.stringify({ approve: true });
      } else {
        writeFileSync(file, changed);
        output = "Test updated";
      }
      return {
        ok: true, output, exitCode: 0, timedOut: false,
        sessionRef: { harness: "claude", sessionId: "follow-up" }, costUsd: null, durationMs: 1, harnessVersion: "stub-1",
      } as const;
    },
  };
  const prClient = {
    ...env.prClient!,
    facts: async () => ({
      state: "open" as const, mergeable: "mergeable" as const, threads: [], reviews: [],
      comments: [{ id: commentId, body: "Can you explain this test?", url: "https://example.test/comment", createdAt: "2026-01-01T00:00:00Z", author: { login: "reviewer", bot: false } }],
    }),
  };

  startFollowUp(store, id, { maxRounds: 3, log });
  expect(await main(["resume", id], { ...env, adapters: { ...env.adapters!, claude }, prClient })).toBe(0);
  const after = store.load(id);
  expect(after.state).toBe(state);
  if (added) {
    expect(after.reason).toContain("invented/new-claim");
    expect(await sh(path, ["rev-parse", "HEAD"])).toBe(before);
  } else {
    expect(await sh(path, ["show", "HEAD:test/t1.test.js"])).toBe(changed.trim());
  }
  expect(w.calls.code).toBe(initialCoderCalls);
});
