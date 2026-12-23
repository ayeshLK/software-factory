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

// The end of a follow-up round: the factory-written replies, what the trace records, and that the pull request is
// left open. Rounds are entered with startFollowUp and driven by `resume`.

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { main } from "../src/cli.js";
import type { StepRequest, StepResult } from "../src/harness/types.js";
import { coreLayer, type PromptKey } from "../src/prompts/core.js";
import { replyMarker } from "../src/run/comments.js";
import { startFollowUp } from "../src/run/follow-up.js";
import { RunStore } from "../src/run/store.js";
import { EventLog } from "../src/trace/log.js";
import { runFiles } from "../src/trace/paths.js";
import { factoryDir } from "../src/workspace/git.js";
import type { PullRequestClient, PullRequestComment, PullRequestReplyTarget } from "../src/workspace/ship.js";
import { put, sh } from "./support/git.js";
import { CONFIG, world } from "./support/e2e.js";

const SELF = "factory-user";
const SENSITIVE = { ...CONFIG, risk: { sensitivePaths: ["secrets/**"] } };

const comment = (id: string, body = `Please look at this (${id}).`): PullRequestComment => ({
  id, body, url: `https://example.test/pr/1#comment-${id}`, createdAt: "2026-01-01T00:00:00Z", author: { login: "someone", bot: false },
});

type Reason = "already-done" | "incorrect" | "out-of-scope" | "preference" | "suspicious";
type Decision = { id: string } & (
  | { decision: "fix"; kind: "other"; request: string; explanation?: string }
  | { decision: "decline"; reason: Reason; explanation?: string }
  | { decision: "person" | "none"; explanation?: string }
);
const fix = (id: string, request = "Tidy up the helper."): Decision => ({ id, decision: "fix", kind: "other", request });
const decline = (id: string, reason: Reason, explanation = "filter words"): Decision => ({ id, decision: "decline", reason, explanation });
const person = (id: string): Decision => ({ id, decision: "person", explanation: "filter words" });
const none = (id: string): Decision => ({ id, decision: "none" });

interface Given {
  /** Comments in a review thread, one thread each. */
  threads?: PullRequestComment[];
  reviews?: PullRequestComment[];
  comments?: PullRequestComment[];
  decisions: Decision[];
  code?: (cwd: string) => void;
}

interface Post {
  target: PullRequestReplyTarget;
  body: string;
  /** What the run's remote branch held when the reply was posted. */
  remote: string;
}

