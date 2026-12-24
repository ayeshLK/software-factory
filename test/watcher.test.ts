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

// The contract these tests set for the watcher:
//
//   software-factory watch [--once]
//     Works from any directory and takes its user directory, adapters, host client and stop signal from the CLI
//     environment. Without --once it makes its first pass at once and runs until `signal` aborts, then returns 0.
//     The abort also reaches the running agent step through `StepRequest.signal`.
//   <factory home>/watch/watcher.lock
//     { pid, heartbeat } while a watcher runs.
//
// Time is controlled through the age of the comments the fake host reports.

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { main, type CliEnv } from "../src/cli.js";
import type { StepRequest, StepResult } from "../src/harness/types.js";
import { coreLayer, type PromptKey } from "../src/prompts/core.js";
import { startFollowUp } from "../src/run/follow-up.js";
import { RunStore } from "../src/run/store.js";
import { EventLog } from "../src/trace/log.js";
import { runFiles } from "../src/trace/paths.js";
import { factoryDir } from "../src/workspace/git.js";
import type { PullRequestClient, PullRequestComment } from "../src/workspace/ship.js";
import { put, sh } from "./support/git.js";
import { CONFIG, world, type World } from "./support/e2e.js";

const SELF = "factory-user";

interface Pull {
  state: "open" | "merged" | "closed";
  mergeable: "mergeable" | "conflicting" | "unknown";
  unreadable: boolean;
  comments: PullRequestComment[];
  replies: string[];
  /** How often the watcher or a round asked about this pull request. */
  facts: number;
  states: number;
}

