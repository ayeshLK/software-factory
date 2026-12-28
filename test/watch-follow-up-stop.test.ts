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

// When `software-factory watch --once` drives a follow-up build or a base merge into a new stop for a person, it prints
// the stop: the reason, the coder's kept reply under its label (formatted as `status` shows it), and the next command.
// It prints each stop once. The coder is a stand-in whose reply is known.

import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { main, type CliEnv } from "../src/cli.js";
import type { HarnessAdapter, StepRequest } from "../src/harness/types.js";
import { coreLayer, type PromptKey } from "../src/prompts/core.js";
import { RunStore } from "../src/run/store.js";
import { factoryDir } from "../src/workspace/git.js";
import type { PullRequestComment } from "../src/workspace/ship.js";
import { CONFIG, world, type World } from "./support/e2e.js";
import { put, sh } from "./support/git.js";

const SELF = "factory-user";
const LABEL = "the coder's own claim, not checked by the factory";
const BUILD = "follow-up-coder-last.txt";
const MERGE = "follow-up-merge-coder-last.txt";
const block = (file: string, reply: string) => `${LABEL} (evidence/${file}):\n  ${reply}`;
const count = (text: string, part: string) => text.split(part).length - 1;

const LEFTOVER = "<<<<<<< LEFTOVER\nfrom the branch\n=======\nfrom the base\n>>>>>>> LEFTOVER\n";

const comment = (id: string, minutesOld: number): PullRequestComment => ({
  id, body: `Please tidy up (${id}).`, url: `https://example.test/comment/${id}`,
  createdAt: new Date(Date.now() - minutesOld * 60_000).toISOString(), author: { login: "someone", bot: false },
});

interface Enrolled {
  w: World;
  id: string;
  store: RunStore;
  pull: { mergeable: "mergeable" | "conflicting"; comments: PullRequestComment[] };
  /** Number of coder steps so far, over the whole run. */
  coder: { n: number };
  env: () => CliEnv;
  watch: () => Promise<number>;
  output: () => string;
}

/** A done run whose pull request is open, with a stand-in coder that writes `reply(n)` as its reply. */
async function enrolled(o: { config: unknown; reply: (n: number) => string; conflicts?: boolean }): Promise<Enrolled> {
  const w = await world({ config: o.config });
  await sh(w.repo, ["push", "-q", "origin", "main"]);
  const url = "https://example.test/watch/pr/1";
  const base = w.env();
  expect(await main(["run", "add a slugify helper"], { ...base, prClient: { ...base.prClient!, create: async () => url } })).toBe(0);
  const store = new RunStore(join(await factoryDir(w.repo), "runs"));
  const id = store.list().at(-1)!;
  expect(store.load(id)).toMatchObject({ state: "done", pullRequestUrl: url });
  w.script.approveReview = () => false; // the follow-up reviewer rejects, so the round stops once its retries are used up

  const pull = { mergeable: "mergeable" as "mergeable" | "conflicting", comments: [] as PullRequestComment[] };
  const coder = { n: 0 };
  const stand = base.adapters!;
  const claude: HarnessAdapter = {
    ...stand.claude,
    run: async (req: StepRequest) => {
      if (!req.system.includes(coreLayer("reviewer.triage" as PromptKey))) return stand.claude.run(req);
      const result = await stand.claude.run(req);
      const comments = pull.comments.map((c) => ({ id: c.id, decision: "fix", kind: "other", request: "Tidy up.", explanation: "asked for" }));
      return { ...result, output: JSON.stringify({ comments }) };
    },
  };
  const codex: HarnessAdapter = {
    ...stand.codex,
    run: async (req: StepRequest) => {
      coder.n++;
      if (o.conflicts) {
        // A merge coder only resolves the conflict in NOTES.md, and leaves it unresolved.
        put(req.cwd, "NOTES.md", LEFTOVER);
        return { ok: true, output: o.reply(coder.n), exitCode: 0, timedOut: false, sessionRef: null, costUsd: 0, durationMs: 1, harnessVersion: "stub-1" };
      }
      const result = await stand.codex.run(req);
      return { ...result, output: o.reply(coder.n) };
    },
  };
  const env = (): CliEnv => w.env({
    adapters: { claude, codex },
    prClient: {
      ...base.prClient!,
      facts: async () => ({ state: "open", mergeable: pull.mergeable, viewerLogin: SELF, threads: [], reviews: [], comments: [...pull.comments] }),
    },
  });
  w.clearOutput();
  return {
    w, id, store, pull, coder, env,
    watch: () => main(["watch", "--once"], env()),
    output: () => w.stdout() + w.stderr(),
  };
}

