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

// The push at the end of a follow-up round: final checks, the risk of the round's own changes, the policy, and
// commits pushed while the round was working. Rounds are entered with startFollowUp and driven by `resume`, which
// never prompts inside a round: when a person is needed the run waits for `approve`.

import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { main } from "../src/cli.js";
import type { StepRequest, StepResult } from "../src/harness/types.js";
import { coreLayer, type PromptKey } from "../src/prompts/core.js";
import { startFollowUp } from "../src/run/follow-up.js";
import { RunStore } from "../src/run/store.js";
import { EventLog } from "../src/trace/log.js";
import { runFiles } from "../src/trace/paths.js";
import { factoryDir } from "../src/workspace/git.js";
import type { PullRequestClient, PullRequestComment, PullRequestReplyTarget } from "../src/workspace/ship.js";
import { put, sh } from "./support/git.js";
import { CONFIG, world } from "./support/e2e.js";

const PLAN_FILE = "openspec/changes/add-slugify/design.md";
/** The only sensitive paths in these tests, unless a test says otherwise. */
const SENSITIVE = { ...CONFIG, risk: { sensitivePaths: ["secrets/**"] } };

const read = (cwd: string, rel: string) => readFileSync(join(cwd, rel), "utf8");
const edit = (cwd: string, rel: string, change: (text: string) => string) => writeFileSync(join(cwd, rel), change(read(cwd, rel)));
const rename = (cwd: string) => edit(cwd, "lib.js", (t) => t.replace("exports.f1 = () => 1;", "const firstValue = () => 1;\nexports.f1 = firstValue;"));

const COMMENT: PullRequestComment = {
  id: "IC_one", body: "Could you take care of this?", url: "https://example.test/pr/1#comment-IC_one",
  createdAt: "2026-01-01T00:00:00Z", author: { login: "someone", bot: false },
};
type Kind = "behavior" | "test" | "other";
const fix = (kind: Kind) => ({ id: COMMENT.id, decision: "fix", kind, request: "Tidy up the helper.", explanation: "asked for" });

interface Agents {
  /** The reviewer's step that may write files. */
  write?: (cwd: string) => void | Promise<void>;
  code?: (cwd: string) => void | Promise<void>;
  review?: (cwd: string) => void | Promise<void>;
}

interface Options {
  config?: unknown;
  /** The kind of the one accepted request; without it the pull request has no comments. */
  request?: Kind;
  /** Files a person pushed to the pull request earlier, already on the run's branch. */
  branch?: Record<string, string>;
  /** Files pushed to the base branch; the host then reports a conflict. */
  base?: Record<string, string>;
}

