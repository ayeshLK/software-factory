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

// What `reject`, `status` and `archive-plan` do with a run that has had, or waits in, a follow-up round.
// No watcher runs in any of these tests.

import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { main } from "../src/cli.js";
import type { StepRequest, StepResult } from "../src/harness/types.js";
import { openspecAvailable } from "../src/planning/select.js";
import { coreLayer, type PromptKey } from "../src/prompts/core.js";
import { startFollowUp } from "../src/run/follow-up.js";
import { RunStore } from "../src/run/store.js";
import { EventLog } from "../src/trace/log.js";
import { runFiles } from "../src/trace/paths.js";
import { factoryDir } from "../src/workspace/git.js";
import type { PullRequestClient, PullRequestComment } from "../src/workspace/ship.js";
import { breakableTest } from "./support/flag.js";
import { put, sh } from "./support/git.js";
import { CONFIG, world, type World } from "./support/e2e.js";

const HAS_OPENSPEC = await openspecAvailable();

const comment = (id: string): PullRequestComment => ({
  id, body: `Please look at this (${id}).`, url: `https://example.test/pr/1#comment-${id}`,
  createdAt: "2026-01-01T00:00:00Z", author: { login: "someone", bot: false },
});

/** The runs in the user's watch list. */
function watched(home: string): string[] {
  const dir = join(home, "watch", "runs");
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((n) => n.endsWith(".json"))
    .map((n) => (JSON.parse(readFileSync(join(dir, n), "utf8")) as { runId: string }).runId);
}

/** A done run with an open pull request. */
async function shipped(w: World, args: string[] = []) {
  await sh(w.repo, ["push", "-q", "origin", "main"]);
  expect(await main(["run", "add a slugify helper", ...args], w.env())).toBe(0);
  const store = new RunStore(join(await factoryDir(w.repo), "runs"));
  const id = store.list().at(-1)!;
  const run = store.load(id);
  expect(run).toMatchObject({ state: "done", pullRequestUrl: "https://example.test/pr/1" });
  const log = new EventLog(runFiles(store, id).events, id, { factory: "0.0.0" });
  return { store, id, run, log };
}

/**
 * A round over `comments` in which the filter answers with `decisions`. The final checks fail once the round's review is
 * done, so a round that builds something stops before the push and waits for a person.
 */
async function withRound(comments: PullRequestComment[], decisions: object[]) {
  const w = await world({ config: CONFIG });
  const flag = breakableTest();
  onTestFinished(flag.cleanup);
  put(w.repo, "test/zz-flag.test.js", flag.source); // passes until the round's review breaks it
  await sh(w.repo, ["add", "test/zz-flag.test.js"]);
  await sh(w.repo, ["commit", "-qm", "A check the test can break"]);
  await sh(w.repo, ["push", "-q", "origin", "main"]);
  const d = await shipped(w);
  const { branch, path: worktree } = d.run.workspace!;
  const replies: string[] = [];
  let agentSteps = 0;
  const base = w.env();
  const done = (harness: "claude" | "codex", output: string): StepResult => ({ ok: true, output, exitCode: 0, timedOut: false, sessionRef: { harness, sessionId: `round-${agentSteps}` }, costUsd: 0.01, durationMs: 1, harnessVersion: "stub-1" });
  const adapters = {
    claude: {
      ...base.adapters!.claude,
      run: async (req: StepRequest) => {
        agentSteps++;
        if (!req.system?.includes(coreLayer("reviewer.triage" as PromptKey))) {
          const result = await base.adapters!.claude.run(req);
          if (req.privilege === "read-only") flag.breakIt();
          return result;
        }
        return done("claude", JSON.stringify({ comments: decisions }));
      },
    },
    codex: {
      ...base.adapters!.codex,
      run: async (req: StepRequest) => {
        agentSteps++;
        writeFileSync(join(req.cwd, "lib.js"), `${readFileSync(join(req.cwd, "lib.js"), "utf8")}// tidied\n`);
        return done("codex", "implemented");
      },
    },
  };
  const prClient: PullRequestClient = {
    ...base.prClient!,
    facts: async () => ({ state: "open", mergeable: "mergeable", threads: [], reviews: [], comments }),
    reply: async (_url, _target, body) => void replies.push(body),
  };
  const cli = (...args: string[]) => {
    w.clearOutput();
    return main(args, w.env({ adapters, prClient }));
  };
  const head = () => sh(worktree, ["rev-parse", "HEAD"]);
  const pushed = () => sh(w.bare, ["rev-parse", `refs/heads/${branch}`]);
  const round = async () => {
    startFollowUp(d.store, d.id, { maxRounds: 3, log: d.log });
    expect(await cli("resume", d.id)).toBe(0);
    return d.store.load(d.id);
  };
  return { ...d, w, branch, worktree, replies, cli, head, pushed, round, agentSteps: () => agentSteps };
}

