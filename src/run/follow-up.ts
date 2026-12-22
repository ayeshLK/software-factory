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

import type { Run } from "../schemas/run.js";
import type { EventLog } from "../trace/log.js";
import { workedMs } from "./budgets.js";
import { lockRun } from "./lock.js";
import { transition } from "./state.js";
import type { RunStore } from "./store.js";

export function startFollowUp(
  store: RunStore,
  runId: string,
  { maxRounds, log, now = new Date() }: { maxRounds: number; log: EventLog; now?: Date },
): Run {
  const lock = lockRun(store, runId);
  try {
    const run = store.load(runId);
    if (run.state !== "done" || !run.pullRequestUrl) {
      throw new Error(`run ${runId} must be done with a pull request to start a follow-up round`);
    }
    const rounds = run.followUp?.rounds ?? 0;
    const limited = rounds >= maxRounds;
    const stoppedAt = new Date(run.updatedAt);

    // Only follow-up can reopen a done run. Time between rounds does not count as work.
    const reopened: Run = {
      ...run,
      state: "building",
      reason: undefined,
      resumeTo: undefined,
      waitedMs: run.waitedMs + Math.max(0, now.getTime() - stoppedAt.getTime()),
      waitingSince: undefined,
      callsBaseline: run.calls,
      workedBaselineMs: workedMs(run, stoppedAt),
      followUp: {
        ...run.followUp,
        rounds: limited ? rounds : rounds + 1,
        active: { stage: "sync", attempts: 0, ...(limited ? { roundLimit: true } : {}) },
      },
    };

    if (limited) {
      return store.save(transition(reopened, "awaiting_human", now, {
        reason: `follow-up round limit reached (${maxRounds})`,
        resumeTo: "building",
      }));
    }

    const started = store.save(reopened);
    log.append({ type: "follow-up.start", data: { round: rounds + 1 } });
    return started;
  } finally {
    lock.release();
  }
}

/** Continue a waiting round with fresh budgets, renewing the round allowance only when it was spent. */
export function approveFollowUp(run: Run, now: Date): Run {
  const followUp = run.followUp;
  if (run.state !== "awaiting_human" || !run.resumeTo || !followUp?.active) {
    throw new Error(`run ${run.id} has no follow-up round waiting for approval`);
  }
  return {
    ...transition(run, run.resumeTo, now),
    callsBaseline: run.calls,
    workedBaselineMs: workedMs(run, now),
    followUp: {
      ...followUp,
      rounds: followUp.active.roundLimit ? 1 : followUp.rounds,
      active: { ...followUp.active, attempts: 0, roundLimit: undefined },
    },
  };
}