/** A done run whose pull request has work for a round, and stand-ins for the agents and the host. */
async function setup(options: Options) {
  const w = await world({ config: options.config ?? SENSITIVE });
  await sh(w.repo, ["push", "-q", "origin", "main"]);
  expect(await main(["run", "add a slugify helper"], w.env())).toBe(0);
  const store = new RunStore(join(await factoryDir(w.repo), "runs"));
  const id = store.list().at(-1)!;
  const run = store.load(id);
  expect(run).toMatchObject({ state: "done", pullRequestUrl: "https://example.test/pr/1" });
  const { branch, path: worktree } = run.workspace!;
  const log = new EventLog(runFiles(store, id).events, id, { factory: "0.0.0" });

  /** A person's own clone of one of the remote's branches. */
  const person = async (on: string = branch) => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "person-")));
    await sh(dir, ["clone", "-q", "--branch", on, w.bare, "."]);
    await sh(dir, ["config", "user.email", "person@example.com"]);
    await sh(dir, ["config", "user.name", "Person"]);
    const commit = async (files: Record<string, string>) => {
      for (const [file, text] of Object.entries(files)) put(dir, file, text);
      await sh(dir, ["add", "-A"]);
      await sh(dir, ["commit", "-qm", `a person changes ${on}`]);
      return sh(dir, ["rev-parse", "HEAD"]);
    };
    const push = async (files: Record<string, string>) => {
      const sha = await commit(files);
      await sh(dir, ["push", "-q", "origin", on]);
      return sha;
    };
    return { dir, commit, push };
  };

  if (options.branch) {
    const sha = await (await person()).push(options.branch);
    await sh(worktree, ["fetch", "-q", "origin", branch]);
    await sh(worktree, ["merge", "-q", "--ff-only", sha]);
  }
  const baseHead = options.base ? await (await person("main")).push(options.base) : undefined;

  const head = () => sh(worktree, ["rev-parse", "HEAD"]);
  const pushed = () => sh(w.bare, ["rev-parse", `refs/heads/${branch}`]);
  const headBefore = await head();
  const pushedBefore = await pushed();
  const askedBefore = w.asked.length;
  const asked = () => w.asked.length - askedBefore;

  const agents: Agents = {};
  const steps: string[] = [];
  const replies: { target: PullRequestReplyTarget; body: string }[] = [];
  const done = (harness: "claude" | "codex", output: string): StepResult => ({ ok: true, output, exitCode: 0, timedOut: false, sessionRef: { harness, sessionId: `round${steps.length}` }, costUsd: 0.01, durationMs: 1, harnessVersion: "stub-1" });

  const cli = (...args: string[]) => {
    const env = w.env();
    const adapters = {
      claude: {
        ...env.adapters!.claude,
        run: async (req: StepRequest) => {
          if (req.system.includes(coreLayer("reviewer.triage" as PromptKey))) {
            steps.push("triage");
            return done("claude", JSON.stringify({ comments: [fix(options.request!)] }));
          }
          if (req.privilege !== "read-only") {
            steps.push("write");
            await agents.write?.(req.cwd);
            return done("claude", "written");
          }
          steps.push("review");
          await agents.review?.(req.cwd);
          return done("claude", JSON.stringify({ approve: true, comments: "", concerns: [] }));
        },
      },
      codex: {
        ...env.adapters!.codex,
        run: async (req: StepRequest) => {
          steps.push("code");
          await agents.code?.(req.cwd);
          return done("codex", "implemented");
        },
      },
    };
    const prClient: PullRequestClient = {
      ...env.prClient!,
      facts: async () => ({ state: "open", mergeable: options.base ? "conflicting" : "mergeable", threads: [], reviews: [], comments: options.request ? [COMMENT] : [] }),
      reply: async (_url, target, body) => void replies.push({ target, body }),
    };
    w.clearOutput();
    return main(args, w.env({ adapters, prClient }));
  };

  const round = async () => {
    startFollowUp(store, id, { maxRounds: 3, log });
    expect(await cli("resume", id)).toBe(0);
    return store.load(id);
  };

  /** Notes on the pull request that tell a person to run `approve`. */
  const notes = () => replies.filter((r) => r.body.includes(`approve ${id}`));
  const contains = (ancestor: string) => sh(w.bare, ["merge-base", "--is-ancestor", ancestor, `refs/heads/${branch}`]);

  /** Fails unless the round pushed the run's branch and ended, without asking anyone. */
  const expectPushed = async (after: ReturnType<RunStore["load"]>) => {
    expect(after.state).toBe("done");
    expect(after.followUp?.active).toBeUndefined();
    expect(await pushed()).toBe(await head());
    expect(await pushed()).not.toBe(pushedBefore);
    await contains(pushedBefore);
    expect(after.followUp?.lastPushedCommit).toBe(await pushed());
    expect(after.pullRequestUrl).toBe(run.pullRequestUrl);
    expect(w.prs).toHaveLength(1);
  };

  /** Fails unless the round stopped for a person with nothing of its own on the remote. */
  const expectWaiting = async (after: ReturnType<RunStore["load"]>, remote = pushedBefore) => {
    expect(after.state).toBe("awaiting_human");
    expect(after.followUp?.active).toBeDefined();
    expect(await pushed()).toBe(remote);
    expect(w.prs).toHaveLength(1);
  };

  return { w, store, id, run, worktree, branch, log, baseHead, headBefore, pushedBefore, head, pushed, asked, agents, steps, notes, contains, person, cli, round, expectPushed, expectWaiting };
}

