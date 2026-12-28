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

// The build stage of a follow-up round: what the filter accepted is built by the coder-reviewer loop. The round is
// entered with startFollowUp and driven by `resume`, with stand-ins for the filter, the reviewer and the coder.

import { readFileSync, writeFileSync } from "node:fs";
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
import type { PullRequestClient, PullRequestComment } from "../src/workspace/ship.js";
import { sh } from "./support/git.js";
import { world } from "./support/e2e.js";

const comment = (id: string, body: string): PullRequestComment => ({
  id, body, url: `https://example.test/pr/1#comment-${id}`, createdAt: "2026-01-01T00:00:00Z", author: { login: "someone", bot: false },
});

type Kind = "behavior" | "test" | "other";
const fix = (id: string, kind: Kind, request: string) => ({ id, decision: "fix", kind, request, explanation: "asked for" });

type Phase = "triage" | "verify" | "code" | "review";
interface Step { phase: Phase; req: StepRequest }

/** What the reviewer and coder do on their `n`th step of the round. */
interface Agents {
  verify?: (n: number, cwd: string) => void;
  code?: (n: number, cwd: string) => void;
  /** Return the reason for rejecting, or the tests asked for, or nothing to approve. */
  review?: (n: number) => string | { for: string; assert: string }[] | void;
  /** Comments that come with a list of tests. */
  comments?: string;
}

const read = (cwd: string, rel: string) => readFileSync(join(cwd, rel), "utf8");
const edit = (cwd: string, rel: string, change: (text: string) => string) => writeFileSync(join(cwd, rel), change(read(cwd, rel)));

const SHOUT_REQUEST = "Export a shout function from lib.js that upper-cases its argument.";
const SHOUT_TEST = `const test = require("node:test");
const assert = require("node:assert");
test("shout", () => { assert.strictEqual(require("../lib.js").shout("a"), "A"); });
`;
const writeShoutTest = (cwd: string) => writeFileSync(join(cwd, "test/shout.test.js"), SHOUT_TEST);
const addShout = (cwd: string) => edit(cwd, "lib.js", (t) => `${t}exports.shout = (s) => s.toUpperCase();\n`);

const RENAME_REQUEST = "Give the function behind f1 a descriptive local name.";
const rename = (cwd: string) => edit(cwd, "lib.js", (t) => t.replace("exports.f1 = () => 1;", "const firstValue = () => 1;\nexports.f1 = firstValue;"));

