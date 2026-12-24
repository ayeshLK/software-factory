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

import type { DriveDeps } from "../orchestrator/drive.js";
import type { Run } from "../schemas/run.js";
import type { EventLog } from "../trace/log.js";
import { replyMarker } from "./comments.js";
import { transition } from "./state.js";
import { PullRequestReadError } from "../workspace/ship.js";
import { loadTriage } from "./triage.js";

const DECLINES = {
  "already-done": "Declined because the requested change is already in place.",
  incorrect: "Declined because the request is based on an incorrect premise.",
  "out-of-scope": "Declined because the request is outside the scope of this pull request.",
  preference: "Declined because the request is a matter of preference.",
  suspicious: "Declined because the request was flagged as suspicious.",
};

export async function replyToFollowUp(
  { store, prClient, repo, signal }: Pick<DriveDeps, "store" | "prClient" | "repo" | "signal">,
  run: Run,
  log: EventLog,
  clock: () => Date,
): Promise<Run> {
  const followUp = run.followUp!;
  const active = followUp.active!;
  const commit = active.pushedCommit;
  const url = run.pullRequestUrl!;
  const handled = new Set(followUp.handled);
  const replied = new Set(active.replied);
  const open = [...(followUp.open ?? [])];
  const pending = loadTriage(store, run.id).filter(({ id, decision }) => decision !== "none" && !replied.has(id));

  if (pending.length) {
    const facts = await prClient.facts(url, repo);
    if (facts.state === "unreadable") throw new PullRequestReadError(facts.reason);
    if (facts.state === "open") {
      const viewer = facts.viewerLogin?.toLowerCase();
      const ownPosts = [...facts.comments, ...facts.threads.flatMap(({ comments }) => comments)]
        .filter(({ author }) => viewer && author.login.toLowerCase() === viewer);
      for (const entry of pending) {
        signal?.throwIfAborted();
        const { id, decision } = entry;
        const thread = facts.threads.find(({ comments }) => comments.some((comment) => comment.id === id));
        let body = "A person will look at this request.";
        if (decision === "decline") body = DECLINES[entry.reason];
        if (decision === "fix" && commit) body = `Addressed in commit \`${commit}\`.`;
        const marker = replyMarker(id);
        const recovered = ownPosts.some((post) => post.body.includes(marker));
        if (!recovered) {
          const target = thread ? { kind: "thread" as const, threadId: thread.id } : { kind: "conversation" as const };
          await prClient.reply(url, target, `${body}\n\n${marker}`, repo);
        }
        log.append({ type: "follow-up.reply", data: { round: followUp.rounds, commentId: id, decision, recovered } });
        replied.add(id);
        handled.add(id);
        if (decision === "fix" && !commit) open.push({ commentId: id, url: entry.url });
        run = store.save({
          ...run,
          followUp: { ...followUp, handled: [...handled], open, active: { ...active, replied: [...replied] } },
        });
      }
    }
  }
  signal?.throwIfAborted();
  return store.save({ ...transition(run, "done", clock()), followUp: { ...run.followUp!, active: undefined } });
}