describe("the policy guards every push", () => {
  it("scenario: the-final-checks-and-policy-guard-every-push/policy-is-auto - the changes are pushed without asking", async () => {
    const d = await setup({ request: "other" });
    d.agents.code = rename;

    const after = await d.round();

    await d.expectPushed(after);
    expect(read(d.worktree, "lib.js")).toContain("firstValue");
    expect(d.asked()).toBe(0);
    expect(d.notes()).toEqual([]);
  });

  it("scenario: the-final-checks-and-policy-guard-every-push/policy-is-auto - the run's earlier work and a person's commits are not the round's changes", async () => {
    // lib.js was written by the original run and secrets/theirs.txt is pushed by a person; the round touches neither.
    const d = await setup({ config: { ...CONFIG, risk: { sensitivePaths: ["lib.js", "secrets/**"] } }, request: "test" });
    const theirs = await (await d.person()).push({ "secrets/theirs.txt": "from a person\n" });
    d.agents.write = (cwd) => edit(cwd, "test/t1.test.js", (t) => `${t}// f1 returns one\n`);

    const after = await d.round();

    expect(after.state).toBe("done");
    expect(await d.pushed()).toBe(await d.head());
    expect(await d.pushed()).not.toBe(theirs);
    await d.contains(theirs);
    expect(d.asked()).toBe(0);
    expect(d.notes()).toEqual([]);
  });

  it("scenario: the-final-checks-and-policy-guard-every-push/sensitive-path-touched - nothing is pushed, a note names approve, and approve asks and pushes", async () => {
    const d = await setup({ request: "other" });
    d.agents.code = (cwd) => {
      rename(cwd);
      put(cwd, "secrets/token.txt", "placeholder\n");
    };

    const after = await d.round();

    await d.expectWaiting(after);
    expect(after.resumeTo).toBe("shipping");
    expect(after.reason).toMatch(/high/i);
    expect(d.asked()).toBe(0); // no prompt
    expect(d.notes()).toHaveLength(1);
    expect(d.notes()[0]!.target).toEqual({ kind: "conversation" });
    const agentSteps = [...d.steps];

    expect(await d.cli("approve", d.id)).toBe(0);

    await d.expectPushed(d.store.load(d.id));
    expect(d.asked()).toBe(2); // high risk: a person and a second reviewer
    expect(d.steps).toEqual(agentSteps); // approval does not build the round again
    expect(await sh(d.w.bare, ["show", `refs/heads/${d.branch}:secrets/token.txt`])).toBe("placeholder");
  });

  it("scenario: the-final-checks-and-policy-guard-every-push/sensitive-path-touched - a conflict the round resolved in a sensitive file counts", async () => {
    const d = await setup({ branch: { "secrets/token.txt": "from the branch\n" }, base: { "secrets/token.txt": "from the base\n" } });
    d.agents.code = (cwd) => writeFileSync(join(cwd, "secrets/token.txt"), "from the branch\nfrom the base\n");

    const after = await d.round();

    await d.expectWaiting(after);
    expect(after.resumeTo).toBe("shipping");
    expect(d.asked()).toBe(0);
    expect(d.notes()).toHaveLength(1);
  });

  it("scenario: the-final-checks-and-policy-guard-every-push/merged-base-changes-do-not-raise-risk - a sensitive and a very large file from the base are pushed without asking", async () => {
    const d = await setup({ base: { "secrets/from-base.txt": "placeholder\n", "big.txt": "line\n".repeat(2000) } });

    const after = await d.round();

    await d.expectPushed(after);
    await d.contains(d.baseHead!);
    expect(d.asked()).toBe(0);
    expect(d.notes()).toEqual([]);
  });
});

describe("the final checks guard every push", () => {
  it("scenario: the-final-checks-and-policy-guard-every-push/final-checks-fail - nothing is pushed and the run waits for a person", async () => {
    const d = await setup({ request: "test" });
    // A hex name needs no quoting where it is written into the generated test.
    const flagName = `sf-flag-${randomBytes(8).toString("hex")}`;
    const flag = join(tmpdir(), flagName);
    d.agents.write = (cwd) =>
      put(cwd, "test/flag.test.js", `require("node:test")("flag", () => { require("node:assert").ok(!require("node:fs").existsSync(require("node:path").join(require("node:os").tmpdir(), "${flagName}"))); });\n`);
    // The commands pass while the round is built, and fail from the review on.
    d.agents.review = () => writeFileSync(flag, "");

    try {
      const after = await d.round();

      expect(existsSync(flag)).toBe(true);
      await d.expectWaiting(after);
      expect(after.reason).toMatch(/final|check|test/i);
      expect(d.asked()).toBe(0);
      expect(d.log.read().filter((e) => e.gate === "final-verification").at(-1)?.ok).toBe(false);
    } finally {
      rmSync(flag, { force: true });
    }
  });
});