async function setup(given: Given) {
  const w = await world({ config: SENSITIVE });
  await sh(w.repo, ["push", "-q", "origin", "main"]);
  expect(await main(["run", "add a slugify helper"], w.env())).toBe(0);
  const store = new RunStore(join(await factoryDir(w.repo), "runs"));
  const id = store.list().at(-1)!;
  const run = store.load(id);
  expect(run).toMatchObject({ state: "done", pullRequestUrl: "https://example.test/pr/1" });
  const { branch, path: worktree } = run.workspace!;
  const events = runFiles(store, id).events;
  const log = new EventLog(events, id, { factory: "0.0.0" });

  const pushed = () => sh(w.bare, ["rev-parse", `refs/heads/${branch}`]);
  const baseHead = () => sh(w.bare, ["rev-parse", "refs/heads/main"]);
  const pushedBefore = await pushed();
  const baseBefore = await baseHead();

  const posts: Post[] = [];
  /** How posting fails, by the number of the call: before the host has the reply, or after. */
  const failures = new Map<number, "lost" | "unrecorded">();
  let replyCalls = 0;
  let filterCalls = 0;
  let codeCalls = 0;

  const base = w.env();
  const claude = base.adapters!.claude;
  const result = (harness: "claude" | "codex", output: string): StepResult => ({ ok: true, output, exitCode: 0, timedOut: false, sessionRef: { harness, sessionId: `round-${harness}-${filterCalls}-${codeCalls}` }, costUsd: 0.01, durationMs: 1, harnessVersion: "stub-1" });
  const adapters = {
    claude: {
      ...claude,
      run: async (req: StepRequest) => {
        if (!req.system?.includes(coreLayer("reviewer.triage" as PromptKey))) return claude.run(req);
        filterCalls++;
        return result("claude", JSON.stringify({ comments: given.decisions }));
      },
    },
    codex: {
      ...base.adapters!.codex,
      run: async (req: StepRequest) => {
        codeCalls++;
        if (given.code) given.code(req.cwd);
        else writeFileSync(join(req.cwd, "lib.js"), `${readFileSync(join(req.cwd, "lib.js"), "utf8")}// tidied\n`);
        return result("codex", "implemented");
      },
    },
  };

  /** The factory's own posts, as the host would report them back. */
  const own = (body: string): PullRequestComment => ({ ...comment(`OWN_${replyCalls}`, body), author: { login: SELF, bot: false } });
  const threadReplies = new Map<string, PullRequestComment[]>();
  const conversation: PullRequestComment[] = [];
  const prClient: PullRequestClient = {
    ...base.prClient!,
    facts: async () => ({
      state: "open", mergeable: "mergeable", viewerLogin: SELF,
      threads: (given.threads ?? []).map((c) => ({ id: `T_${c.id}`, resolved: false, comments: [c, ...(threadReplies.get(`T_${c.id}`) ?? [])] })),
      reviews: given.reviews ?? [],
      comments: [...(given.comments ?? []), ...conversation],
    }),
    reply: async (_url, target, body) => {
      const failure = failures.get(++replyCalls);
      if (failure === "lost") throw new Error("the watcher stopped");
      posts.push({ target, body, remote: await pushed() });
      if (target.kind === "conversation") conversation.push(own(body));
      else threadReplies.set(target.threadId, [...(threadReplies.get(target.threadId) ?? []), own(body)]);
      if (failure === "unrecorded") throw new Error("the watcher stopped");
    },
  };

  const cli = (...args: string[]) => {
    w.clearOutput();
    return main(args, w.env({ adapters, prClient }));
  };
  const round = async () => {
    startFollowUp(store, id, { maxRounds: 3, log });
    expect(await cli("resume", id)).toBe(0);
    return store.load(id);
  };

  /** The replies to one comment, found by the hidden marker each reply carries. */
  const repliesTo = (commentId: string) => posts.filter((p) => p.body.includes(replyMarker(commentId)));

  return {
    w, store, id, run, worktree, events, log, posts, failures, cli, round, repliesTo, pushed, baseHead, pushedBefore, baseBefore,
    filterCalls: () => filterCalls, codeCalls: () => codeCalls,
  };
}

/** What a reader of the page sees. */
const visible = (body: string) => {
  let text = body;
  // Strip until nothing changes, so removing one comment cannot leave the start of another behind.
  for (let before = ""; before !== text;) {
    before = text;
    text = text.replace(/<!--[\s\S]*?-->/g, "");
  }
  return text.trim();
};

