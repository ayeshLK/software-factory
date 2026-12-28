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

// Keeping, showing and cleaning the coder's last step when a task stops for a person (CLI and run files).
// The coder is a stand-in whose reply is known; the reply it gives is what the factory must keep and show.

import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { main, type CliEnv } from "../src/cli.js";
import type { HarnessAdapter, StepRequest, StepResult } from "../src/harness/types.js";
import { RunStore } from "../src/run/store.js";
import { runFiles } from "../src/trace/paths.js";
import { factoryDir } from "../src/workspace/git.js";
import { CONFIG, world, type World } from "./support/e2e.js";
import { put } from "./support/git.js";

const LABEL = "the coder's own claim, not checked by the factory";
const KEPT = "1.1-coder-last.txt";
const claimLine = (file: string) => `${LABEL} (evidence/${file}):`;
const judged = (fault: string, note = "", why = "") => JSON.stringify({ fault, note, why });

type Reply = { output: string } | { error: string };
interface Holder {
  /** The reply of the coder's `n`th step (counted over the whole run). */
  reply: (n: number) => Reply;
  n: number;
  /** When set, the tester's tests claim no scenario, so the task stops before any coder step. */
  noClaims: boolean;
  /** When set, the reviewer answers each review with this verdict (for example a request for tests). */
  review?: () => object;
}

const ok = (output: string): StepResult => ({ ok: true, output, exitCode: 0, timedOut: false, sessionRef: null, costUsd: 0, durationMs: 1, harnessVersion: "stub-1" });
const isReview = (req: StepRequest) => req.role === "reviewer" && !/^PHASE: (JUDGE|SUPERSEDE|VERIFY)/.test(req.prompt);

/** The world's stand-in agents, with the coder's reply taken from the holder and the tester's claims switchable. */
function stand(w: World, h: Holder): { claude: HarnessAdapter; codex: HarnessAdapter } {
  const base = w.env().adapters!;
  const claude: HarnessAdapter = {
    ...base.claude,
    canDenyRead: async () => true, // a request for tests needs a tester that cannot see the implementation
    run: async (req: StepRequest) => {
      if (h.noClaims && (req.prompt.startsWith("PHASE: VERIFY") || req.prompt.includes("says these tests are at fault"))) {
        put(req.cwd, "test/none.test.js", "// no claim here\n");
        return ok("tests written");
      }
      if (h.review && isReview(req)) return ok(JSON.stringify(h.review()));
      return base.claude.run(req);
    },
  };
  const codex: HarnessAdapter = {
    ...base.codex,
    run: async (req: StepRequest) => {
      const r = await base.codex.run(req);
      const x = h.reply(++h.n);
      return "error" in x ? { ...r, ok: false, exitCode: 1, output: "", error: x.error } : { ...r, ok: true, output: x.output, error: undefined };
    },
  };
  return { claude, codex };
}

interface StopOptions {
  reply: (n: number) => Reply;
  retries?: number;
  judge?: string;
  noClaims?: boolean;
  /** False writes a correct implementation, so the checks pass and the reviewer is the one who stops the task. */
  badCode?: boolean;
  review?: () => object;
  trace?: Record<string, unknown>;
  parentEnv?: Record<string, string>;
  maxCalls?: number;
}

/** A run started from the CLI that stops for a person; `out` is what the run printed. */
async function stopped(o: StopOptions) {
  const w = await world({
    config: { ...CONFIG, budgets: { maxCalls: o.maxCalls ?? 60, maxRetriesPerTask: o.retries ?? 1 }, ...(o.trace ? { trace: o.trace } : {}) },
  });
  w.script.badCode = () => o.badCode ?? true;
  if (o.judge !== undefined) w.script.judge = () => o.judge!;
  const h: Holder = { reply: o.reply, n: 0, noClaims: o.noClaims ?? false, ...(o.review ? { review: o.review } : {}) };
  const env = (): CliEnv => {
    const s = stand(w, h);
    return w.env({ adapters: { claude: s.claude, codex: s.codex }, ...(o.parentEnv ? { parentEnv: { SOFTWARE_FACTORY_HOME: w.home, ...o.parentEnv } } : {}) });
  };
  w.clearOutput();
  await main(["run", "add a slugify helper"], env());
  const out = w.stdout() + w.stderr();
  const store = new RunStore(join(await factoryDir(w.repo), "runs"));
  const id = store.list().at(-1)!;
  return { w, store, id, h, env, out, dir: runFiles(store, id), run: () => store.load(id) };
}
type Stop = Awaited<ReturnType<typeof stopped>>;

