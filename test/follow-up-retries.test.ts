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

import { expect, it, vi } from "vitest";
import { runWorkItem } from "../src/pipeline/loop.js";
import { approveFollowUp, startFollowUp } from "../src/run/follow-up.js";
import { BudgetsSchema } from "../src/schemas/config.js";
import { agents, setup } from "./support/pipeline.js";

it("scenario: rounds-are-limited-and-budgeted/budget-exhausted-in-a-round - retries use the round's allowance", async () => {
  const { store, runId, ws, log, plan } = await setup();
  const run = store.load(runId);
  const tasks = run.tasks.map((task) => ({ ...task, status: "done" as const }));
  const pullRequestUrl = "https://example.test/pr/1";
  store.save({ ...run, state: "done", tasks, pullRequestUrl });
  const started = startFollowUp(store, runId, { maxRounds: 3, log });
  store.save({ ...started, followUp: { rounds: 1, active: { stage: "build", attempts: 0 } } });

  const { coder, reviewer, counts } = agents({ failStep: "code" });
  const onSuccess = vi.fn();
  const outcome = await runWorkItem({
    store, runId, workspace: ws, log, coder, reviewer,
    budgets: BudgetsSchema.parse({ maxRetriesPerTask: 1 }),
  }, {
    id: "round-1", plan, testsFirst: false, claimsRequired: false,
    prompts: {
      verify: () => "PHASE: VERIFY",
      code: () => "PHASE: CODE",
      review: () => "PHASE: REVIEW",
      supersede: () => "PHASE: SUPERSEDE",
    },
    onSuccess,
  });

  expect(outcome).toMatchObject({ status: "escalated", attempts: 2 });
  expect(counts).toEqual({ verify: 0, code: 2, review: 0 });
  expect(onSuccess).not.toHaveBeenCalled();
  const waiting = store.load(runId);
  expect(waiting).toMatchObject({ state: "awaiting_human", tasks, pullRequestUrl });
  expect(approveFollowUp(waiting, new Date())).toMatchObject({
    state: "building", callsBaseline: waiting.calls, tasks,
    followUp: { rounds: 1, active: { stage: "build", attempts: 0 } },
  });
});