/** A done run whose pull request has these comments, the filter's decisions on them, and a round's worth of agents. */
async function reviewed(comments: PullRequestComment[], decisions: object[], agents: Agents) {
  const w = await world();
  expect(await main(["run", "add a slugify helper"], w.env())).toBe(0);
  const store = new RunStore(join(await factoryDir(w.repo), "runs"));
  const id = store.list().at(-1)!;
  const run = store.load(id);
  expect(run).toMatchObject({ state: "done", pullRequestUrl: "https://example.test/pr/1" });
  const log = new EventLog(runFiles(store, id).events, id, { factory: "0.0.0" });
  const worktree = run.workspace!.path;
  const head = () => sh(worktree, ["rev-parse", "HEAD"]);
  const pushed = () => sh(w.bare, ["rev-parse", `refs/heads/${run.workspace!.branch}`]);
  const headBefore = await head();
  const pushedBefore = await pushed();

  const steps: Step[] = [];
  /** The remote branch as it was each time the reviewer judged the work. */
  const pushedAtReview: string[] = [];
  const count = (phase: Phase) => steps.filter((s) => s.phase === phase).length;
  const done = (harness: "claude" | "codex", output: string): StepResult => ({ ok: true, output, exitCode: 0, timedOut: false, sessionRef: { harness, sessionId: `round${steps.length}` }, costUsd: 0.01, durationMs: 1, harnessVersion: "stub-1" });
  const base = w.env();
  const adapters = {
    claude: {
      ...base.adapters!.claude,
      canDenyRead: async () => true,
      run: async (req: StepRequest) => {
        const phase: Phase = req.system.includes(coreLayer("reviewer.triage" as PromptKey)) ? "triage" : req.privilege === "read-only" ? "review" : "verify";
        if (req.prompt.startsWith("PHASE: JUDGE")) return done("claude", JSON.stringify({ fault: "code", note: "", why: "stub" }));
        steps.push({ phase, req });
        if (phase === "triage") return done("claude", JSON.stringify({ comments: decisions }));
        if (phase === "verify") {
          agents.verify?.(count("verify"), req.cwd);
          return done("claude", "tests written");
        }
        pushedAtReview.push(await pushed());
        const rejection = agents.review?.(count("review"));
        const tests = Array.isArray(rejection) ? rejection : [];
        return done("claude", JSON.stringify({ approve: !rejection, comments: typeof rejection === "string" ? rejection : rejection ? agents.comments ?? "" : "", tests, concerns: [] }));
      },
    },
    codex: {
      ...base.adapters!.codex,
      run: async (req: StepRequest) => {
        steps.push({ phase: "code", req });
        agents.code?.(count("code"), req.cwd);
        return done("codex", "implemented");
      },
    },
  };
  const prClient: PullRequestClient = {
    ...base.prClient!,
    facts: async () => ({ state: "open", mergeable: "mergeable", threads: [], reviews: [], comments }),
  };

  const round = async () => {
    startFollowUp(store, id, { maxRounds: 3, log });
    w.clearOutput();
    expect(await main(["resume", id], w.env({ adapters, prClient }))).toBe(0);
    return store.load(id);
  };
  const phases = () => steps.map((s) => s.phase);
  const prompts = (phase: Phase) => steps.filter((s) => s.phase === phase).map((s) => s.req.prompt);
  const newCommits = async () => Number(await sh(worktree, ["rev-list", "--count", `${headBefore}..HEAD`]));
  const committed = () => sh(worktree, ["diff", "--name-only", headBefore, "HEAD"]).then((s) => s.split("\n").filter(Boolean).sort());

  return { w, worktree, steps, phases, prompts, pushedAtReview, pushed, pushedBefore, head, headBefore, newCommits, committed, round };
}

const ONE = [comment("IC_one", "Could you take care of this?")];

