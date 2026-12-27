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

// The contract these tests set for the loop shared by plan tasks and follow-up rounds:
//
//   src/pipeline/loop.ts
//     runWorkItem(input, item): Promise<TaskOutcome>
//       input: what runTask takes, without `plan` and `task`, plus an optional `signal: AbortSignal`
//       item:  { id,                // the run's task record used for attempts and the trace
//                plan,              // what scenario claims are checked against
//                testsFirst,        // whether the reviewer writes failing tests before the coder
//                claimsRequired,    // whether tests must claim a scenario (unknown claims always fail)
//                prompts: { verify(feedback?), code(acceptanceFiles, feedback?), review(diff), supersede(paths) },
//                onSuccess({ attempts, concerns }): Promise<string> }   // returns the commit

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runWorkItem } from "../src/pipeline/loop.js";
import { BudgetsSchema } from "../src/schemas/config.js";
import { runFiles } from "../src/trace/paths.js";
import { sh } from "./support/git.js";
import { agents, APPROVE, BAD_IMPL, GOOD_IMPL, setup, write } from "./support/pipeline.js";

type Setup = Awaited<ReturnType<typeof setup>>;
type Agents = ReturnType<typeof agents>;

const NEW_TEST = `const test = require("node:test");
const assert = require("node:assert");
test("slugify", () => {
  assert.strictEqual(require("../slug.js").slugify("Hello, World!"), "hello-world");
});
`;
const EXISTING_TEST = `const test = require("node:test");
const assert = require("node:assert");
test("existing", () => {
  assert.strictEqual(require("../slug.js").slugify("Hello, World!"), "hello-world");
});
`;
const RENAMED_IMPL = `const toSlug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");\nexports.slugify = toSlug;\n`;

/** A committed implementation with a passing test, as on the branch of an open pull request. */
async function shipped(t: Setup): Promise<string> {
  write(t.ws.path, "slug.js", GOOD_IMPL);
  write(t.ws.path, "test/existing.test.js", EXISTING_TEST);
  await sh(t.ws.path, ["add", "slug.js", "test/existing.test.js"]);
  await sh(t.ws.path, ["commit", "-qm", "shipped"]);
  return sh(t.ws.path, ["rev-parse", "HEAD"]);
}

function work(t: Setup, options: { testsFirst: boolean; claimsRequired: boolean }) {
  const successes: { attempts: number; concerns: string[] }[] = [];
  const item = {
    id: "1.1",
    plan: t.plan,
    ...options,
    prompts: {
      verify: (feedback?: string) => `PHASE: VERIFY\nITEM-VERIFY\n${feedback ?? ""}`,
      code: (files: readonly string[], feedback?: string) => `PHASE: CODE\nITEM-CODE\nFILES: ${files.join(", ")}\n${feedback ?? ""}`,
      review: (diff: string) => `PHASE: REVIEW\nITEM-REVIEW\n${diff}`,
      supersede: (paths: readonly string[]) => `PHASE: SUPERSEDE\n${paths.join(", ")}`,
    },
    onSuccess: async (info: { attempts: number; concerns: string[] }) => {
      successes.push(info);
      await sh(t.ws.path, ["add", "-A"]);
      await sh(t.ws.path, ["commit", "-qm", "work item done"]);
      return sh(t.ws.path, ["rev-parse", "HEAD"]);
    },
  };
  const go = (a: Agents, signal?: AbortSignal) =>
    runWorkItem(
      {
        store: t.store, runId: t.runId, workspace: t.ws, coder: a.coder, reviewer: a.reviewer, log: t.log, signal,
        budgets: BudgetsSchema.parse({ maxRetriesPerTask: 2 }), evidenceDir: runFiles(t.store, t.runId).evidence,
      },
      item,
    );
  return { go, successes };
}

const head = (t: Setup) => sh(t.ws.path, ["rev-parse", "HEAD"]);
const read = (t: Setup, rel: string) => readFileSync(join(t.ws.path, rel), "utf8");
const RENAME = { testsFirst: false, claimsRequired: false };
const BEHAVIOR = { testsFirst: true, claimsRequired: false };