/** What `software-factory status` prints for the run. */
async function statusOf(s: Stop): Promise<string> {
  s.w.clearOutput();
  expect(await main(["status", s.id], s.env())).toBe(0);
  return s.w.stdout() + s.w.stderr();
}

const readKept = (s: Stop, file = KEPT) => readFileSync(join(s.dir.evidence, file), "utf8");
/** The trace and the run file together: neither may hold the coder's text. */
const traceText = (s: Stop) => readFileSync(runFiles(s.store, s.id).events, "utf8") + readFileSync(join(s.dir.dir, "run.json"), "utf8");

describe("the last coder step is kept at a stop", () => {
  // scenario: last-coder-step-kept-at-a-stop/retries-used-up
  it("keeps the reply of the last attempt only, when the task uses up its retries", async () => {
    const s = await stopped({ reply: (n) => ({ output: `ATTEMPT-${n}-REPLY` }), retries: 1 });
    expect(s.run()).toMatchObject({ state: "awaiting_human" });
    expect(s.h.n).toBe(2);
    expect(readKept(s)).toContain("ATTEMPT-2-REPLY");
    expect(readKept(s)).not.toContain("ATTEMPT-1-REPLY");
    expect(traceText(s)).not.toContain("ATTEMPT-2-REPLY");
    expect(s.out).toContain(`${claimLine(KEPT)}\n  ATTEMPT-2-REPLY`);
  });

  // scenario: last-coder-step-kept-at-a-stop/another-stop-of-a-task
  it("keeps the reply of the latest coder step at a second stop of the same task, and shows it", async () => {
    const s = await stopped({ reply: (n) => ({ output: `ROUND-${n}-REPLY` }), judge: judged("unsure", "", "again"), retries: 3 });
    expect(s.h.n).toBe(1);
    expect(s.out).toContain(`${claimLine(KEPT)}\n  ROUND-1-REPLY`);

    await main(["approve", s.id, "--fault", "code"], s.env());
    expect(s.h.n).toBe(2);
    expect(s.run()).toMatchObject({ state: "awaiting_human" });
    expect(readKept(s)).toContain("ROUND-2-REPLY");
    expect(s.w.stdout() + s.w.stderr()).toContain(`${claimLine(KEPT)}\n  ROUND-2-REPLY`);
    expect(await statusOf(s)).toContain(`${claimLine(KEPT)}\n  ROUND-2-REPLY`);
    expect(traceText(s)).not.toContain("ROUND-2-REPLY");
  });

  // scenario: last-coder-step-kept-at-a-stop/another-stop-of-a-task
  it("keeps the latest reply when the reviewer asks for tests a second time, and shows it in the stop and in status", async () => {
    const ask = {
      approve: false,
      comments: "rename the helper",
      tests: [{ for: "slugify-text/punctuation-and-case", assert: "an empty string gives an empty slug" }],
      concerns: [],
    };
    const s = await stopped({ reply: (n) => ({ output: `ASKED-REPLY-${n}` }), badCode: false, review: () => ask, retries: 3 });
    expect(s.run()).toMatchObject({ state: "awaiting_human", reason: expect.stringContaining("asked for tests again") });
    expect(s.h.n).toBeGreaterThanOrEqual(2); // the coder ran again after the first request, so it replied twice
    const last = `ASKED-REPLY-${s.h.n}`;
    expect(readKept(s)).toContain(last);
    expect(readKept(s)).not.toContain(`ASKED-REPLY-${s.h.n - 1}`);
    expect(s.out).toContain(`${claimLine(KEPT)}\n  ${last}`);
    expect(await statusOf(s)).toContain(`${claimLine(KEPT)}\n  ${last}`);
    expect(traceText(s)).not.toContain(last);
  });

  // scenario: last-coder-step-kept-at-a-stop/no-coder-step-ran
  it("writes no coder file when the tester uses up the retries before any coder step", async () => {
    const control = await stopped({ reply: () => ({ output: "CONTROL-REPLY" }), retries: 0 });
    expect(readKept(control)).toContain("CONTROL-REPLY");

    const s = await stopped({ reply: () => ({ output: "NEVER-REPLY" }), retries: 1, noClaims: true });
    expect(s.h.n).toBe(0);
    expect(existsSync(join(s.dir.evidence, KEPT))).toBe(false);
    const text = s.out + (await statusOf(s));
    expect(text).not.toContain("NEVER-REPLY");
    expect(text).not.toContain("coder's last step");
    expect(text).not.toContain(KEPT);
  });
});