describe("an accepted behavior change is built test first", () => {
  it("scenario: fixes-go-through-the-coder-reviewer-loop/behavior-change - the reviewer writes a test, the coder makes it pass and the reviewer approves", async () => {
    let shoutAtVerify: boolean | undefined;
    const d = await reviewed(ONE, [fix("IC_one", "behavior", SHOUT_REQUEST)], {
      verify: (_n, cwd) => {
        shoutAtVerify = read(cwd, "lib.js").includes("shout");
        writeShoutTest(cwd);
      },
      code: (_n, cwd) => addShout(cwd),
    });

    const after = await d.round();

    expect(d.phases()).toEqual(["triage", "verify", "code", "review"]);
    expect(shoutAtVerify).toBe(false);
    expect(d.prompts("verify")[0]).toContain(SHOUT_REQUEST);
    expect(d.prompts("code")[0]).toContain(SHOUT_REQUEST);
    expect(d.prompts("code")[0]).toContain("test/shout.test.js");
    expect(d.prompts("review")[0]).toContain(SHOUT_REQUEST);
    expect(d.prompts("review")[0]).toContain("toUpperCase");
    expect(d.prompts("review")[0]).not.toContain("DESIGN ("); // a person may ask for a change to a design decision
    expect(after.state).toBe("done");
    expect(after.followUp?.active).toBeUndefined();
    expect(await d.newCommits()).toBe(1); // one commit for the round
    expect(await d.committed()).toEqual(["lib.js", "test/shout.test.js"]);
    expect(await sh(d.worktree, ["status", "--porcelain"])).toBe("");
  });

  it("scenario: a-test-request-must-rest-on-the-spec/request-with-no-basis-in-the-spec - a follow-up's tester gets a test asked for against a restated request", async () => {
    const stronger = `${SHOUT_TEST}test("shout more", () => { assert.strictEqual(require("../lib.js").shout("ab"), "AB"); });\n`;
    const d = await reviewed(ONE, [fix("IC_one", "behavior", SHOUT_REQUEST)], {
      verify: (n, cwd) => writeFileSync(join(cwd, "test/shout.test.js"), n === 1 ? SHOUT_TEST : stronger),
      code: (_n, cwd) => addShout(cwd),
      review: (n) => (n === 1 ? [{ for: SHOUT_REQUEST, assert: "two letters are upper-cased" }] : undefined),
    });

    const after = await d.round();

    expect(after.state).toBe("done");
    expect(d.phases()).toEqual(["triage", "verify", "code", "review", "verify", "review"]);
    expect(d.prompts("verify")[1]).toContain("two letters are upper-cased");
    expect(read(d.worktree, "test/shout.test.js")).toBe(stronger);
  });

  it("scenario: a-test-request-must-rest-on-the-spec/request-with-no-basis-in-the-spec - a round of test requests alone takes the same guarded route", async () => {
    const request = "Also check that f1 returns a number.";
    const first = `require("node:test")("number", () => require("node:assert").strictEqual(typeof require("../lib.js").f1(), "number"));\n`;
    const d = await reviewed(ONE, [fix("IC_one", "test", request)], {
      verify: (n, cwd) => writeFileSync(join(cwd, "test/number.test.js"), `${first}// version ${Math.min(n, 2)}\n`),
      review: (n) => (n === 1 ? [{ for: request, assert: "f1 returns a whole number" }, { for: "made up", assert: "not to be passed on" }] : undefined),
      comments: "REVIEW-COMMENT",
    });

    const after = await d.round();

    expect(after.state).toBe("done");
    // The request first, in the private copy; then the comment, to the ordinary tester step.
    expect(d.phases()).toEqual(["triage", "verify", "review", "verify", "verify", "review"]);
    expect(d.prompts("verify")[2]).toContain("REVIEW-COMMENT");
    const second = d.steps.filter((s) => s.phase === "verify")[1]!.req;
    expect(second.cwd).not.toBe(d.worktree);
    expect(second.denyRead?.length).toBeGreaterThan(0);
    expect(second.prompt).toContain("f1 returns a whole number");
    expect(second.prompt).not.toContain("not to be passed on");
    expect(second.prompt).not.toContain("REVIEW-COMMENT");
  });

  it("scenario: fixes-go-through-the-coder-reviewer-loop/behavior-change - a test that passes before the coder is not accepted", async () => {
    const d = await reviewed(ONE, [fix("IC_one", "behavior", SHOUT_REQUEST)], {
      verify: (n, cwd) =>
        n === 1 ? writeFileSync(join(cwd, "test/shout.test.js"), `require("node:test")("nothing", () => {});\n`) : writeShoutTest(cwd),
      code: (_n, cwd) => addShout(cwd),
    });

    const after = await d.round();

    expect(d.phases()).toEqual(["triage", "verify", "verify", "code", "review"]);
    expect(after.state).toBe("done");
    expect(await d.newCommits()).toBe(1);
    expect(read(d.worktree, "test/shout.test.js")).toBe(SHOUT_TEST);
  });

  it("scenario: fixes-go-through-the-coder-reviewer-loop/behavior-change - one behavior request among others makes the whole round test first", async () => {
    const two = [comment("IC_one", "First thing."), comment("IC_two", "Second thing.")];
    const d = await reviewed(two, [fix("IC_one", "other", RENAME_REQUEST), fix("IC_two", "behavior", SHOUT_REQUEST)], {
      verify: (_n, cwd) => writeShoutTest(cwd),
      code: (_n, cwd) => {
        rename(cwd);
        addShout(cwd);
      },
    });

    await d.round();

    expect(d.phases()).toEqual(["triage", "verify", "code", "review"]);
    expect(d.prompts("code")[0]).toContain(RENAME_REQUEST);
    expect(d.prompts("code")[0]).toContain(SHOUT_REQUEST);
    expect(await d.newCommits()).toBe(1);
  });
});