describe("each handled comment gets a factory-written reply", () => {
  it("scenario: each-handled-comment-gets-a-factory-written-reply/fixed-comment - the reply names the pushed commit, in the comment's thread", async () => {
    const d = await setup({
      threads: [comment("RC_fix")], reviews: [comment("RV_fix")], comments: [comment("IC_fix"), comment("IC_praise", "Nice work!")],
      decisions: [fix("RC_fix"), fix("RV_fix"), fix("IC_fix"), none("IC_praise")],
    });

    const after = await d.round();

    expect(after.state).toBe("done");
    const commit = await d.pushed();
    expect(commit).not.toBe(d.pushedBefore);
    expect(d.posts).toHaveLength(3); // nothing for the comment that needs no action
    for (const id of ["RC_fix", "RV_fix", "IC_fix"]) {
      const replies = d.repliesTo(id);
      expect(replies).toHaveLength(1);
      expect(visible(replies[0]!.body)).toContain(commit.slice(0, 7));
      expect(replies[0]!.remote).toBe(commit); // only after the push
    }
    expect(d.repliesTo("RC_fix")[0]!.target).toEqual({ kind: "thread", threadId: "T_RC_fix" });
    expect(d.repliesTo("RV_fix")[0]!.target).toEqual({ kind: "conversation" });
    expect(d.repliesTo("IC_fix")[0]!.target).toEqual({ kind: "conversation" });
  });

  it("scenario: each-handled-comment-gets-a-factory-written-reply/declined-comment - fixed text per reason, and none of the agent's words", async () => {
    const reasons: Reason[] = ["already-done", "incorrect", "out-of-scope", "preference", "suspicious"];
    const ids = [...reasons.map((_, i) => `IC_${i}`), "IC_again"];
    const d = await setup({
      comments: ids.map((id) => comment(id, `COMMENTWORDS about ${id}`)),
      decisions: [
        ...reasons.map((reason, i) => decline(`IC_${i}`, reason, `FILTERWORDS number ${i}`)),
        decline("IC_again", "already-done", "OTHERFILTERWORDS entirely different"),
      ],
    });

    const after = await d.round();

    expect(after.state).toBe("done");
    expect(d.posts).toHaveLength(ids.length);
    const texts = ids.map((id) => {
      expect(d.repliesTo(id)).toHaveLength(1);
      return visible(d.repliesTo(id)[0]!.body);
    });
    for (const text of texts) {
      expect(text).not.toBe("");
      expect(text).not.toMatch(/FILTERWORDS|COMMENTWORDS/);
    }
    expect(new Set(texts.slice(0, reasons.length)).size).toBe(reasons.length);
    expect(texts.at(-1)).toBe(texts[0]); // same reason, same text, whatever the filter said
  });

  it("scenario: each-handled-comment-gets-a-factory-written-reply/declined-comment - a comment left for a person is told that a person will look", async () => {
    const d = await setup({ comments: [comment("IC_person")], decisions: [person("IC_person")] });

    const after = await d.round();

    expect(after.state).toBe("done");
    expect(d.repliesTo("IC_person")).toHaveLength(1);
    const text = visible(d.repliesTo("IC_person")[0]!.body);
    expect(text).toMatch(/person/i);
    expect(text).not.toContain("filter words");
  });

  it.each([
    ["the host never got the failed reply", "lost" as const],
    ["the host got the reply but it was not recorded", "unrecorded" as const],
  ])("scenario: each-handled-comment-gets-a-factory-written-reply/interrupted-while-replying - %s", async (_name, failure) => {
    const d = await setup({
      threads: [comment("RC_one")], comments: [comment("IC_two"), comment("IC_three")],
      decisions: [fix("RC_one"), decline("IC_two", "incorrect"), person("IC_three")],
    });
    d.failures.set(2, failure);
    startFollowUp(d.store, d.id, { maxRounds: 3, log: d.log });

    expect(await d.cli("resume", d.id)).not.toBe(0);
    expect(d.posts).toHaveLength(failure === "lost" ? 1 : 2);
    const commit = await d.pushed();

    expect(await d.cli("resume", d.id)).toBe(0);

    const after = d.store.load(d.id);
    expect(after.state).toBe("done");
    expect(after.followUp?.active).toBeUndefined();
    expect(d.posts).toHaveLength(3);
    for (const id of ["RC_one", "IC_two", "IC_three"]) expect(d.repliesTo(id)).toHaveLength(1);
    expect(await d.pushed()).toBe(commit);
    expect(d.filterCalls()).toBe(1);
    expect(d.codeCalls()).toBe(1);
  });
});

