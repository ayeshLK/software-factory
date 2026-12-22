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

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { runWorkItem } from "../src/pipeline/loop.js";
import { BudgetsSchema } from "../src/schemas/config.js";
import { agents, GOOD_IMPL, GOOD_TEST, setup, write } from "./support/pipeline.js";

it("scenario: stopping-and-restarting-the-watcher-loses-nothing/stopped-during-a-round - restores acceptance tests changed by an aborted coder", async () => {
  const t = await setup();
  const stop = new AbortController();
  const onSuccess = vi.fn();
  const testPath = "test/slugify.test.js";
  const a = agents({
    verify: (_n, ws) => write(ws, testPath, GOOD_TEST),
    code: (_n, ws) => {
      write(ws, "slug.js", GOOD_IMPL);
      write(ws, testPath, "// weakened test");
      stop.abort();
    },
    failStep: "code",
  });

  await expect(runWorkItem({
    store: t.store, runId: t.runId, workspace: t.ws, log: t.log,
    coder: a.coder, reviewer: a.reviewer, budgets: BudgetsSchema.parse({}),
    signal: stop.signal,
  }, {
    id: "1.1", plan: t.plan, testsFirst: true, claimsRequired: true,
    prompts: {
      verify: () => "PHASE: VERIFY",
      code: () => "PHASE: CODE",
      review: () => "PHASE: REVIEW",
      supersede: () => "PHASE: SUPERSEDE",
    },
    onSuccess,
  })).rejects.toThrow(expect.objectContaining({ name: "AbortError" }));

  expect(readFileSync(join(t.ws.path, testPath), "utf8")).toBe(GOOD_TEST);
  expect(a.counts).toEqual({ verify: 1, code: 1, review: 0 });
  expect(onSuccess).not.toHaveBeenCalled();
});