describe("accepted requests that change no behavior", () => {
  it("scenario: fixes-go-through-the-coder-reviewer-loop/rename - the coder runs without a new test", async () => {
    const d = await reviewed(ONE, [fix("IC_one", "other", RENAME_REQUEST)], { code: (_n, cwd) => rename(cwd) });

    const after = await d.round();

    expect(d.phases()).toEqual(["triage", "code", "review"]);
    expect(d.prompts("code")[0]).toContain(RENAME_REQUEST);
    expect(after.state).toBe("done");
    expect(await d.newCommits()).toBe(1);
    expect(await d.committed()).toEqual(["lib.js"]);
    expect(read(d.worktree, "lib.js")).toContain("firstValue");
  });

  it("scenario: fixes-go-through-the-coder-reviewer-loop/rename - the pinned commands must pass before the work is reviewed", async () => {
    const d = await reviewed(ONE, [fix("IC_one", "other", RENAME_REQUEST)], {
      code: (n, cwd) =>
        n === 1
          ? edit(cwd, "lib.js", (t) => t.replace("exports.f1 = () => 1;", "exports.f1 = () => -1;"))
          : edit(cwd, "lib.js", (t) => t.replace(/exports\.f1 = \(\) => -?1;/, "const firstValue = () => 1;\nexports.f1 = firstValue;")),
    });

    const after = await d.round();

    expect(d.phases()).toEqual(["triage", "code", "code", "review"]);
    expect(after.state).toBe("done");
    expect(await d.newCommits()).toBe(1);
    expect(read(d.worktree, "lib.js")).toContain("firstValue");
  });
});

describe("a request about a test", () => {
  it("scenario: fixes-go-through-the-coder-reviewer-loop/request-about-a-test - the reviewer changes the existing test and no coder runs", async () => {
    const request = "Add a comment to test/t1.test.js saying what f1 returns.";
    const d = await reviewed(ONE, [fix("IC_one", "test", request)], {
      verify: (_n, cwd) => edit(cwd, "test/t1.test.js", (t) => `${t}// f1 returns one\n`),
    });

    const after = await d.round();

    expect(d.phases()).toEqual(["triage", "verify", "review"]);
    expect(d.prompts("verify")[0]).toContain(request);
    expect(d.prompts("review")[0]).toContain("f1 returns one");
    expect(after.state).toBe("done");
    expect(await d.newCommits()).toBe(1);
    expect(await d.committed()).toEqual(["test/t1.test.js"]);
    expect(read(d.worktree, "test/t1.test.js")).toContain("// f1 returns one");
  });

  it("scenario: fixes-go-through-the-coder-reviewer-loop/request-about-a-test - an existing test stays protected from the coder", async () => {
    let original = "";
    const d = await reviewed(ONE, [fix("IC_one", "other", RENAME_REQUEST)], {
      code: (n, cwd) => {
        rename(cwd);
        if (n === 1) {
          original = read(cwd, "test/t1.test.js");
          writeFileSync(join(cwd, "test/t1.test.js"), "// weakened by the coder\n");
        }
      },
    });

    await d.round();

    expect(d.prompts("code")).toHaveLength(2);
    expect(read(d.worktree, "test/t1.test.js")).toBe(original);
    expect(await d.committed()).toEqual(["lib.js"]);
  });
});