describe("commits pushed while the round is working", () => {
  it("scenario: the-branch-is-brought-up-to-date-without-rewriting-it/commit-pushed-during-the-round - the commit is brought in and pushed along", async () => {
    const d = await setup({ request: "other" });
    let theirs = "";
    d.agents.code = async (cwd) => {
      rename(cwd);
      theirs = await (await d.person()).push({ "NOTES.md": "from a person\n" });
    };

    const after = await d.round();

    expect(after.state).toBe("done");
    expect(await d.pushed()).toBe(await d.head());
    await d.contains(theirs);
    expect(read(d.worktree, "lib.js")).toContain("firstValue");
    expect(read(d.worktree, "NOTES.md")).toBe("from a person\n");
    expect(after.followUp?.lastPushedCommit).toBe(await d.pushed());
  });

  it("scenario: the-branch-is-brought-up-to-date-without-rewriting-it/commit-pushed-during-the-round - a commit pushed during the final checks makes them run again", async () => {
    const d = await setup({ request: "test" });
    const outside = mkdtempSync(join(tmpdir(), "hook-"));
    const checked = join(outside, "checked");
    const marker = join(outside, "push-now");
    const q = JSON.stringify;
    let clone = "";
    let theirs = "";
    // A check that records which commit it ran on and, once, lets the person push while it runs.
    d.agents.write = (cwd) =>
      put(cwd, "test/hook.test.js", `const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
require("node:test")("hook", () => {
  fs.appendFileSync(${q(checked)}, execFileSync("git", ["rev-parse", "HEAD"]));
  if (!fs.existsSync(${q(marker)})) return;
  const clone = fs.readFileSync(${q(marker)}, "utf8");
  fs.rmSync(${q(marker)});
  execFileSync("git", ["-C", clone, "push", "-q", "origin", ${q(d.branch)}]);
});
`);
    d.agents.review = async () => {
      if (clone) return;
      const p = await d.person();
      clone = p.dir;
      theirs = await p.commit({ "NOTES.md": "from a person\n" });
      writeFileSync(marker, clone);
    };

    const after = await d.round();

    expect(after.state).toBe("done");
    expect(existsSync(marker)).toBe(false);
    const final = await d.pushed();
    expect(final).toBe(await d.head());
    expect(final).not.toBe(theirs);
    await d.contains(theirs);
    expect(readFileSync(checked, "utf8").trim().split("\n").at(-1)).toBe(final);
  });

  it("scenario: the-branch-is-brought-up-to-date-without-rewriting-it/commit-pushed-during-the-round - checks that fail with the commit brought in stop the push", async () => {
    const d = await setup({ request: "other" });
    let theirs = "";
    d.agents.code = async (cwd) => {
      rename(cwd);
      theirs = await (await d.person()).push({ "test/theirs.test.js": `require("node:test")("theirs", () => { throw new Error("red"); });\n` });
    };

    const after = await d.round();

    await d.expectWaiting(after, theirs);
  });

  it.each([
    ["changes the approved plan", PLAN_FILE],
    ["conflicts with the round's work", "lib.js"],
  ])("scenario: the-branch-is-brought-up-to-date-without-rewriting-it/commit-pushed-during-the-round - a commit that %s goes to a person", async (_name, file) => {
    const d = await setup({ request: "other" });
    let theirs = "";
    d.agents.code = async (cwd) => {
      rename(cwd);
      theirs = await (await d.person()).push({ [file]: "replaced by a person\n" });
    };

    const after = await d.round();

    await d.expectWaiting(after, theirs);
    expect(await sh(d.worktree, ["status", "--porcelain"])).toBe(""); // no half-finished merge
  });

  it("scenario: the-branch-is-brought-up-to-date-without-rewriting-it/commit-pushed-during-the-round - a rewrite during the round is never forced over", async () => {
    const d = await setup({ request: "other" });
    let rewritten = "";
    d.agents.code = async (cwd) => {
      rename(cwd);
      const p = await d.person();
      await sh(p.dir, ["commit", "-q", "--amend", "-m", "reworded"]);
      await sh(p.dir, ["push", "-q", "--force", "origin", d.branch]);
      rewritten = await sh(p.dir, ["rev-parse", "HEAD"]);
    };

    const after = await d.round();

    await d.expectWaiting(after, rewritten);
  });
});
