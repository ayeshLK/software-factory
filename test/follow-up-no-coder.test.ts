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

// Answering a judged stop in a follow-up round. A round with no coder (every accepted request is about a test)
// refuses the code answer. Rounds are entered with startFollowUp and driven by `resume` and `approve`.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { main } from "../src/cli.js";
import type { StepRequest, StepResult } from "../src/harness/types.js";
import { coreLayer, type PromptKey } from "../src/prompts/core.js";
import { startFollowUp } from "../src/run/follow-up.js";
import { RunStore } from "../src/run/store.js";
import { roundHasNoCoder } from "../src/run/triage.js";
import { EventLog } from "../src/trace/log.js";
import { runFiles } from "../src/trace/paths.js";
import { factoryDir } from "../src/workspace/git.js";
import type { PullRequestClient, PullRequestComment } from "../src/workspace/ship.js";
import { sh } from "./support/git.js";
import { world } from "./support/e2e.js";

const TEST_REQUEST = "Also check that f1 returns a number.";
const SHOUT_REQUEST = "Export a shout function from lib.js that upper-cases its argument.";
const ASSERT = "REQUESTED-ASSERTION-31";
const NOTE = "PERSON-NOTE-57";

const NUMBER_TEST = `require("node:test")("number", () => require("node:assert").strictEqual(typeof require("../lib.js").f1(), "number"));\n`;
const SHOUT_TEST = `const test = require("node:test");
const assert = require("node:assert");
test("shout", () => { assert.strictEqual(require("../lib.js").shout("a"), "A"); });
`;
const OLD_ASSERTION = `strictEqual(typeof require("../lib.js").f1(), "number")`;
const NEW_ASSERTION = `strictEqual(require("../lib.js").f1(), 1)`;

type Phase = "triage" | "verify" | "code" | "review";
/** What the worktree held when a step began. */
interface Step { phase: Phase; req: StepRequest; numberTestThere: boolean; lib: string; shoutTest: string | undefined }

/**
 * A follow-up round that stopped for a person because the reviewer asked for a test on two reviews in a row.
 * With `coder`, the round also has a request that only the coder can meet; without it, its one request is a test.
 */
async function stopped({ coder }: { coder: boolean }) {
  const w = await world();
  expect(await main(["run", "add a slugify helper"], w.env())).toBe(0);
  const store = new RunStore(join(await factoryDir(w.repo), "runs"));
  const id = store.list().at(-1)!;
  const run = store.load(id);
  const log = new EventLog(runFiles(store, id).events, id, { factory: "0.0.0" });
  const worktree = run.workspace!.path;
  const headBefore = await sh(worktree, ["rev-parse", "HEAD"]);

  const request = coder ? SHOUT_REQUEST : TEST_REQUEST;
  const comment: PullRequestComment = { id: "IC_one", body: "Could you take care of this?", url: "https://example.test/pr/1#comment-IC_one", createdAt: "2026-01-01T00:00:00Z", author: { login: "someone", bot: false } };
  const decision = { id: "IC_one", decision: "fix", kind: coder ? "behavior" : "test", request, explanation: "asked for" };

  const steps: Step[] = [];
  // Set by a test that wants the tester to change a line of the test it wrote before.
  const tester = { changesAssertion: false };
  const seen = { triage: 0, verify: 0, code: 0, review: 0 };
  const count = (phase: Phase) => seen[phase];
  const done = (harness: "claude" | "codex", output: string): StepResult => ({ ok: true, output, exitCode: 0, timedOut: false, sessionRef: { harness, sessionId: `round${steps.length}` }, costUsd: 0.01, durationMs: 1, harnessVersion: "stub-1" });
  const record = (phase: Phase, req: StepRequest) => {
    seen[phase]++;
    const text = (file: string) => (existsSync(join(worktree, file)) ? readFileSync(join(worktree, file), "utf8") : undefined);
    steps.push({ phase, req, numberTestThere: existsSync(join(req.cwd, "test/number.test.js")), lib: text("lib.js")!, shoutTest: text("test/shout.test.js") });
  };
  const base = w.env();
  const adapters = {
    claude: {
      ...base.adapters!.claude,
      canDenyRead: async () => true,
      run: async (req: StepRequest) => {
        const phase: Phase = req.system.includes(coreLayer("reviewer.triage" as PromptKey)) ? "triage" : req.privilege === "read-only" ? "review" : "verify";
        if (req.prompt.startsWith("PHASE: JUDGE")) return done("claude", JSON.stringify({ fault: "code", note: "", why: "stub" }));
        record(phase, req);
        if (phase === "triage") return done("claude", JSON.stringify({ comments: [decision] }));
        if (phase === "verify") {
          const n = count("verify");
          if (coder) writeFileSync(join(req.cwd, "test/shout.test.js"), `${SHOUT_TEST}// version ${n}\n`);
          else {
            const source = tester.changesAssertion ? NUMBER_TEST.replace(OLD_ASSERTION, NEW_ASSERTION) : NUMBER_TEST;
            writeFileSync(join(req.cwd, "test/number.test.js"), `${source}// version ${n}\n`);
          }
          return done("claude", "tests written");
        }
        const asks = count("review") <= 2;
        return done("claude", JSON.stringify({ approve: !asks, comments: "", tests: asks ? [{ for: request, assert: ASSERT }] : [], concerns: [] }));
      },
    },
    codex: {
      ...base.adapters!.codex,
      run: async (req: StepRequest) => {
        record("code", req);
        const lib = join(req.cwd, "lib.js");
        const text = readFileSync(lib, "utf8");
        writeFileSync(lib, text.includes("shout") ? `${text}// again\n` : `${text}exports.shout = (s) => s.toUpperCase();\n`);
        return done("codex", "implemented");
      },
    },
  };
  const prClient: PullRequestClient = {
    ...base.prClient!,
    facts: async () => ({ state: "open", mergeable: "mergeable", threads: [], reviews: [], comments: [comment] }),
  };
  const env = () => w.env({ adapters, prClient });

  startFollowUp(store, id, { maxRounds: 3, log });
  w.clearOutput();
  expect(await main(["resume", id], env())).toBe(0);
  const stopOutput = w.stdout() + w.stderr();

  expect(store.load(id), w.stderr()).toMatchObject({ state: "awaiting_human", judgement: {} });
  expect(steps.map((s) => s.phase)).toEqual(coder ? ["triage", "verify", "code", "review", "verify", "review"] : ["triage", "verify", "review", "verify", "review"]);
  const before = steps.length;

  const cli = async (...args: string[]) => {
    w.clearOutput();
    return main(args, env());
  };
  const approve = (...args: string[]) => cli("approve", id, ...args);
  const later = () => steps.slice(before);
  const phases = () => later().map((s) => s.phase);
  const events = () => readFileSync(runFiles(store, id).events, "utf8");
  const newCommits = async () => Number(await sh(worktree, ["rev-list", "--count", `${headBefore}..HEAD`]));

  return { w, store, id, worktree, request, stopOutput, tester, cli, approve, later, phases, events, newCommits };
}