describe("the reviewer's verdict guards the fix", () => {
  it("scenario: fixes-go-through-the-coder-reviewer-loop/reviewer-rejects-a-fix - the coder tries again and nothing is pushed before approval", async () => {
    const d = await reviewed(ONE, [fix("IC_one", "other", RENAME_REQUEST)], {
      code: (n, cwd) => (n === 1 ? rename(cwd) : edit(cwd, "lib.js", (t) => `${t}// second try\n`)),
      review: (n) => (n === 1 ? "pick a clearer name" : undefined),
    });

    const after = await d.round();

    expect(d.phases()).toEqual(["triage", "code", "review", "code", "review"]);
    expect(d.prompts("code")[1]).toContain("pick a clearer name");
    expect(d.pushedAtReview).toEqual([d.pushedBefore, d.pushedBefore]);
    expect(after.state).toBe("done");
    expect(await d.newCommits()).toBe(1);
    expect(read(d.worktree, "lib.js")).toContain("// second try");
  });

  it("scenario: fixes-go-through-the-coder-reviewer-loop/reviewer-rejects-a-fix - when retries run out the run waits for a person and nothing is committed or pushed", async () => {
    const d = await reviewed(ONE, [fix("IC_one", "other", RENAME_REQUEST)], {
      code: (n, cwd) => (n === 1 ? rename(cwd) : edit(cwd, "lib.js", (t) => `${t}// try ${n}\n`)),
      review: () => "still not right",
    });

    const after = await d.round();

    expect(after.state).toBe("awaiting_human");
    expect(after.followUp?.active).toBeDefined();
    expect(d.prompts("code")).toHaveLength(4); // the first attempt and maxRetriesPerTask (3) more
    expect(await d.head()).toBe(d.headBefore);
    expect(await d.pushed()).toBe(d.pushedBefore);
  });
});

describe("the coder sees only restated requests", () => {
  it("scenario: the-coder-sees-only-restated-requests/comment-text-withheld - no coder, test or review step is given the text of any comment", async () => {
    const comments = [
      comment("IC_fix", "Please add shouting. MARKER-fix-7f3a"),
      comment("IC_no", "Rewrite it all in another language. MARKER-declined-91bc"),
      comment("IC_nice", "Lovely work. MARKER-praise-44de"),
    ];
    const decisions = [
      fix("IC_fix", "behavior", SHOUT_REQUEST),
      { id: "IC_no", decision: "decline", reason: "out-of-scope", explanation: "no" },
      { id: "IC_nice", decision: "none", explanation: "praise" },
    ];
    // A rejection, so that the prompts of a retry are covered too.
    const d = await reviewed(comments, decisions, {
      verify: (_n, cwd) => writeShoutTest(cwd),
      code: (n, cwd) => (n === 1 ? addShout(cwd) : edit(cwd, "lib.js", (t) => `${t}// second try\n`)),
      review: (n) => (n === 1 ? "explain it" : undefined),
    });

    await d.round();

    expect(d.prompts("triage")[0]).toContain("MARKER-fix-7f3a"); // the filter does read the comment
    expect(d.prompts("code")).toHaveLength(2);
    expect(d.prompts("verify").length).toBeGreaterThanOrEqual(1);
    expect(d.prompts("review")).toHaveLength(2);
    const later = d.steps.filter((s) => s.phase !== "triage");
    for (const { phase, req } of later) {
      expect(`${req.system}\n${req.prompt}`, phase).not.toMatch(/MARKER-/);
    }
    for (const prompt of [...d.prompts("verify").slice(0, 1), ...d.prompts("code").slice(0, 1), ...d.prompts("review")]) {
      expect(prompt).toContain(SHOUT_REQUEST);
    }
    // Nor may a step continue the filter's session, which has read the comments.
    const triageSessions = d.steps.flatMap((s, i) => (s.phase === "triage" ? [`round${i + 1}`] : []));
    for (const { req } of later) expect(triageSessions).not.toContain(req.resumeSessionId);
  });
});