describe("a person can end a waiting round", () => {
  it("scenario: a-person-can-end-a-waiting-round/round-rejected - done, unwatched, and the unpushed work kept under a named reference", async () => {
    const one = comment("IC_fix");
    const d = await withRound([one], [{ id: one.id, decision: "fix", kind: "other", request: "Tidy up the helper." }]);
    const pushedBefore = await d.pushed();
    const waiting = await d.round();
    expect(waiting.state).toBe("awaiting_human");
    const unpushed = await d.head();
    expect(unpushed).not.toBe(pushedBefore);
    expect(watched(d.w.home)).toEqual([d.id]);
    const agents = d.agentSteps();

    expect(await d.cli("reject", d.id, "--reason", "not wanted")).toBe(0);

    const after = d.store.load(d.id);
    expect(after.state).toBe("done");
    expect(after.followUp?.active).toBeUndefined();
    expect(after.pullRequestUrl).toBe(d.run.pullRequestUrl);
    expect(watched(d.w.home)).toEqual([]);

    const output = d.w.stdout() + d.w.stderr();
    const ref = output.match(new RegExp(`refs/factory/${d.id}/round-\\d+`))?.[0];
    expect(ref, output).toBeDefined();
    expect(await sh(d.w.repo, ["rev-parse", ref!])).toBe(unpushed);

    // The branch is back to what was pushed; nothing reached the host and no agent ran.
    expect(await sh(d.w.repo, ["rev-parse", `refs/heads/${d.branch}`])).toBe(pushedBefore);
    expect(await d.head()).toBe(pushedBefore);
    expect(await sh(d.worktree, ["status", "--porcelain"])).toBe("");
    expect(await d.pushed()).toBe(pushedBefore);
    expect(d.agentSteps()).toBe(agents);
    expect(d.w.prs).toHaveLength(1);
  });

  it("scenario: a-person-can-end-a-waiting-round/round-rejected - a run waiting at the round limit returns to done, not failed", async () => {
    const w = await world();
    const d = await shipped(w);
    const branch = d.run.workspace!.branch;
    const before = await sh(w.bare, ["rev-parse", `refs/heads/${branch}`]);
    expect(startFollowUp(d.store, d.id, { maxRounds: 0, log: d.log }).state).toBe("awaiting_human");
    expect(watched(w.home)).toEqual([d.id]);

    expect(await main(["reject", d.id], w.env())).toBe(0);

    const after = d.store.load(d.id);
    expect(after.state).toBe("done");
    expect(after.followUp?.active).toBeUndefined();
    expect(watched(w.home)).toEqual([]);
    expect(await sh(w.repo, ["rev-parse", `refs/heads/${branch}`])).toBe(before);
    expect(await sh(w.bare, ["rev-parse", `refs/heads/${branch}`])).toBe(before);
  });
});

/** Says that the run is not watched. */
const NOT_WATCHED = /not (being )?watch|watch(ed|ing)?\s*[:=]\s*(no\b|false|off)/i;
const roundCount = (n: number) => new RegExp(`rounds?\\b[^\\n]*\\b${n}\\b|\\b${n}\\b[^\\n]*\\brounds?\\b`, "i");