describe("the last coder step is shown to the person", () => {
  // scenario: last-coder-step-shown-to-the-person/reply-labelled-as-a-claim
  it("shows the reply under the claim label, indented, in the stop message and in status", async () => {
    const s = await stopped({ reply: () => ({ output: "I renamed the helper.\nAll tests pass." }), retries: 0 });
    const want = `${claimLine(KEPT)}\n  I renamed the helper.\n  All tests pass.`;
    expect(s.out).toContain(want);
    expect(await statusOf(s)).toContain(want);
    expect(traceText(s)).not.toContain("I renamed the helper.");
    expect(traceText(s)).not.toContain("All tests pass.");
  });

  // scenario: last-coder-step-shown-to-the-person/failed-step-labelled-as-an-error
  it("shows the error of a failed last step, not the earlier reply nor the claim label", async () => {
    const s = await stopped({ reply: (n) => (n === 1 ? { output: "EARLIER-REPLY-1" } : { error: "codex timed out" }), retries: 1 });
    const want = `the error of the coder's last step (evidence/${KEPT}):\n  codex timed out`;
    expect(readKept(s)).toContain("codex timed out");
    expect(s.out).toContain(want);
    expect(s.out).not.toContain("EARLIER-REPLY-1");
    expect(s.out).not.toContain(LABEL);
    const text = await statusOf(s);
    expect(text).toContain(want);
    expect(text).not.toContain("EARLIER-REPLY-1");
    expect(text).not.toContain(LABEL);
  });

  // scenario: last-coder-step-shown-to-the-person/empty-reply
  it("says the coder gave no reply, and names no coder file, when the reply is blank", async () => {
    const s = await stopped({ reply: () => ({ output: "   \n\t \n" }), retries: 0 });
    expect(s.out).toContain("the coder's last step gave no reply");
    const text = await statusOf(s);
    expect(text).toContain("the coder's last step gave no reply");
    expect(text).not.toContain(KEPT);
    expect(s.out).not.toContain(KEPT);
  });

  // scenario: last-coder-step-shown-to-the-person/long-reply-is-cut
  it("shows the first 1,500 characters and says so, while the file holds all 5,000", async () => {
    const reply = "Q".repeat(1500) + "R".repeat(3500);
    const s = await stopped({ reply: () => ({ output: reply }), retries: 0 });
    expect(readKept(s)).toContain(reply);
    expect(traceText(s)).not.toContain("Q".repeat(1500));
    const text = await statusOf(s);
    for (const shown of [s.out, text]) {
      const compact = shown.replace(/\s+/g, "");
      expect(compact).toContain("Q".repeat(1500));
      expect(compact).not.toContain("Q".repeat(1500) + "R");
      expect(compact).not.toContain("RR");
      expect(shown).toMatch(/\bcut\b/i);
    }
  });

  // scenario: last-coder-step-shown-to-the-person/beside-the-reason-of-the-judge
  it("shows the judge's reason, the fault command and the coder's reply under its label", async () => {
    const s = await stopped({ reply: () => ({ output: "I changed slug.js" }), judge: judged("unsure", "", "WHY-REASON-7731") });
    expect(traceText(s)).not.toContain("I changed slug.js");
    for (const shown of [s.out, await statusOf(s)]) {
      expect(shown).toContain("WHY-REASON-7731");
      expect(shown).toContain("--fault");
      expect(shown).toContain("approve");
      expect(shown).toContain(`${claimLine(KEPT)}\n  I changed slug.js`);
    }
  });

  // scenario: last-coder-step-shown-to-the-person/evidence-file-missing
  it("still reports the status, showing the label and then that the file is missing", async () => {
    const s = await stopped({ reply: () => ({ output: "STILL-HERE-1" }), retries: 0 });
    rmSync(join(s.dir.evidence, KEPT));
    const text = await statusOf(s);
    expect(text).toContain(claimLine(KEPT));
    const after = text.slice(text.indexOf(claimLine(KEPT)) + claimLine(KEPT).length);
    expect(after.split("\n")[1]).toMatch(/missing/i);
  });
});