type Stopped = Awaited<ReturnType<typeof stopped>>;

/** `--fault code` is refused, the message names what is accepted, and nothing at all has happened. */
async function refusesCode(t: Stopped, ...extra: string[]) {
  const record = t.store.load(t.id);
  const trace = t.events();
  const status = await sh(t.worktree, ["status", "--porcelain", "--untracked-files=all"]);
  const ran = t.later().length;

  expect(await t.approve("--fault", "code", ...extra)).not.toBe(0);

  const message = t.w.stderr();
  expect(message).toContain("--fault test");
  expect(message).toContain("--fault both");
  expect(message).toMatch(new RegExp(`without [\`'"]?(a |naming a )?--fault|approve ${t.id}(?![\\w-]| --fault)`));
  expect(t.later()).toHaveLength(ran);
  expect(t.events()).toBe(trace);
  expect(t.store.load(t.id)).toEqual(record);
  expect(await sh(t.worktree, ["status", "--porcelain", "--untracked-files=all"])).toBe(status);
}

/** The first step after the answer is the tester, in a private copy that cannot read the run's worktree. */
function privateTester(t: Stopped): StepRequest {
  const first = t.later()[0];
  expect(first?.phase).toBe("verify");
  expect(first!.req.cwd).not.toBe(t.worktree);
  expect(first!.req.denyRead).toContain(t.worktree);
  return first!.req;
}