interface Target {
  w: World;
  name: string;
  url: string;
  id: string;
  store: RunStore;
  pull: Pull;
  worktree: string;
  branch: string;
  pushedBefore: string;
  run: () => ReturnType<RunStore["load"]>;
  pushed: () => Promise<string>;
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const comment = (id: string, minutesOld: number): PullRequestComment => ({
  id, body: `Please tidy up (${id}).`, url: `https://example.test/comment/${id}`,
  createdAt: new Date(Date.now() - minutesOld * 60_000).toISOString(), author: { login: "someone", bot: false },
});

/** One user with a fake host and fake agents, shared by the runs of any number of repositories. */
function user() {
  const home = mkdtempSync(join(tmpdir(), "sf-watch-home-"));
  const elsewhere = mkdtempSync(join(tmpdir(), "sf-elsewhere-"));
  const pulls = new Map<string, Pull>();
  const targets: Target[] = [];
  /** Which run each agent step and reply belonged to, in order. */
  const activity: string[] = [];
  const filtered: { name: string; ids: string[] }[] = [];
  const hooks: { code?: (req: StepRequest) => Promise<boolean> } = {};
  const counts = { agents: 0, code: 0 };
  let out = "";

  const pullOf = (url: string): Pull => {
    const pull = pulls.get(url);
    if (!pull) throw new Error(`unknown pull request ${url}`);
    return pull;
  };
  const nameOf = (cwd: string) => targets.find((t) => cwd.startsWith(t.worktree) || cwd === t.w.repo)?.name ?? cwd;

  const prClient: PullRequestClient = {
    create: async () => { throw new Error("the watcher must not open a pull request"); },
    state: async (url) => {
      const pull = pullOf(url);
      pull.states++;
      return pull.unreadable ? { state: "unreadable", reason: "host is down" } : { state: pull.state };
    },
    facts: async (url) => {
      const pull = pullOf(url);
      pull.facts++;
      if (pull.unreadable) return { state: "unreadable", reason: "host is down" };
      return { state: pull.state, mergeable: pull.mergeable, viewerLogin: SELF, threads: [], reviews: [], comments: [...pull.comments] };
    },
    permission: async () => "write",
    reply: async (url, _target, body) => {
      const pull = pullOf(url);
      pull.replies.push(body);
      activity.push(targets.find((t) => t.url === url)!.name);
      pull.comments.push({ ...comment(`OWN_${pull.replies.length}`, 0), body, author: { login: SELF, bot: false } });
    },
  };

  const result = (harness: "claude" | "codex", output: string, ok = true): StepResult => ({
    ok, output, exitCode: ok ? 0 : 1, timedOut: false, sessionRef: { harness, sessionId: `watch-${harness}-${counts.agents}` }, costUsd: 0.01, durationMs: 1, harnessVersion: "stub-1",
  });

  const env = (extra: Partial<CliEnv> = {}): CliEnv => {
    const base = targets[0]!.w.env();
    const claude = base.adapters!.claude;
    const codex = base.adapters!.codex;
    const adapters = {
      claude: {
        ...claude,
        run: async (req: StepRequest) => {
          counts.agents++;
          const name = nameOf(req.cwd);
          activity.push(name);
          await pause(20);
          if (!req.system?.includes(coreLayer("reviewer.triage" as PromptKey))) return claude.run(req);
          const ids = [...pulls.values()].flatMap((p) => p.comments)
            .filter((c) => c.author.login !== SELF && req.prompt.includes(c.id)).map((c) => c.id);
          filtered.push({ name, ids });
          return result("claude", JSON.stringify({ comments: ids.map((id) => ({ id, decision: "fix", kind: "other", request: "Tidy up the helper." })) }));
        },
      },
      codex: {
        ...codex,
        run: async (req: StepRequest) => {
          counts.agents++;
          counts.code++;
          activity.push(nameOf(req.cwd));
          await pause(20);
          if (hooks.code && !(await hooks.code(req))) return result("codex", "", false);
          writeFileSync(join(req.cwd, "lib.js"), `${readFileSync(join(req.cwd, "lib.js"), "utf8")}// tidied\n`);
          return result("codex", "implemented");
        },
      },
    };
    return {
      ...base, cwd: elsewhere, adapters, prClient, parentEnv: { SOFTWARE_FACTORY_HOME: home },
      stdout: { write: (s) => (out += s) }, stderr: { write: (s) => (out += s) }, ...extra,
    };
  };

  /** A run that has opened its pull request, and so is enrolled. */
  const enrol = async (name: string, config: unknown = CONFIG): Promise<Target> => {
    const w = await world({ config });
    await sh(w.repo, ["push", "-q", "origin", "main"]);
    const url = `https://example.test/${name}/pr/1`;
    const base = w.env({ parentEnv: { SOFTWARE_FACTORY_HOME: home } });
    expect(await main(["run", "add a slugify helper"], { ...base, prClient: { ...base.prClient!, create: async () => url } })).toBe(0);
    const store = new RunStore(join(await factoryDir(w.repo), "runs"));
    const id = store.list().at(-1)!;
    const run = store.load(id);
    expect(run).toMatchObject({ state: "done", pullRequestUrl: url });
    const { branch, path: worktree } = run.workspace!;
    const pull: Pull = { state: "open", mergeable: "mergeable", unreadable: false, comments: [], replies: [], facts: 0, states: 0 };
    pulls.set(url, pull);
    const pushed = () => sh(w.bare, ["rev-parse", `refs/heads/${branch}`]);
    const target: Target = { w, name, url, id, store, pull, worktree, branch, pushedBefore: await pushed(), run: () => store.load(id), pushed };
    targets.push(target);
    return target;
  };

  const watched = (): string[] => {
    const dir = join(home, "watch", "runs");
    if (!existsSync(dir)) return [];
    return readdirSync(dir).filter((n) => n.endsWith(".json"))
      .map((n) => (JSON.parse(readFileSync(join(dir, n), "utf8")) as { runId: string }).runId).sort();
  };

  return {
    home, enrol, env, watched, activity, filtered, hooks, counts,
    output: () => out,
    once: () => main(["watch", "--once"], env()),
  };
}

const checks = (t: Target) => Math.max(t.pull.facts, t.pull.states);

/** Wait until `condition` holds, or give up so that the assertions can report what is missing. */
async function until(condition: () => boolean, ms = 20_000) {
  const end = Date.now() + ms;
  while (!condition() && Date.now() < end) await pause(20);
}

/** The run had one complete round: its change is pushed and its comment answered once. */
async function expectRound(t: Target) {
  const run = t.run();
  expect(run.state).toBe("done");
  expect(run.followUp?.active).toBeUndefined();
  expect(run.followUp?.rounds).toBe(1);
  expect(await t.pushed()).not.toBe(t.pushedBefore);
  expect(t.pull.replies).toHaveLength(1);
}

async function expectUntouched(t: Target) {
  const run = t.run();
  expect(run.state).toBe("done");
  expect(run.followUp?.rounds ?? 0).toBe(0);
  expect(await t.pushed()).toBe(t.pushedBefore);
  expect(t.pull.replies).toHaveLength(0);
}

describe("one watcher follows runs in every repository", () => {
  it("scenario: one-watcher-follows-runs-in-every-repository/runs-in-two-repositories - both are checked from outside them, each under its own configuration", async () => {
    const u = user();
    const slow = await u.enrol("slow"); // the default settle time of ten minutes
    const quick = await u.enrol("quick", { ...CONFIG, followUp: { settleMinutes: 0 } });
    slow.pull.comments.push(comment("IC_slow", 2));
    quick.pull.comments.push(comment("IC_quick", 2));

    expect(await u.once()).toBe(0);

    expect(checks(slow)).toBeGreaterThan(0);
    expect(checks(quick)).toBeGreaterThan(0);
    await expectUntouched(slow);
    await expectRound(quick);
  });

  it("scenario: one-watcher-follows-runs-in-every-repository/single-pass - checks each enrolled run once and exits", async () => {
    const u = user();
    const a = await u.enrol("a");
    const b = await u.enrol("b");

    expect(await u.once()).toBe(0);

    expect([checks(a), checks(b)]).toEqual([1, 1]);
    expect(u.watched()).toEqual([a.id, b.id].sort());
  });

  it("scenario: one-watcher-follows-runs-in-every-repository/second-watcher-refused - a running watcher refuses another, and a stopped one does not", async () => {
    const u = user();
    const a = await u.enrol("a");
    const stop = new AbortController();
    const first = main(["watch"], u.env({ signal: stop.signal }));
    let exited = false;
    void first.then(() => (exited = true));
    await until(() => exited || (checks(a) > 0 && existsSync(join(u.home, "watch", "watcher.lock"))));
    expect(exited).toBe(false);
    const before = checks(a);

    expect(await u.once()).not.toBe(0);

    expect(u.output()).toMatch(/already running/i);
    expect(checks(a)).toBe(before);
    stop.abort();
    expect(await first).toBe(0);
    expect(await u.once()).toBe(0);
    expect(checks(a)).toBeGreaterThan(before);
  });

  it("scenario: one-watcher-follows-runs-in-every-repository/second-watcher-refused - a lock held by a live process is respected", async () => {
    const u = user();
    const a = await u.enrol("a");
    mkdirSync(join(u.home, "watch"), { recursive: true });
    writeFileSync(join(u.home, "watch", "watcher.lock"), JSON.stringify({ pid: process.pid, heartbeat: Date.now() }));

    expect(await u.once()).not.toBe(0);

    expect(u.output()).toMatch(/already running/i);
    expect(checks(a)).toBe(0);
  });
});

describe("checking a pull request uses no agent", () => {
  it("scenario: checking-a-pull-request-uses-no-agent/nothing-new - no agent runs and the run stays done", async () => {
    const u = user();
    const a = await u.enrol("a");

    expect(await u.once()).toBe(0);

    expect(checks(a)).toBe(1);
    expect(u.counts.agents).toBe(0);
    await expectUntouched(a);
  });

  it("scenario: checking-a-pull-request-uses-no-agent/mergeability-not-known-yet - no conflict is assumed and the next pass checks again", async () => {
    const u = user();
    const a = await u.enrol("a");
    a.pull.mergeable = "unknown";

    expect(await u.once()).toBe(0);
    expect(checks(a)).toBe(1);
    expect(await u.once()).toBe(0);

    expect(checks(a)).toBe(2);
    expect(u.counts.agents).toBe(0);
    await expectUntouched(a);
    expect(u.watched()).toEqual([a.id]);
  });
});

describe("comments settle before work starts", () => {
  it("scenario: comments-settle-before-work-starts/review-still-in-progress - a young newest comment holds back the round, older ones included", async () => {
    const u = user();
    const a = await u.enrol("a");
    a.pull.comments.push(comment("IC_old", 60), comment("IC_new", 2));

    expect(await u.once()).toBe(0);

    expect(u.counts.agents).toBe(0);
    await expectUntouched(a);
  });

  it("scenario: comments-settle-before-work-starts/review-settled - one round covers all the unhandled comments", async () => {
    const u = user();
    const a = await u.enrol("a");
    a.pull.comments.push(comment("IC_first", 30), comment("IC_second", 15));

    expect(await u.once()).toBe(0);

    expect(u.filtered).toEqual([{ name: "a", ids: ["IC_first", "IC_second"] }]);
    expect(a.run().state).toBe("done");
    expect(a.run().followUp?.rounds).toBe(1);
    expect(await a.pushed()).not.toBe(a.pushedBefore);
    expect(a.pull.replies).toHaveLength(2);
    const agents = u.counts.agents;

    expect(await u.once()).toBe(0); // the comments are handled and the factory's replies start nothing

    expect(u.counts.agents).toBe(agents);
    expect(a.run().followUp?.rounds).toBe(1);
  });
});

describe("one round at a time", () => {
  it("scenario: one-round-at-a-time/two-pull-requests-need-work - the second round starts only after the first has ended", async () => {
    const u = user();
    const a = await u.enrol("a");
    const b = await u.enrol("b");
    a.pull.comments.push(comment("IC_a", 30));
    b.pull.comments.push(comment("IC_b", 30));

    expect(await u.once()).toBe(0);

    await expectRound(a);
    await expectRound(b);
    const order = u.activity.filter((name, i) => name !== u.activity[i - 1]);
    expect(order).toHaveLength(2);
    expect([...order].sort()).toEqual(["a", "b"]);
  });
});

describe("finished pull requests leave the list", () => {
  it.each(["merged", "closed"] as const)("scenario: finished-pull-requests-leave-the-list/pull-request-merged - a %s pull request is not checked again", async (state) => {
    const u = user();
    const gone = await u.enrol("gone");
    const open = await u.enrol("open");
    gone.pull.state = state;
    gone.pull.comments.push(comment("IC_late", 30));

    expect(await u.once()).toBe(0);

    expect(u.watched()).toEqual([open.id]);
    expect(u.counts.agents).toBe(0);
    await expectUntouched(gone);
    const before = checks(gone);
    expect(await u.once()).toBe(0);
    expect(checks(gone)).toBe(before);
    expect(checks(open)).toBe(2);
  });

  it("scenario: finished-pull-requests-leave-the-list/merged-while-a-round-waits-for-a-person - the watcher returns the run to done", async () => {
    const u = user();
    const a = await u.enrol("a");
    const log = new EventLog(runFiles(a.store, a.id).events, a.id, { factory: "0.0.0" });
    expect(startFollowUp(a.store, a.id, { maxRounds: 0, log }).state).toBe("awaiting_human");

    expect(await u.once()).toBe(0); // still open: the run keeps waiting
    expect(a.run().state).toBe("awaiting_human");
    expect(u.watched()).toEqual([a.id]);

    a.pull.state = "merged";
    expect(await u.once()).toBe(0);

    expect(a.run().state).toBe("done");
    expect(a.run().followUp?.active).toBeUndefined();
    expect(u.watched()).toEqual([]);
    expect(u.counts.agents).toBe(0);
  });
});

describe("one failing run does not stop the others", () => {
  it("scenario: one-failing-run-does-not-stop-the-others/repository-missing - it is reported and the others are still checked", async () => {
    const u = user();
    const gone = [await u.enrol("gone1"), await u.enrol("gone2")];
    const here = await u.enrol("here");
    here.pull.comments.push(comment("IC_here", 30));
    // The environment is built from the first world's stubs, which do not need its repository.
    for (const t of gone) rmSync(t.w.repo, { recursive: true, force: true });

    await u.once();

    await expectRound(here);
    for (const t of gone) {
      expect(u.output().split("\n").some((line) => (line.includes(t.id) || line.includes(t.w.repo)) &&
        /missing|no longer|not found|does not exist|no such|could not|cannot|can't|fail|error|ENOENT|not a git/i.test(line))).toBe(true);
    }
  });

  it("scenario: one-failing-run-does-not-stop-the-others/host-unreachable - the run is unchanged and checked again at the next pass", async () => {
    const u = user();
    const down = await u.enrol("down");
    const up = await u.enrol("up");
    down.pull.comments.push(comment("IC_down", 30));
    up.pull.comments.push(comment("IC_up", 30));
    down.pull.unreadable = true;
    const before = down.run();

    for (let pass = 1; pass <= 4; pass++) {
      const seen = checks(down);
      await u.once();
      expect(checks(down)).toBeGreaterThan(seen);
      expect(down.run()).toEqual(before);
    }
    await expectRound(up);
    expect(u.watched()).toEqual([down.id, up.id].sort());

    down.pull.unreadable = false;
    expect(await u.once()).toBe(0);
    await expectRound(down);
  });

  it("scenario: one-failing-run-does-not-stop-the-others/round-keeps-failing - after three failures the run awaits a person with the last error", async () => {
    const u = user();
    const broken = await u.enrol("broken");
    const fine = await u.enrol("fine");
    broken.pull.comments.push(comment("IC_broken", 30));
    fine.pull.comments.push(comment("IC_fine", 30));
    await sh(broken.w.repo, ["remote", "set-url", "origin", join(tmpdir(), "no-such-kaboom-remote")]);

    for (let pass = 1; pass <= 2; pass++) {
      await u.once();
      expect(broken.run().state).toBe("building");
    }
    await expectRound(fine);

    await u.once();

    expect(broken.run().state).toBe("awaiting_human");
    expect(broken.run().reason).toContain("kaboom-remote");
    const agents = u.counts.agents;
    await u.once();
    expect(broken.run().state).toBe("awaiting_human");
    expect(u.counts.agents).toBe(agents);
  });
});

describe("stopping and restarting the watcher loses nothing", () => {
  it("scenario: stopping-and-restarting-the-watcher-loses-nothing/stopped-during-a-round - the step is stopped and the round continues later", async () => {
    const u = user();
    const a = await u.enrol("a");
    a.pull.comments.push(comment("IC_a", 30));
    const stop = new AbortController();
    let stepStopped = false;
    u.hooks.code = async (req) => {
      stop.abort();
      await until(() => req.signal?.aborted === true, 5_000);
      stepStopped = req.signal?.aborted === true;
      return false;
    };

    // Should the coder never start, the fallback ends the watcher so that the assertions report it.
    const fallback = setTimeout(() => stop.abort(), 30_000);
    const code = await main(["watch"], u.env({ signal: stop.signal })).finally(() => clearTimeout(fallback));

    expect(code).toBe(0);
    expect(u.counts.code).toBe(1);
    expect(stepStopped).toBe(true);
    expect(a.run().state).toBe("building");
    expect(a.run().followUp?.active).toBeDefined();
    expect(await a.pushed()).toBe(a.pushedBefore);
    expect(a.pull.replies).toHaveLength(0);

    delete u.hooks.code;
    expect(await u.once()).toBe(0);

    await expectRound(a);
    expect(u.filtered).toHaveLength(1);
    const pushed = await a.pushed();
    expect(await u.once()).toBe(0);
    expect(await a.pushed()).toBe(pushed);
    expect(a.pull.replies).toHaveLength(1);
  });

  it("scenario: stopping-and-restarting-the-watcher-loses-nothing/comments-made-while-stopped - the next watcher handles them", async () => {
    const u = user();
    const a = await u.enrol("a");
    expect(await u.once()).toBe(0);
    await expectUntouched(a);

    a.pull.comments.push(comment("IC_between", 30));
    expect(await u.once()).toBe(0);

    await expectRound(a);
  });
});

describe("follow-up settings are configurable", () => {
  it("scenario: follow-up-settings-are-configurable/disabled-after-enrolment - no round starts", async () => {
    const u = user();
    const a = await u.enrol("a");
    a.pull.comments.push(comment("IC_a", 30));
    put(a.w.repo, ".software-factory/config.json", JSON.stringify({ ...CONFIG, followUp: { enabled: false } }));

    expect(await u.once()).toBe(0);

    expect(u.counts.agents).toBe(0);
    await expectUntouched(a);
  });
});