describe("shared build loop: a work item with no tests-first phase", () => {
  it("scenario: fixes-go-through-the-coder-reviewer-loop/rename - runs the coder and reviewer with no new test", async () => {
    const t = await setup();
    await shipped(t);
    const w = work(t, RENAME);
    const a = agents({ code: (_n, ws) => write(ws, "slug.js", RENAMED_IMPL), review: () => APPROVE });

    const out = await w.go(a);

    expect(out).toMatchObject({ status: "done", attempts: 1, commit: await head(t) });
    expect(a.counts).toEqual({ verify: 0, code: 1, review: 1 });
    expect(a.prompts.code![0]).toContain("ITEM-CODE");
    expect(a.prompts.review![0]).toContain("ITEM-REVIEW");
    expect(a.prompts.review![0]).toContain("toSlug");
    expect(w.successes).toEqual([{ attempts: 1, concerns: ["touches nothing risky"] }]);
    expect(t.gates("red")).toEqual([]);
    expect(t.gates("verification")).toEqual([true]);
  });

  it("scenario: fixes-go-through-the-coder-reviewer-loop/rename - still needs the pinned commands to pass", async () => {
    const t = await setup();
    await shipped(t);
    const w = work(t, RENAME);
    const a = agents({ code: (n, ws) => write(ws, "slug.js", n === 1 ? BAD_IMPL : RENAMED_IMPL), review: () => APPROVE });

    expect(await w.go(a)).toMatchObject({ status: "done", attempts: 2 });
    expect(a.counts).toEqual({ verify: 0, code: 2, review: 1 });
    expect(a.prompts.code![1]).toContain("test failed (exit 1)");
    expect(t.gates("verification")).toEqual([false, true]);
  });

  it("scenario: fixes-go-through-the-coder-reviewer-loop/rename - keeps existing tests protected from the coder", async () => {
    const t = await setup();
    await shipped(t);
    const w = work(t, RENAME);
    const a = agents({
      code: (n, ws) => {
        write(ws, "slug.js", RENAMED_IMPL);
        if (n === 1) write(ws, "test/existing.test.js", "// weakened\n");
      },
      review: () => APPROVE,
    });

    expect(await w.go(a)).toMatchObject({ status: "done", attempts: 2 });
    expect(t.gates("privilege-coder")).toEqual([false, true]);
    expect(read(t, "test/existing.test.js")).toBe(EXISTING_TEST);
  });

  it("scenario: fixes-go-through-the-coder-reviewer-loop/reviewer-rejects-a-fix - retries and does not succeed before approval", async () => {
    const t = await setup();
    const start = await shipped(t);
    const w = work(t, RENAME);
    const successesAtReview: number[] = [];
    const a = agents({
      code: (_n, ws) => write(ws, "slug.js", RENAMED_IMPL),
      review: (n) => {
        successesAtReview.push(w.successes.length);
        return n === 1 ? JSON.stringify({ approve: false, comments: "pick a better name", concerns: [] }) : APPROVE;
      },
    });

    expect(await w.go(a)).toMatchObject({ status: "done", attempts: 2 });
    expect(a.prompts.code![1]).toContain("pick a better name");
    expect(successesAtReview).toEqual([0, 0]);
    expect(w.successes).toHaveLength(1);
    expect(await sh(t.ws.path, ["rev-list", "--count", `${start}..HEAD`])).toBe("1");
  });

  it("scenario: fixes-go-through-the-coder-reviewer-loop/reviewer-rejects-a-fix - escalates without succeeding when retries run out", async () => {
    const t = await setup();
    const start = await shipped(t);
    const w = work(t, RENAME);
    const a = agents({
      code: (_n, ws) => write(ws, "slug.js", RENAMED_IMPL),
      review: () => JSON.stringify({ approve: false, comments: "no", concerns: [] }),
    });

    expect(await w.go(a)).toMatchObject({ status: "escalated", attempts: 3 });
    expect(w.successes).toEqual([]);
    expect(await head(t)).toBe(start);
  });
});