describe("the last coder step belongs to one stop", () => {
  // scenario: last-coder-step-belongs-to-one-stop/rejected-run
  it("drops the reply and its label from a rejected run's status, and keeps the file", async () => {
    const s = await stopped({ reply: () => ({ output: "REJECTED-REPLY-552" }), judge: judged("unsure"), retries: 0 });
    expect(await statusOf(s)).toContain(`${claimLine(KEPT)}\n  REJECTED-REPLY-552`);
    expect(await main(["reject", s.id, "--reason", "not needed"], s.env())).toBe(0);
    const text = await statusOf(s);
    expect(text).not.toContain("REJECTED-REPLY-552");
    expect(text).not.toContain(LABEL);
    expect(existsSync(join(s.dir.evidence, KEPT))).toBe(true);
  });

  // scenario: last-coder-step-belongs-to-one-stop/task-started-again
  it("shows neither the earlier reply nor its label after an approval without a fault", async () => {
    const s = await stopped({ reply: () => ({ output: "OLD-REPLY-909" }), judge: judged("unsure"), retries: 0 });
    expect(await statusOf(s)).toContain(`${claimLine(KEPT)}\n  OLD-REPLY-909`);

    s.h.noClaims = true; // the task starts again, and its tester stops it before any coder step
    s.w.clearOutput();
    await main(["approve", s.id], s.env());
    expect(s.run()).toMatchObject({ state: "awaiting_human" });
    expect(s.h.n).toBe(1);
    expect(s.w.stdout() + s.w.stderr()).not.toContain("OLD-REPLY-909");
    const text = await statusOf(s);
    expect(text).not.toContain("OLD-REPLY-909");
    expect(text).not.toContain(LABEL);
  });

  // scenario: last-coder-step-belongs-to-one-stop/stopped-again-on-kept-work
  it("shows the same reply at a later stop, when the fault is named and the work carries on", async () => {
    const s = await stopped({ reply: () => ({ output: "KEPT-REPLY-303" }), judge: judged("unsure"), retries: 0 });
    expect(await statusOf(s)).toContain(`${claimLine(KEPT)}\n  KEPT-REPLY-303`);

    s.h.noClaims = true; // the tester's correction is not accepted, so the task stops again before any coder step
    s.w.clearOutput(); // only the output of this approval may show the reply, not the status printed above
    await main(["approve", s.id, "--fault", "test", "--note", "fix the tests"], s.env());
    expect(s.h.n).toBe(1);
    expect(s.run()).toMatchObject({ state: "awaiting_human" });
    expect(s.w.stdout() + s.w.stderr()).toContain(`${claimLine(KEPT)}\n  KEPT-REPLY-303`);
    expect(await statusOf(s)).toContain(`${claimLine(KEPT)}\n  KEPT-REPLY-303`);
  });
});

describe("the coder's text stays out of the trace", () => {
  // scenario: coder-text-kept-out-of-the-trace/reply-is-not-in-the-trace
  it("keeps a reply in its evidence file only, and shows it at the stop", async () => {
    const s = await stopped({ reply: () => ({ output: "MARK-TRACE-4417 the words" }), retries: 0 });
    expect(readKept(s)).toContain("MARK-TRACE-4417");
    expect(s.out).toContain("MARK-TRACE-4417");
    expect(readFileSync(runFiles(s.store, s.id).events, "utf8")).not.toContain("MARK-TRACE-4417");
    expect(readFileSync(join(s.dir.dir, "run.json"), "utf8")).not.toContain("MARK-TRACE-4417");
  });

  // scenario: coder-text-kept-out-of-the-trace/error-is-not-in-the-trace
  it("shows a failed step's error at the stop but keeps it out of the trace and run file", async () => {
    const s = await stopped({ reply: () => ({ error: "codex timed out MARK-ERR-8812" }), retries: 0 });
    expect(s.out).toContain(`the error of the coder's last step (evidence/${KEPT}):\n  codex timed out MARK-ERR-8812`);
    expect(readKept(s)).toContain("MARK-ERR-8812");
    expect(readFileSync(runFiles(s.store, s.id).events, "utf8")).not.toContain("MARK-ERR-8812");
    expect(readFileSync(join(s.dir.dir, "run.json"), "utf8")).not.toContain("MARK-ERR-8812");
  });
});