/** What `software-factory status` prints for the run. */
async function statusOf(e: Enrolled): Promise<string> {
  e.w.clearOutput();
  expect(await main(["status", e.id], e.env())).toBe(0);
  return e.w.stdout() + e.w.stderr();
}

describe("watch reports a follow-up build that stops for a person", () => {
  it("prints the reason, the kept reply as status shows it, and the next command, once per stop", async () => {
    const e = await enrolled({
      config: { ...CONFIG, followUp: { settleMinutes: 0 }, budgets: { maxCalls: 60, maxRetriesPerTask: 0 } },
      reply: (n) => `WATCH-BUILD-REPLY-${n}`,
    });
    e.pull.comments.push(comment("IC_build", 2));

    expect(await e.watch()).toBe(0);

    const run = e.store.load(e.id);
    expect(run).toMatchObject({ state: "awaiting_human" });
    const want = block(BUILD, `WATCH-BUILD-REPLY-${e.coder.n}`);
    const out = e.output();
    expect(out).toContain(run.reason!);
    expect(out).toContain(want);
    expect(out).toMatch(new RegExp(`software-factory (approve|reject|resume) ${e.id}`));
    expect(count(out, want)).toBe(1);
    expect(count(out, run.reason!)).toBe(1);
    expect(await statusOf(e)).toContain(want);

    // A second pass finds the same stop, which was already reported.
    e.w.clearOutput();
    expect(await e.watch()).toBe(0);
    const again = e.output();
    expect(again).not.toContain(want);
    expect(again).not.toContain(run.reason!);
  });
});

describe("watch reports a base merge that stops for a person", () => {
  it("prints the reason, the kept merge reply as status shows it, and the next command", async () => {
    const e = await enrolled({
      config: { ...CONFIG, followUp: { settleMinutes: 0 } },
      reply: (n) => `WATCH-MERGE-REPLY-${n}`,
      conflicts: true,
    });
    // The branch and the base both change NOTES.md, so the pull request conflicts and the merge cannot be resolved.
    const run = e.store.load(e.id);
    const { branch, path: worktree } = run.workspace!;
    const person = async (on: string, text: string) => {
      const clone = realpathSync(mkdtempSync(join(tmpdir(), "watch-person-")));
      await sh(clone, ["clone", "-q", "--branch", on, e.w.bare, "."]);
      await sh(clone, ["config", "user.email", "person@example.com"]);
      await sh(clone, ["config", "user.name", "Person"]);
      put(clone, "NOTES.md", text);
      await sh(clone, ["add", "-A"]);
      await sh(clone, ["commit", "-qm", `move ${on}`]);
      await sh(clone, ["push", "-q", "origin", on]);
      return sh(clone, ["rev-parse", "HEAD"]);
    };
    const pushed = await person(branch, "from the branch\n");
    await sh(worktree, ["fetch", "-q", "origin", branch]);
    await sh(worktree, ["merge", "-q", "--ff-only", pushed]);
    await person("main", "from the base\n");
    e.pull.mergeable = "conflicting";

    expect(await e.watch()).toBe(0);

    const after = e.store.load(e.id);
    expect(after).toMatchObject({ state: "awaiting_human" });
    const want = block(MERGE, `WATCH-MERGE-REPLY-${e.coder.n}`);
    const out = e.output();
    expect(out).toContain(after.reason!);
    expect(out).toContain(want);
    expect(out).toMatch(new RegExp(`software-factory (approve|reject|resume) ${e.id}`));
    expect(count(out, want)).toBe(1);
    expect(await statusOf(e)).toContain(want);
  });
});