describe("follow-up is traced as metadata", () => {
  it("scenario: follow-up-is-traced-as-metadata/no-comment-text-in-the-trace - start, filter counts, push and replies are recorded without any text", async () => {
    // One to fix, two to decline, three for a person, four needing nothing, so that each count is distinct.
    const decisions: Decision[] = [
      fix("IC_0", "RESTATEDMARKER tidy the helper"),
      ...[1, 2].map((n) => decline(`IC_${n}`, "preference", "EXPLAINMARKER")),
      ...[3, 4, 5].map((n): Decision => ({ id: `IC_${n}`, decision: "person", explanation: "EXPLAINMARKER" })),
      ...[6, 7, 8, 9].map((n): Decision => ({ id: `IC_${n}`, decision: "none", explanation: "EXPLAINMARKER" })),
    ];
    const d = await setup({ comments: decisions.map(({ id }) => comment(id, `COMMENTMARKER in ${id}`)), decisions });

    const after = await d.round();

    expect(after.state).toBe("done");
    expect(d.posts).toHaveLength(6);
    const events = d.log.read();
    expect(events.some((e) => e.type === "follow-up.start")).toBe(true);
    expect(events.some((e) => e.type === "follow-up.push")).toBe(true);
    expect(events.some((e) => /^follow-up\..*repl/i.test(e.type))).toBe(true);
    const count = (data: Record<string, unknown>, name: RegExp) => Object.entries(data).find(([key]) => name.test(key))?.[1];
    const counts = events.map((e) => e.data ?? {}).map((data) => [count(data, /fix/i), count(data, /declin/i), count(data, /person/i), count(data, /none|action/i)]);
    expect(counts).toContainEqual([1, 2, 3, 4]);

    const trace = readFileSync(d.events, "utf8");
    expect(trace).not.toContain("COMMENTMARKER");
    expect(trace).not.toContain("RESTATEDMARKER");
    expect(trace).not.toContain("EXPLAINMARKER");
  });
});

describe("follow-up never merges the pull request", () => {
  /** The base branch is where it was, and the run still has its one pull request, which the host reports open. */
  const expectOpen = async (d: Awaited<ReturnType<typeof setup>>) => {
    expect(await d.baseHead()).toBe(d.baseBefore);
    expect(d.w.prs).toHaveLength(1);
    expect(d.store.load(d.id).pullRequestUrl).toBe(d.run.pullRequestUrl);
  };

  it("scenario: follow-up-never-merges-the-pull-request/pull-request-stays-open - a round that pushes a fix and replies", async () => {
    const d = await setup({ comments: [comment("IC_fix")], decisions: [fix("IC_fix")] });

    const after = await d.round();

    expect(after.state).toBe("done");
    expect(await d.pushed()).not.toBe(d.pushedBefore);
    expect(d.repliesTo("IC_fix")).toHaveLength(1);
    await expectOpen(d);
  });

  it("scenario: follow-up-never-merges-the-pull-request/pull-request-stays-open - a round that only declines", async () => {
    const d = await setup({ comments: [comment("IC_no")], decisions: [decline("IC_no", "out-of-scope")] });

    const after = await d.round();

    expect(after.state).toBe("done");
    expect(await d.pushed()).toBe(d.pushedBefore);
    expect(d.repliesTo("IC_no")).toHaveLength(1);
    await expectOpen(d);
  });

  it("scenario: follow-up-never-merges-the-pull-request/pull-request-stays-open - a round that waits for approval, then pushes", async () => {
    const d = await setup({
      comments: [comment("IC_fix")], decisions: [fix("IC_fix")],
      code: (cwd) => put(cwd, "secrets/token.txt", "placeholder\n"),
    });

    const waiting = await d.round();

    expect(waiting.state).toBe("awaiting_human");
    expect(d.repliesTo("IC_fix")).toHaveLength(0); // nothing to report until the push
    await expectOpen(d);

    expect(await d.cli("approve", d.id)).toBe(0);

    expect(d.store.load(d.id).state).toBe("done");
    expect(d.repliesTo("IC_fix")).toHaveLength(1);
    expect(visible(d.repliesTo("IC_fix")[0]!.body)).toContain((await d.pushed()).slice(0, 7));
    await expectOpen(d);
  });
});
