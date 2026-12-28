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

import type { FollowUpRequest } from "../run/triage.js";
import type { Plan } from "../schemas/plan.js";
import { commitIfDirty, git } from "../workspace/git.js";
import { runWorkItem, type TaskOutcome, type WorkItemInput } from "./loop.js";
import { fixTestsPrompt, judgePrompt, planContext, testRequestPrompt } from "./prompts.js";

export function buildFollowUp(input: WorkItemInput, plan: Plan, requests: readonly FollowUpRequest[]): Promise<TaskOutcome> {
  const testsFirst = requests.some(({ kind }) => kind === "behavior");
  const editTests = requests.some(({ kind }) => kind === "test");
  const context = planContext(plan);
  const restatements = JSON.stringify(requests, null, 2);
  const feedbackSection = (feedback?: string) => feedback ? `\n\nFEEDBACK FROM THE LAST ATTEMPT:\n${feedback}` : "";

  return runWorkItem(input, {
    id: "follow-up",
    plan,
    testsFirst,
    editTests,
    skipCoder: requests.every(({ kind }) => kind === "test"),
    claimsRequired: false,
    // The approved scenarios count too: a test that is corrected may also check behavior the round must keep.
    specText: new Map([
      ...plan.requirements.flatMap((r) => r.scenarios.map((s): [string, string] => [s.id, `${r.text}\n${s.name}\nWHEN ${s.when}\nTHEN ${s.then}`])),
      ...requests.map((r): [string, string] => [r.request, r.request]),
    ]),
    testRefs: requests.map((r) => r.request),
    prompts: {
      judge: (diff, failure) => `${judgePrompt(plan, undefined, diff, failure)}\n\nRESTATED REQUESTS:\n${restatements}`,
      fixTests: (note, files, by) => fixTestsPrompt(`PHASE: VERIFY\n${context}\n\nRESTATED REQUESTS:\n${restatements}`, note, files, by),
      addTests: (asked, files, feedback) => testRequestPrompt(`PHASE: VERIFY\n${context}\n\nRESTATED REQUESTS:\n${restatements}${feedbackSection(feedback)}`, asked, files),
      verify: (feedback) => `PHASE: VERIFY\n${context}\n\nFor behavior requests, write a failing acceptance test. For test requests, make the requested test edits. Leave other requests to the coder.\nRESTATED REQUESTS:\n${restatements}${feedbackSection(feedback)}`,
      code: (files, feedback) => `PHASE: CODE\n${context}\n\nImplement behavior and other requests. The tester handles requests about existing tests.\nRESTATED REQUESTS:\n${restatements}\n\nPROTECTED ACCEPTANCE TESTS (do not modify): ${files.join(", ")}${feedbackSection(feedback)}`,
      review: (diff) => `PHASE: REVIEW\n${context}\n\nRESTATED REQUESTS:\n${restatements}\n\nDIFF:\n${diff}`,
      supersede: (paths) => `PHASE: SUPERSEDE\n${context}\n\nRESTATED REQUESTS:\n${restatements}\n\nDecide whether these existing tests check behavior the requested change supersedes: ${paths.join(", ")}. Preserve coverage for behavior the approved plan keeps. Change nothing else.`,
    },
    onSuccess: async ({ concerns, attempts }) => {
      await commitIfDirty(input.workspace, "Follow up on pull request review");
      const commit = await git(input.workspace.path, ["rev-parse", "HEAD"]);
      const run = input.store.load(input.runId);
      const followUp = run.followUp;
      if (followUp?.active) {
        const reviewConcerns = [...new Set([...(followUp.active.reviewConcerns ?? []), ...concerns])];
        input.store.save({
          ...run,
          followUp: { ...followUp, active: { ...followUp.active, reviewConcerns, buildRetries: attempts - 1 } },
        });
      }
      return commit;
    },
  });
}