describe("shared build loop: a work item that needs no scenario claims", () => {
  it("scenario: fixes-go-through-the-coder-reviewer-loop/behavior-change - takes tests without a claim, red before the coder and green after", async () => {
    const t = await setup();
    const w = work(t, BEHAVIOR);
    const a = agents({
      verify: (_n, ws) => write(ws, "test/slugify.test.js", NEW_TEST),
      code: (_n, ws) => write(ws, "slug.js", GOOD_IMPL),
      review: () => APPROVE,
    });

    expect(await w.go(a)).toMatchObject({ status: "done", attempts: 1 });
    expect(a.counts).toEqual({ verify: 1, code: 1, review: 1 });
    expect(a.prompts.verify![0]).toContain("ITEM-VERIFY");
    expect(a.prompts.code![0]).toContain("FILES: test/slugify.test.js");
    expect(t.gates("red")).toEqual([true]);
    expect(t.gates("traceability")).toEqual([true]);
    expect(w.successes).toHaveLength(1);
  });

  it("scenario: fixes-go-through-the-coder-reviewer-loop/behavior-change - still rejects a test that passes before the coder", async () => {
    const t = await setup();
    const w = work(t, BEHAVIOR);
    const a = agents({
      verify: (n, ws) => write(ws, "test/slugify.test.js", n === 1 ? `require("node:test")("nothing", () => {});\n` : NEW_TEST),
      code: (_n, ws) => write(ws, "slug.js", GOOD_IMPL),
      review: () => APPROVE,
    });

    expect(await w.go(a)).toMatchObject({ status: "done", attempts: 2 });
    expect(a.counts.code).toBe(1);
    expect(t.gates("red")).toEqual([false, true]);
  });

  it("scenario: fixes-go-through-the-coder-reviewer-loop/behavior-change - still fails a claim of an unknown scenario id", async () => {
    const t = await setup();
    const w = work(t, BEHAVIOR);
    // assembled from parts so that this file does not itself claim the made-up id
    const unknown = `// ${"scen"}ario: no-such-requirement/no-such-scenario\n`;
    const a = agents({
      verify: (n, ws) => write(ws, "test/slugify.test.js", (n === 1 ? unknown : "") + NEW_TEST),
      code: (_n, ws) => write(ws, "slug.js", GOOD_IMPL),
      review: () => APPROVE,
    });

    expect(await w.go(a)).toMatchObject({ status: "done", attempts: 2 });
    expect(a.counts.code).toBe(1);
    expect(a.prompts.verify![1]).toContain("no-such-requirement/no-such-scenario");
  });
});

describe("shared build loop: an aborted step", () => {
  it("scenario: stopping-and-restarting-the-watcher-loses-nothing/stopped-during-a-round - stops the agent and leaves the run to be continued", async () => {
    const t = await setup();
    const start = await shipped(t);
    const w = work(t, RENAME);
    const before = t.run().state;
    const stop = new AbortController();
    const a = agents({ code: (_n, ws) => write(ws, "slug.js", RENAMED_IMPL), review: () => APPROVE });
    const inner = a.coder.adapter.run;
    let agentSawAbort: boolean | undefined;
    a.coder.adapter.run = async (req) => {
      const result = await inner(req);
      stop.abort();
      agentSawAbort = req.signal?.aborted;
      return { ...result, ok: false, exitCode: null, error: "aborted" };
    };

    const out = await w.go(a, stop.signal).then((o) => o.status, () => "threw");

    expect(agentSawAbort).toBe(true);
    expect(["done", "escalated"]).not.toContain(out);
    expect(a.counts).toEqual({ verify: 0, code: 1, review: 0 });
    expect(w.successes).toEqual([]);
    expect(await head(t)).toBe(start);
    expect(t.run().state).toBe(before);

    // the next watcher continues the same item
    a.coder.adapter.run = inner;
    expect(await w.go(a)).toMatchObject({ status: "done" });
    expect(w.successes).toHaveLength(1);
    expect(await sh(t.ws.path, ["rev-list", "--count", `${start}..HEAD`])).toBe("1");
  });

  it("scenario: stopping-and-restarting-the-watcher-loses-nothing/stopped-during-a-round - stops a running pinned command", async () => {
    const t = await setup();
    await shipped(t);
    // Committed beforehand, as the coder may not create test files: it hangs once the coder leaves the flag behind.
    write(t.ws.path, "test/hang.test.js", `require("node:test")("hang", () => require("node:fs").existsSync("hang.flag") ? new Promise((done) => setTimeout(done, 45000)) : undefined);\n`);
    await sh(t.ws.path, ["add", "test/hang.test.js"]);
    await sh(t.ws.path, ["commit", "-qm", "a check that can hang"]);
    const start = await head(t);
    const w = work(t, RENAME);
    const before = t.run().state;
    const stop = new AbortController();
    const a = agents({
      code: (_n, ws) => {
        // makes `node --test` hang far longer than the abort takes
        write(ws, "hang.flag", "");
        setTimeout(() => stop.abort(), 1500);
      },
      review: () => APPROVE,
    });
    const began = Date.now();

    const out = await w.go(a, stop.signal).then((o) => o.status, () => "threw");

    expect(Date.now() - began).toBeLessThan(30_000);
    expect(["done", "escalated"]).not.toContain(out);
    expect(a.counts).toEqual({ verify: 0, code: 1, review: 0 });
    expect(w.successes).toEqual([]);
    expect(await head(t)).toBe(start);
    expect(t.run().state).toBe(before);
  });
});