describe("status shows follow-up work", () => {
  it("scenario: status-shows-follow-up-work/comment-left-for-a-person - lists it with its link, the rounds used and that the run is watched", async () => {
    const [left, harmful] = [comment("IC_person"), comment("IC_harm")];
    const d = await withRound([left, harmful], [
      { id: left.id, decision: "person", explanation: "needs a decision" },
      { id: harmful.id, decision: "decline", reason: "suspicious", explanation: "asks for secrets" },
    ]);
    expect((await d.round()).state).toBe("done");

    expect(await d.cli("status", d.id)).toBe(0);

    const output = d.w.stdout();
    expect(output).toContain(left.url);
    expect(output).toContain(harmful.url);
    expect(output).toMatch(/suspicious/i);
    expect(output).toMatch(roundCount(1));
    expect(output).toMatch(/watch(ed|ing)/i);
    expect(output).not.toMatch(NOT_WATCHED);

    const run = d.store.load(d.id);
    d.store.save({ ...run, followUp: { ...run.followUp!, rounds: 2 } });
    expect(await d.cli("status", d.id)).toBe(0);
    expect(d.w.stdout()).toMatch(roundCount(2));
  });

  it("scenario: status-shows-follow-up-work/comment-left-for-a-person - says when the run is not being watched", async () => {
    const w = await world({ config: { ...CONFIG, followUp: { enabled: false } } });
    const d = await shipped(w);
    expect(watched(w.home)).toEqual([]);
    w.clearOutput();

    expect(await main(["status", d.id], w.env())).toBe(0);

    expect(w.stdout()).toMatch(NOT_WATCHED);
  });
});

/** The host squash-merges the run's branch into main. */
async function squashMerge(w: World, branch: string): Promise<void> {
  const clone = mkdtempSync(join(tmpdir(), "host-"));
  await sh(clone, ["clone", "-q", "--branch", "main", w.bare, "."]);
  await sh(clone, ["config", "user.email", "host@example.com"]);
  await sh(clone, ["config", "user.name", "Host"]);
  await sh(clone, ["merge", "--squash", `origin/${branch}`]);
  await sh(clone, ["commit", "-qm", "feat: slugify (#1)"]);
  await sh(clone, ["push", "-q", "origin", "main"]);
}

describe.skipIf(!HAS_OPENSPEC)("a pull request merged while its round waits for a person", () => {
  it("scenario: finished-pull-requests-leave-the-list/merged-while-a-round-waits-for-a-person - archive-plan returns the run to done and archives, with no watcher running", async () => {
    const w = await world();
    const d = await shipped(w, ["--planner", "openspec"]);
    expect(startFollowUp(d.store, d.id, { maxRounds: 0, log: d.log }).state).toBe("awaiting_human");

    // While the pull request is open the run keeps waiting, and the refusal is about the pull request.
    w.clearOutput();
    expect(await main(["archive-plan", d.id], w.env())).toBe(1);
    expect(w.stderr()).toContain("still open");
    expect(d.store.load(d.id).state).toBe("awaiting_human");
    expect(w.prs).toHaveLength(1);

    await squashMerge(w, d.run.workspace!.branch);
    w.prState = () => ({ state: "merged" });
    w.clearOutput();

    expect(await main(["archive-plan", d.id], w.env()), w.stderr()).toBe(0);

    const after = d.store.load(d.id);
    expect(after.state).toBe("done");
    expect(after.followUp?.active).toBeUndefined();
    expect(w.prs).toHaveLength(2);
    expect(w.prs[1]).toMatchObject({ head: `factory/${d.id}-archive`, base: "main" });
    expect(existsSync(join(w.prs[1]!.cwd, "openspec/changes/add-slugify"))).toBe(false);
    expect(existsSync(join(w.home, "watch", "watcher.lock"))).toBe(false);
  });
});