describe("a round with no coder refuses the code answer", () => {
  // scenario: a-round-with-no-coder-refuses-the-code-answer/code-answer-refused
  it.each([
    ["without a note", []],
    ["with a note", ["--note", NOTE]],
  ])("refuses --fault code %s and changes nothing", async (_name, extra) => {
    const t = await stopped({ coder: false });
    await refusesCode(t, ...extra);
  });

  // scenario: a-round-with-no-coder-refuses-the-code-answer/answer-after-a-refusal, a-person-can-name-the-fault/answer-names-the-tester
  it("takes a test answer after a refusal, and gives the private tester the requests and the note", async () => {
    const t = await stopped({ coder: false });
    await refusesCode(t, "--note", "REFUSED-NOTE-88");
    // The reviewer's one round is used up and the request names no scenario: a person's answer needs neither.
    t.tester.changesAssertion = true;

    expect(await t.approve("--fault", "test", "--note", NOTE), t.w.stderr()).toBe(0);

    const tester = privateTester(t);
    expect(tester.prompt).toContain(TEST_REQUEST);
    expect(tester.prompt).toContain(ASSERT);
    expect(tester.prompt).toContain(NOTE);
    expect(tester.prompt).not.toContain("REFUSED-NOTE-88");
    expect(t.phases()).not.toContain("code");
    const after = t.store.load(t.id);
    expect(after.state).toBe("done");
    expect(after.testChanges).toContainEqual(expect.objectContaining({
      taskId: "follow-up",
      by: "person",
      file: "test/number.test.js",
      removed: expect.arrayContaining([expect.stringContaining(OLD_ASSERTION)]),
      added: expect.arrayContaining([expect.stringContaining(NEW_ASSERTION)]),
    }));
  });

  // scenario: a-round-with-no-coder-refuses-the-code-answer/both-in-such-a-round
  it("acts on both as on test: the private tester is asked and no coder runs", async () => {
    const t = await stopped({ coder: false });
    expect(roundHasNoCoder(t.store, t.store.load(t.id))).toBe(true);

    expect(await t.approve("--fault", "both"), t.w.stderr()).toBe(0);

    const tester = privateTester(t);
    expect(tester.prompt).toContain(TEST_REQUEST);
    expect(tester.prompt).toContain(ASSERT);
    expect(t.phases()).not.toContain("code");
    expect(t.store.load(t.id).state).toBe("done");
  });

  // scenario: a-round-with-no-coder-refuses-the-code-answer/commands-shown
  it("offers only test and both in the stop message and in status", async () => {
    const t = await stopped({ coder: false });
    expect(await t.cli("status", t.id)).toBe(0);
    const status = t.w.stdout();

    for (const shown of [t.stopOutput, t.store.load(t.id).reason!, status]) {
      expect(shown).toContain("--fault test|both");
      expect(shown).not.toMatch(/--fault[ =]code|code\|test/);
    }
  });

  // scenario: a-round-with-no-coder-refuses-the-code-answer/round-with-a-coder, a-person-can-name-the-fault/answer-names-the-coder
  it("still offers and accepts code where the round has a coder", async () => {
    const t = await stopped({ coder: true });
    expect(roundHasNoCoder(t.store, t.store.load(t.id))).toBe(false);
    expect(t.stopOutput).toContain("--fault code|test|both");
    expect(await t.cli("status", t.id)).toBe(0);
    expect(t.w.stdout()).toContain("--fault code|test|both");

    const accepted = `${SHOUT_TEST}// version 2\n`;
    expect(await t.newCommits()).toBe(0); // the work of the stopped attempt is not committed yet

    expect(await t.approve("--fault", "code", "--note", NOTE), t.w.stderr()).toBe(0);

    expect(t.phases()).toEqual(["code", "review"]);
    const coder = t.later()[0]!;
    expect(coder.req.prompt).toContain(NOTE);
    expect(coder.req.cwd).toBe(t.worktree);
    expect(coder.lib).toContain("exports.shout");
    expect(coder.shoutTest).toBe(accepted);
    expect(t.store.load(t.id).state).toBe("done");
    expect(await t.newCommits()).toBe(1);
    const committed = await sh(t.worktree, ["show", "HEAD:lib.js"]);
    expect(committed).toContain("exports.shout");
    expect(committed).toContain("// again");
    expect(await sh(t.worktree, ["show", "HEAD:test/shout.test.js"])).toBe(accepted.trim());
  });

  // scenario: a-person-can-name-the-fault/plain-approval
  it("starts the task again from its last commit on a plain approval after a refusal", async () => {
    const t = await stopped({ coder: false });
    await refusesCode(t);

    expect(await t.approve(), t.w.stderr()).toBe(0);

    const first = t.later()[0]!;
    expect(first.phase).toBe("verify");
    expect(first.numberTestThere).toBe(false); // the uncommitted work of the stopped attempt is gone
    expect(t.store.load(t.id).state).toBe("done");
  });

  // scenario: a-person-can-name-the-fault/work-changed-while-waiting
  it("refuses code for the round before comparing the work, and test because the work changed", async () => {
    const t = await stopped({ coder: false });
    writeFileSync(join(t.worktree, "lib.js"), "// by hand\n");

    await refusesCode(t);
    expect(t.w.stderr()).not.toContain("changed while it waited");

    expect(await t.approve("--fault", "test")).not.toBe(0);
    expect(t.w.stderr()).toContain("changed while it waited");
    expect(t.store.load(t.id).state).toBe("awaiting_human");
    expect(t.later()).toHaveLength(0);
  });
});

describe("a code answer saved earlier never reaches the tester", () => {
  // scenario: a-code-answer-saved-earlier-never-reaches-the-tester/saved-answer-resumed
  it("reviews the work as it is and completes the round, with no tester step", async () => {
    const t = await stopped({ coder: false });
    const run = t.store.load(t.id);
    t.store.save({
      ...run,
      judgement: { ...run.judgement!, answer: "code", note: NOTE },
      tasks: run.tasks.map((task) => (task.id === run.judgement!.taskId ? { ...task, status: "pending" as const, attempts: 0 } : task)),
    });
    t.store.resolveHuman(t.id);

    expect(await t.cli("resume", t.id), t.w.stderr()).toBe(0);

    expect(t.phases()).toEqual(["review"]);
    const after = t.store.load(t.id);
    expect(after.state).toBe("done");
    expect(after.followUp?.active).toBeUndefined();
    expect(await t.newCommits()).toBe(1);
  });
});