describe("the coder's text is cleaned before it is stored", () => {
  // scenario: coder-text-cleaned-before-it-is-stored/control-characters-stripped
  it("keeps and shows the words on two lines, with no colour, cursor or title sequence", async () => {
    const s = await stopped({ reply: () => ({ output: "\u001b[32mAlpha\u001b[0m beta\n\u001b[1;5Hgamma\u001b]0;window title\u0007 delta" }), retries: 0 });
    expect(readKept(s)).toContain("Alpha beta\ngamma delta");
    expect(traceText(s)).not.toContain("Alpha beta");
    expect(readKept(s)).not.toContain("\u001b");
    expect(readKept(s)).not.toContain("window title");
    expect(s.out).toContain(`${claimLine(KEPT)}\n  Alpha beta\n  gamma delta`);
    expect(await statusOf(s)).toContain("  Alpha beta\n  gamma delta");
  });

  // scenario: coder-text-cleaned-before-it-is-stored/secrets-redacted
  it("replaces a configured pattern, a variable's value from the CLI parent environment and a GitHub token with [REDACTED], in the evidence, the stop message and status", async () => {
    // The variable is not secret-looking, and is set only in the environment the CLI was started from.
    const CODENAME = "marigold-cobalt-17";
    const PATTERN = "ACME-INTERNAL-4421";
    const TOKEN = "ghp_a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8";
    const s = await stopped({
      reply: () => ({ output: `pattern ${PATTERN} ends\ncodename ${CODENAME} ends\ntoken ${TOKEN} ends` }),
      retries: 0,
      trace: { redactPatterns: ["ACME-INTERNAL-\\d+"], redactEnv: ["RELEASE_CODENAME"] },
      parentEnv: { RELEASE_CODENAME: CODENAME },
    });
    const text = await statusOf(s);
    const where: [string, string][] = [["the evidence file", readKept(s)], ["the stop message", s.out], ["status", text]];
    for (const [place, shown] of where) {
      for (const secret of [PATTERN, CODENAME, TOKEN]) expect(shown, place).not.toContain(secret);
      expect(shown, place).toContain("pattern [REDACTED] ends");
      expect(shown, place).toContain("codename [REDACTED] ends");
      expect(shown, place).toContain("token [REDACTED] ends");
    }
  });

  // scenario: coder-text-cleaned-before-it-is-stored/secret-split-by-a-control-character
  it("removes a token that a colour code splits, so neither the token nor its parts are kept", async () => {
    const s = await stopped({ reply: () => ({ output: "token ghp_a1B2c3D4\u001b[31me5F6g7H8i9J0k1L2m3N4o5P6q7R8 end" }), retries: 0 });
    expect(readKept(s)).toContain("[REDACTED]");
    expect(readKept(s)).not.toContain("a1B2c3D4");
    expect(readKept(s)).not.toContain("q7R8");
    expect(s.out).not.toContain("a1B2c3D4");
    expect(s.out).not.toContain("q7R8");
  });

  // scenario: coder-text-cleaned-before-it-is-stored/secret-across-the-cut
  it("redacts a token that starts before character 1,500 and ends after it, so no part is shown", async () => {
    const TOKEN = "ghp_a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8";
    const s = await stopped({ reply: () => ({ output: `${"y".repeat(1490)} ${TOKEN} tail` }), retries: 0 });
    expect(s.out).toContain("y".repeat(1490));
    expect(readKept(s)).toContain("[REDACTED]");
    const text = await statusOf(s);
    for (const shown of [s.out, text]) {
      for (const part of ["ghp_", "a1B2c3D4", "q7R8"]) expect(shown).not.toContain(part);
    }
  });
});
