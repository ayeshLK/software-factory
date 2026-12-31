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

// A person's answers to a run stopped on a conflict with the design, and what a settled conflict means afterwards.

import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { COMMANDS, main } from "../src/cli.js";
import { handle } from "../src/control-plane/server.js";
import type { StepRequest, StepResult } from "../src/harness/types.js";
import { runTask } from "../src/pipeline/task.js";
import { parsePlanDir } from "../src/planning/format.js";
import { changeDir } from "../src/planning/planner.js";
import { RunStore } from "../src/run/store.js";
import { BudgetsSchema } from "../src/schemas/config.js";
import { EventLog } from "../src/trace/log.js";
import { runFiles } from "../src/trace/paths.js";
import { factoryDir } from "../src/workspace/git.js";
import { CONFIG, world, type World } from "./support/e2e.js";
import { sh } from "./support/git.js";

/** A list item of the fixture's design.md, without its marker. */
const LINE = "Slugs are ASCII only.";
const REPORT = `I left the code as it is.\nCONFLICT: design.md, "${LINE}"`;
const CONTESTED = "CONTESTED-REQUEST: transliterate accented letters to their base letters";
const SECOND = "SECOND-REQUEST: keep accented letters as they are";
const OTHER = "OTHER-CHANGE: name the regular expression";
const NEXT = "NEXT-CHANGE: add a short comment";
const DIRECTION = "TESTER-DIRECTION: assert that an accented title is transliterated.";

const APPROVE = JSON.stringify({ approve: true, comments: "", concerns: [] });
const reject = (comments: string) => JSON.stringify({ approve: false, comments, concerns: [] });
const insisted = (over: object = {}) => JSON.stringify({ approve: false, comments: "", concerns: [], conflict: "insisted", request: CONTESTED, ...over });
const UNUSABLE = "I still want it.";

type Kind = "verify" | "code" | "review" | "reconsider" | "judge";
interface Seen { kind: Kind; task: string; prompt: string; checks: number; hadLib: boolean }

/** What the agents do. `n` counts that kind of step since the last `reset`. A coder step writes unless it returns a reply. */
interface Hooks {
  code?: (n: number, cwd: string, task: string) => string | void;
  review?: (n: number, task: string) => string | undefined;
  reconsider?: (n: number) => string;
}

const occurrences = (text: string, part: string | RegExp) => text.split(part).length - 1;

/** A whole run with stub agents, whose steps are recorded. */
async function harness(options: { maxRetries?: number; direction?: string } = {}) {
  const w: World = await world({ config: { ...CONFIG, budgets: { maxCalls: 80, maxRetriesPerTask: options.maxRetries ?? 3 } } });
  const h: Hooks = {};
  const seen: Seen[] = [];
  const counts: Record<Kind, number> = { verify: 0, code: 0, review: 0, reconsider: 0, judge: 0 };
  let task = "";
  let store: RunStore | undefined;
  let id = "";

  const checks = () => {
    if (!store || !id) return 0;
    const file = runFiles(store, id).events;
    return existsSync(file) ? occurrences(readFileSync(file, "utf8"), '"gate":"verification"') : 0;
  };
  const record = (kind: Kind, req: StepRequest) => {
    if (kind === "verify" || kind === "code") task = /TASK (\d+\.\d+)/.exec(req.prompt)?.[1] ?? task;
    seen.push({ kind, task, prompt: req.prompt, checks: checks(), hadLib: existsSync(join(req.cwd, "lib.js")) });
    return ++counts[kind];
  };
  const reply = (harnessName: "claude" | "codex", output: string): StepResult => ({ ok: true, output, exitCode: 0, timedOut: false, sessionRef: { harness: harnessName, sessionId: `s${seen.length}` }, costUsd: 0.01, durationMs: 1, harnessVersion: "stub-1" });

  const base = w.env().adapters!;
  const adapters = {
    claude: {
      ...base.claude!,
      run: async (req: StepRequest) => {
        if (req.role === "planner") {
          const result = await base.claude!.run(req);
          if (options.direction) {
            const tasks = join(changeDir(req.cwd, "add-slugify"), "tasks.md");
            writeFileSync(tasks, readFileSync(tasks, "utf8").replace(/^(- \[ \] 1\.1 .*)$/m, `$1\n  - [tester] ${options.direction}`));
          }
          return result;
        }
        if (req.role === "publisher") return base.claude!.run(req);
        if (req.prompt.startsWith("PHASE: VERIFY")) {
          record("verify", req);
          return base.claude!.run(req);
        }
        if (req.prompt.startsWith("PHASE: JUDGE")) {
          record("judge", req);
          return base.claude!.run(req);
        }
        if (req.prompt.startsWith("PHASE: RECONSIDER")) {
          const n = record("reconsider", req);
          return reply("claude", h.reconsider?.(n) ?? insisted());
        }
        const n = record("review", req);
        return reply("claude", h.review?.(n, task) ?? APPROVE);
      },
    },
    codex: {
      ...base.codex!,
      run: async (req: StepRequest) => {
        const n = record("code", req);
        const out = h.code?.(n, req.cwd, task);
        return typeof out === "string" ? reply("codex", out) : base.codex!.run(req);
      },
    },
  };
  const env = () => w.env({ adapters });

  const start = async () => {
    store = new RunStore(join(await factoryDir(w.repo), "runs"));
    const code = await main(["run", "add a slugify helper"], env());
    id = store.list().at(-1)!;
    return code;
  };
  const reset = () => {
    seen.length = 0;
    for (const kind of Object.keys(counts) as Kind[]) counts[kind] = 0;
    for (const key of Object.keys(h) as (keyof Hooks)[]) delete h[key];
    w.clearOutput();
  };

  return {
    w, h, seen, env, start, reset,
    get store() { return store!; },
    get id() { return id; },
    run: () => store!.load(id),
    worktree: () => store!.load(id).workspace!.path,
    approve: (...args: string[]) => main(["approve", id, ...args], env()),
    runJson: () => readFileSync(runFiles(store!, id).run, "utf8"),
    trace: () => readFileSync(runFiles(store!, id).events, "utf8"),
    events: () => readFileSync(runFiles(store!, id).events, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { gate?: string; ok?: boolean; taskId?: string; data?: unknown }),
    of: (kind: Kind, taskId = "1.1") => seen.filter((s) => s.kind === kind && s.task === taskId),
    first: () => seen[0]!,
  };
}

/**
 * A run stopped on a conflict in task 1.1: the first review asks for `CONTESTED`, the coder reports, and the reviewer
 * answers with `reconsider`. `baseline` is the first review's input, from before any decision.
 */
async function stopped(options: { reconsider?: string; maxRetries?: number; direction?: string } = {}) {
  const r = await harness(options);
  r.h.code = (n) => (n === 2 ? REPORT : undefined);
  r.h.review = (n) => (n === 1 ? reject(CONTESTED) : undefined);
  r.h.reconsider = () => options.reconsider ?? insisted();
  expect(await r.start(), r.w.stderr()).toBe(0);
  expect(r.run()).toMatchObject({ state: "awaiting_human", conflict: { taskId: "1.1" } });
  const baseline = r.of("review")[0]!.prompt;
  const firstReconsider = r.of("reconsider")[0]!.prompt;
  expect(r.of("code")[0]!.prompt).not.toContain(LINE); // the coder's input does not hold the design
  r.reset();
  // Spreading reads the getters, which is safe once the run exists.
  return { ...r, baseline, firstReconsider };
}

/** The unfinished work of task 1.1 is in a snapshot, not in a stash. */
async function expectSnapshot(r: Awaited<ReturnType<typeof stopped>>) {
  const [saved] = r.run().snapshots ?? [];
  expect(saved).toMatchObject({ taskId: "1.1" });
  expect(readFileSync(saved!.file, "utf8")).toContain("lib.js");
  expect(await sh(r.worktree(), ["stash", "list"])).toBe("");
}

/** The input says that a person decided the design line holds. A reviewer's input holds the design anyway. */
function expectKept(prompt: string, baseline = "") {
  expect(occurrences(prompt, LINE)).toBeGreaterThan(occurrences(baseline, LINE));
  expect(occurrences(prompt, /person/i)).toBeGreaterThan(occurrences(baseline, /person/i));
  expect(prompt).not.toContain("CONTESTED-REQUEST");
}

/** The input holds the line and the accepted request, and says a person accepted this departure. */
function expectTaken(prompt: string, baseline = "") {
  expect(occurrences(prompt, LINE)).toBeGreaterThan(occurrences(baseline, LINE));
  expect(occurrences(prompt, /person/i)).toBeGreaterThan(occurrences(baseline, /person/i));
  expect(prompt).toContain(CONTESTED);
}

describe("a person keeps the design or takes the review", () => {
  // scenario: a-person-settles-a-conflict-with-the-design/design-kept-with-other-changes
  it("gives the coder the other change only, from the kept work, with the retries renewed", async () => {
    // One retry allows two attempts, both used up at the stop, so a further one needs the retries renewed.
    const r = await stopped({ reconsider: insisted({ comments: OTHER }), maxRetries: 1 });
    let lib = "";
    r.h.code = (n, cwd) => {
      if (n === 1) lib = readFileSync(join(cwd, "lib.js"), "utf8");
    };

    expect(await r.approve("--keep-design"), r.w.stderr()).toBe(0);

    expect(r.first().kind).toBe("code"); // the tester was not asked to start the task over
    expect(r.first().task).toBe("1.1");
    expect(r.first().prompt).toContain(OTHER);
    expectKept(r.first().prompt);
    expect(lib).toContain("exports.f1");
    expect(r.of("verify")).toEqual([]);
    expect(r.run()).toMatchObject({ state: "done" });
    expect(r.run().conflict).toBeUndefined();
    expect(r.run().conflicts).toEqual([expect.objectContaining({ taskId: "1.1", line: LINE, ending: "kept" })]);
    expect(await sh(r.worktree(), ["stash", "list"])).toBe("");
  });

  // scenario: a-person-settles-a-conflict-with-the-design/design-kept-with-nothing-else-to-change
  it.each([
    ["the reviewer asked for nothing else", insisted()],
    ["its reply could not be used", UNUSABLE],
  ])("runs the pinned commands and reviews again without a coder step when %s", async (_name, reconsider) => {
    const r = await stopped({ reconsider });
    const checksBefore = occurrences(r.trace(), '"gate":"verification"');

    expect(await r.approve("--keep-design"), r.w.stderr()).toBe(0);

    expect(r.first()).toMatchObject({ kind: "review", task: "1.1" });
    expect(r.first().checks).toBeGreaterThan(checksBefore);
    expect(r.of("code")).toEqual([]);
    expect(r.of("verify")).toEqual([]);
    expect(r.of("review")).toHaveLength(1);
    expectKept(r.first().prompt, r.baseline);
    expect(r.run()).toMatchObject({ state: "done" });
    expect(r.run().conflicts).toEqual([expect.objectContaining({ ending: "kept" })]);
  });

  // scenario: a-person-settles-a-conflict-with-the-design/review-taken
  it("gives the coder the contested request and the other change, then checks and reviews the result", async () => {
    const r = await stopped({ reconsider: insisted({ comments: OTHER }), maxRetries: 1 });
    const checksBefore = occurrences(r.trace(), '"gate":"verification"');

    expect(await r.approve("--take-review"), r.w.stderr()).toBe(0);

    expect(r.first()).toMatchObject({ kind: "code", task: "1.1" });
    expectTaken(r.first().prompt);
    expect(r.first().prompt).toContain(OTHER);
    const review = r.of("review")[0]!;
    expect(review.checks).toBeGreaterThan(checksBefore);
    expect(r.of("verify")).toEqual([]);
    expect(r.run()).toMatchObject({ state: "done" });
    expect(r.run().conflict).toBeUndefined();
    expect(r.run().conflicts).toEqual([expect.objectContaining({ line: LINE, ending: "taken" })]);
  });

  // scenario: a-person-settles-a-conflict-with-the-design/review-taken
  it("gives the coder the comments it answered when the reply could not be used, without a quoted tester direction", async () => {
    const r = await harness({ direction: DIRECTION });
    r.h.code = (n) => (n === 2 ? REPORT : undefined);
    r.h.review = (n) => (n === 1 ? reject(`${CONTESTED}\nNot met: "${DIRECTION}"`) : undefined);
    r.h.reconsider = () => UNUSABLE;
    expect(await r.start(), r.w.stderr()).toBe(0);
    expect(r.run()).toMatchObject({ state: "awaiting_human", conflict: { taskId: "1.1" } });
    r.reset();

    expect(await r.approve("--take-review"), r.w.stderr()).toBe(0);

    expect(r.first().kind).toBe("code");
    expect(r.first().prompt).toContain(CONTESTED);
    for (const step of r.of("code")) expect(step.prompt).not.toContain(DIRECTION);
    expect(r.run()).toMatchObject({ state: "done" });
  });

  // scenario: a-person-settles-a-conflict-with-the-design/taken-change-breaks-a-protected-test
  it("judges a protected test the taken change breaks, and still keeps the coder from changing it", async () => {
    const r = await stopped();
    const testFile = join(r.worktree(), "test", "t1.test.js");
    const protectedTest = readFileSync(testFile, "utf8");
    let atThirdStep = "";
    r.h.code = (n, cwd, task) => {
      if (task !== "1.1") return undefined; // later tasks use the default stub coder
      const lib = join(cwd, "lib.js");
      if (n === 1) {
        appendFileSync(lib, "exports.f1 = () => -1;\n"); // the taken change
        return "done";
      }
      if (n === 2) {
        writeFileSync(join(cwd, "test", "t1.test.js"), "// gutted\n");
        return "done";
      }
      if (n === 3) atThirdStep = readFileSync(join(cwd, "test", "t1.test.js"), "utf8");
      appendFileSync(lib, "exports.f1 = () => 1;\n");
      return "done";
    };

    expect(await r.approve("--take-review"), r.w.stderr()).toBe(0);

    expect(r.of("judge")).toHaveLength(1);
    expectTaken(r.of("judge")[0]!.prompt); // the judge's input need not hold the design
    expect(r.events().filter((e) => e.gate === "judge" && e.taskId === "1.1")).toHaveLength(1);
    expect(r.events().some((e) => e.gate === "privilege-coder" && e.ok === false)).toBe(true);
    expect(atThirdStep).toBe(protectedTest);
    expect(r.run()).toMatchObject({ state: "done" });
  });

  // scenario: a-person-settles-a-conflict-with-the-design/plain-approval
  it("starts the task again from its last commit, saving the work in a snapshot, on a plain approval in the terminal", async () => {
    const r = await stopped();

    expect(await r.approve(), r.w.stderr()).toBe(0);

    expect(r.first()).toMatchObject({ kind: "verify", task: "1.1", hadLib: false });
    await expectSnapshot(r);
    expect(r.run()).toMatchObject({ state: "done" });
    expect(r.run().conflict).toBeUndefined();
    expect(r.run().conflicts).toEqual([expect.objectContaining({ taskId: "1.1", line: LINE, ending: "restarted" })]);
  });

  // scenario: a-person-settles-a-conflict-with-the-design/plain-approval
  it("does the same for the dashboard's approve request", async () => {
    const r = await stopped();
    const token = "b".repeat(64);
    const port = 43213;
    const launched: string[] = [];
    const launch = (runId: string) => {
      launched.push(runId);
      return { pid: undefined, exited: new Promise(() => {}), stop() {} };
    };

    const response = (await handle(
      { method: "POST", path: `/api/runs/${r.id}/approve`, headers: { host: `127.0.0.1:${port}`, authorization: `Bearer ${token}`, origin: `http://127.0.0.1:${port}`, "content-type": "application/json" }, body: JSON.stringify({ name: "Ada" }) } as never,
      { store: r.store, token, port, launch } as never,
    )) as unknown as { status: number };

    expect(response.status).toBe(200);
    expect(launched).toEqual([r.id]);

    expect(await main(["resume", r.id], r.env()), r.w.stderr()).toBe(0);
    expect(r.first()).toMatchObject({ kind: "verify", task: "1.1", hadLib: false });
    await expectSnapshot(r);
    expect(r.run()).toMatchObject({ state: "done" });
    expect(r.run().conflict).toBeUndefined();
    expect(r.run().conflicts).toEqual([expect.objectContaining({ line: LINE, ending: "restarted" })]);
  });

  // scenario: approving-saves-the-work-it-sets-aside/approval-refused
  it("refuses a plain approval when the work cannot be saved, leaving the conflict open", async () => {
    const r = await stopped();
    const folder = join(await factoryDir(r.w.repo), "snapshots");
    writeFileSync(folder, "in the way\n");
    const before = r.run();
    const lib = readFileSync(join(r.worktree(), "lib.js"), "utf8");
    const approvals = () => r.events().filter((e) => (e as { type?: string }).type === "approval" && e.gate === "human");
    const approvalsBefore = approvals();

    expect(await r.approve()).not.toBe(0);

    expect(r.w.stderr()).toMatch(/snapshot|sav/i);
    expect(r.run()).toMatchObject({ state: "awaiting_human", reason: before.reason });
    expect(r.run().conflict).toEqual(before.conflict);
    expect(r.run().conflicts).toEqual(before.conflicts);
    expect(approvals()).toEqual(approvalsBefore);
    expect(r.seen).toEqual([]);
    expect(readFileSync(join(r.worktree(), "lib.js"), "utf8")).toBe(lib);
    expect(await sh(r.worktree(), ["stash", "list"])).toBe("");
  });

  // scenario: a-person-settles-a-conflict-with-the-design/rejection
  it("fails the run on a rejection, also after an answer was refused", async () => {
    const r = await stopped();
    const lib = join(r.worktree(), "lib.js");
    const kept = readFileSync(lib, "utf8");
    writeFileSync(lib, "// by hand\n");
    expect(await r.approve("--keep-design")).not.toBe(0);
    expect(r.w.stderr()).toMatch(/changed/i);
    writeFileSync(lib, kept);

    expect(await main(["reject", r.id], r.env()), r.w.stderr()).toBe(0);

    expect(r.run().state).toBe("failed");
    expect(r.seen).toEqual([]);
    expect(r.events().filter((e) => e.gate === "conflict-answer")).toEqual([]);
  });
});

describe("an answer that does not fit the stop", () => {
  // scenario: an-answer-that-does-not-fit-the-stop-is-refused/no-conflict-to-settle
  it.each(["--keep-design", "--take-review"])("refuses %s on a run that stopped for another reason", async (flag) => {
    const r = await harness({ maxRetries: 1 });
    r.h.review = () => reject(OTHER);
    expect(await r.start(), r.w.stderr()).toBe(0);
    expect(r.run()).toMatchObject({ state: "awaiting_human" });
    expect(r.run().conflict).toBeUndefined();
    r.reset();
    const before = r.runJson();

    expect(await r.approve(flag)).not.toBe(0);

    expect(r.w.stderr()).toMatch(/conflict/i);
    expect(r.w.stderr()).not.toMatch(/unknown option/i);
    expect(r.runJson()).toBe(before);
    expect(r.seen).toEqual([]);
  });

  // scenario: an-answer-that-does-not-fit-the-stop-is-refused/no-conflict-to-settle
  it.each(["--keep-design", "--take-review"])("refuses %s on a completed run", async (flag) => {
    const r = await harness();
    expect(await r.start(), r.w.stderr()).toBe(0);
    expect(r.run()).toMatchObject({ state: "done" });
    expect(r.run().conflict).toBeUndefined();
    r.reset();
    const before = r.runJson();
    const traceBefore = r.trace();

    expect(await r.approve(flag)).not.toBe(0);

    expect(r.w.stderr()).toMatch(/\b(not|no)\b[^\n]*conflict/i); // says the run did not stop on a conflict
    expect(r.w.stderr()).not.toMatch(/unknown option/i);
    expect(r.runJson()).toBe(before);
    expect(r.trace()).toBe(traceBefore);
    expect(r.seen).toEqual([]);
  });

  // scenario: an-answer-that-does-not-fit-the-stop-is-refused/fault-named-at-a-conflict-stop
  it("refuses --fault at a conflict stop, which can still be answered", async () => {
    const r = await stopped();
    const before = r.runJson();

    expect(await r.approve("--fault", "code")).not.toBe(0);

    expect(r.runJson()).toBe(before);
    expect(r.run().state).toBe("awaiting_human");
    expect(r.seen).toEqual([]);
    expect(await r.approve("--keep-design"), r.w.stderr()).toBe(0);
    expect(r.run()).toMatchObject({ state: "done" });
  });

  // scenario: an-answer-that-does-not-fit-the-stop-is-refused/work-changed-while-waiting
  it.each(["--keep-design", "--take-review"])("refuses %s when the work was changed, and leaves the run waiting", async (flag) => {
    const r = await stopped();
    const lib = join(r.worktree(), "lib.js");
    const kept = readFileSync(lib, "utf8");
    writeFileSync(lib, "// by hand\n");
    const before = r.runJson();

    expect(await r.approve(flag)).not.toBe(0);

    expect(r.w.stderr()).toMatch(/changed/i);
    expect(r.runJson()).toBe(before);
    expect(r.seen).toEqual([]);
    expect(readFileSync(lib, "utf8")).toBe("// by hand\n");
    writeFileSync(lib, kept);
    expect(await r.approve(flag), r.w.stderr()).toBe(0);
    expect(r.run()).toMatchObject({ state: "done" });
  });

  // scenario: an-answer-that-does-not-fit-the-stop-is-refused/flags-combined
  it.each([
    [["--keep-design", "--take-review"]],
    [["--keep-design", "--fault", "code"]],
    [["--take-review", "--fault", "code"]],
    [["--keep-design", "--take-review", "--fault", "code"]],
  ])("treats %j as a usage error", async (flags) => {
    const r = await stopped();
    const before = r.runJson();

    expect(await r.approve(...flags)).toBe(2);

    expect(r.w.stderr()).not.toMatch(/unknown option/i);
    expect(r.runJson()).toBe(before);
    expect(r.seen).toEqual([]);
    const usage = COMMANDS.find((c) => c.name === "approve")!.usage;
    expect(usage).toContain("--keep-design");
    expect(usage).toContain("--take-review");
  });
});

describe("answers and the trace", () => {
  // scenario: conflict-text-stays-out-of-the-run-trace/stop-and-answer-recorded
  it.each([
    ["--keep-design", "keep-design"],
    ["--take-review", "take-review"],
  ])("records the reviewer's answer and the person's %s as metadata only", async (flag, answer) => {
    const r = await stopped();
    r.h.review = () => JSON.stringify({ approve: true, comments: "", concerns: [`LATER-CONCERN: "${LINE}" and "${CONTESTED}"`] });

    expect(await r.approve(flag), r.w.stderr()).toBe(0);

    expect(r.run()).toMatchObject({ state: "done" });
    const of = (gate: string) => r.events().filter((e) => e.gate === gate).map(({ taskId, data }) => ({ taskId, data }));
    expect(of("conflict")).toEqual([{ taskId: "1.1", data: { answer: "insisted" } }]);
    expect(of("conflict-answer")).toEqual([{ taskId: "1.1", data: { answer } }]);
    expect(r.trace()).toContain("LATER-CONCERN");
    expect(r.trace()).not.toContain(LINE);
    expect(r.trace()).not.toContain("CONTESTED-REQUEST");
  });
});

describe("a settled conflict stays settled on its task", () => {
  // scenario: a-settled-conflict-stays-settled-on-its-task/design-kept
  it("tells later review, coder and judge steps that the line holds, without the dropped request", async () => {
    const r = await stopped();
    r.h.review = (n, task) => (task === "1.1" && n === 1 ? reject(NEXT) : undefined);
    r.h.code = (n, cwd) => {
      if (n !== 1) return undefined;
      appendFileSync(join(cwd, "lib.js"), "exports.f1 = () => -1;\n"); // a failed check, so the judge is asked
      return "done";
    };

    expect(await r.approve("--keep-design"), r.w.stderr()).toBe(0);

    expect(r.run()).toMatchObject({ state: "done" });
    const reviews = r.of("review");
    expect(reviews.length).toBeGreaterThanOrEqual(2);
    for (const step of reviews) {
      expectKept(step.prompt, r.baseline);
      expect(step.prompt).toContain("A person decided that this design line holds");
    }
    expect(r.of("code").length).toBeGreaterThanOrEqual(2);
    for (const step of r.of("code")) expectKept(step.prompt);
    expect(r.of("judge")).toHaveLength(1);
    expectKept(r.of("judge")[0]!.prompt); // the judge's input need not hold the design
  });

  // scenario: a-settled-conflict-stays-settled-on-its-task/same-line-reported-again
  it.each([
    ["sends other changes to the coder", NEXT],
    ["finishes the task when there are none", ""],
  ])("drops a repeated request on a kept line without a stop, and %s", async (_name, comments) => {
    const r = await stopped({ reconsider: insisted({ comments: OTHER }) });
    r.h.code = (n) => (n === 1 ? REPORT : undefined);
    r.h.reconsider = () => insisted({ request: SECOND, comments });

    expect(await r.approve("--keep-design"), r.w.stderr()).toBe(0);

    expect(r.run()).toMatchObject({ state: "done" });
    expect(r.run().conflict).toBeUndefined();
    expect(r.of("reconsider")).toHaveLength(1);
    expectKept(r.of("reconsider")[0]!.prompt, r.firstReconsider);
    const coded = r.of("code");
    expect(coded).toHaveLength(comments ? 2 : 1);
    if (comments) expect(coded[1]!.prompt).toContain(NEXT);
    for (const step of r.seen.filter((s) => s.kind !== "reconsider")) expect(step.prompt).not.toContain("SECOND-REQUEST");
    expect(r.of("review")).toHaveLength(comments ? 1 : 0);
    expect(r.run().conflicts).toEqual([
      expect.objectContaining({ line: LINE, ending: "kept" }),
      expect.objectContaining({ line: LINE, ending: "kept", request: expect.stringContaining("SECOND-REQUEST") }),
    ]);
  });

  // scenario: a-settled-conflict-stays-settled-on-its-task/same-line-and-an-unusable-reply
  it("fails the attempt, without a stop, when the reply on a kept line cannot be used", async () => {
    const r = await stopped({ reconsider: insisted({ comments: OTHER }) });
    r.h.code = (n) => (n === 1 ? REPORT : undefined);
    r.h.reconsider = () => UNUSABLE;

    expect(await r.approve("--keep-design"), r.w.stderr()).toBe(0);

    expect(r.of("reconsider")).toHaveLength(1);
    const after = r.seen.slice(r.seen.findIndex((s) => s.kind === "reconsider") + 1).filter((s) => s.task === "1.1");
    expect(after.length).toBeGreaterThan(0); // another attempt, not an accepted task
    expect(r.run()).toMatchObject({ state: "done" });
    expect(r.run().conflict).toBeUndefined();
  });

  // scenario: a-settled-conflict-stays-settled-on-its-task/review-taken
  it("tells later reviews and coder steps that a person accepted the departure", async () => {
    const r = await stopped();
    r.h.review = (n, task) => (task === "1.1" && n === 1 ? reject(NEXT) : undefined);

    expect(await r.approve("--take-review"), r.w.stderr()).toBe(0);

    const reviews = r.of("review");
    expect(reviews).toHaveLength(2);
    for (const step of reviews) {
      expectTaken(step.prompt, r.baseline);
      expect(step.prompt).toMatch(/depart/i);
      expect(step.prompt).toContain("A person accepted a departure from the design line");
    }
    expect(r.of("code")).toHaveLength(2);
    expectTaken(r.of("code")[1]!.prompt);
  });

  // scenario: a-settled-conflict-stays-settled-on-its-task/accepted-departure-contested
  it("ignores a report on a line whose departure a person accepted", async () => {
    const r = await stopped();
    r.h.review = (n, task) => (task === "1.1" && n === 1 ? reject(NEXT) : undefined);
    r.h.code = (n) => (n === 2 ? REPORT : undefined);

    expect(await r.approve("--take-review"), r.w.stderr()).toBe(0);

    expect(r.run()).toMatchObject({ state: "done" });
    expect(r.of("reconsider")).toEqual([]);
    expect(r.of("code")).toHaveLength(2);
    expect(r.of("review")).toHaveLength(2);
    expect(r.run().conflicts).toEqual([expect.objectContaining({ line: LINE, ending: "taken" })]);
    expect(r.events().filter((e) => e.gate === "conflict")).toHaveLength(1);
  });

  // scenario: a-settled-conflict-stays-settled-on-its-task/task-started-again
  it.each([
    ["--keep-design", expectKept],
    ["--take-review", expectTaken],
  ])("still tells a task started again about the answer %s", async (flag, expectTold) => {
    const r = await stopped({ maxRetries: 2 });
    r.h.review = (_n, task) => (task === "1.1" ? reject(NEXT) : undefined);
    expect(await r.approve(flag), r.w.stderr()).toBe(0);
    expect(r.run()).toMatchObject({ state: "awaiting_human" }); // out of retries
    expect(r.run().conflict).toBeUndefined();
    r.reset();

    expect(await r.approve(), r.w.stderr()).toBe(0);

    expect(r.first()).toMatchObject({ kind: "verify", task: "1.1" });
    expect(r.run()).toMatchObject({ state: "done" });
    expectTold(r.of("code")[0]!.prompt);
    expectTold(r.of("review")[0]!.prompt, r.baseline);
  });

  // scenario: a-settled-conflict-stays-settled-on-its-task/another-task
  it.each(["--keep-design", "--take-review"])("does not mention the answer %s to another task", async (flag) => {
    const r = await stopped();
    let rejected = false;
    r.h.review = (_n, task) => {
      if (task !== "1.2" || rejected) return undefined;
      rejected = true;
      return reject(NEXT);
    };

    expect(await r.approve(flag), r.w.stderr()).toBe(0);

    expect(r.run()).toMatchObject({ state: "done" });
    expect(occurrences(r.of("review")[0]!.prompt, LINE)).toBeGreaterThan(occurrences(r.baseline, LINE)); // task 1.1 is told
    const coded = r.of("code", "1.2");
    expect(coded).toHaveLength(2);
    for (const step of coded) {
      expect(step.prompt).not.toContain(LINE);
      expect(step.prompt).not.toContain("CONTESTED-REQUEST");
    }
    const reviews = r.of("review", "1.2");
    expect(reviews).toHaveLength(2);
    for (const step of reviews) {
      expect(occurrences(step.prompt, LINE)).toBe(occurrences(r.baseline, LINE)); // only the design holds it
      expect(step.prompt).not.toContain("CONTESTED-REQUEST");
    }
  });
});

describe("an answer that cannot be recorded or started", () => {
  // scenario: a-person-settles-a-conflict-with-the-design/design-kept-with-nothing-else-to-change, a-person-settles-a-conflict-with-the-design/review-taken
  it.each([
    ["--keep-design", "--take-review", "take-review", "taken"],
    ["--take-review", "--keep-design", "keep-design", "kept"],
  ])("leaves the conflict open when %s cannot be written to the trace, so %s can still be chosen", async (first, second, answer, ending) => {
    const r = await stopped();
    const before = r.run();

    const append = EventLog.prototype.append;
    let refused = 0;
    const spy = vi.spyOn(EventLog.prototype, "append").mockImplementation(function (this: EventLog, event) {
      if (event.type === "approval" && event.gate === "human") {
        refused++;
        throw new Error("no space left on device");
      }
      return append.call(this, event);
    });
    try {
      expect(await r.approve(first).catch(() => 1)).not.toBe(0);
    } finally {
      spy.mockRestore();
    }
    expect(refused).toBe(1);

    expect(r.run().state).toBe("awaiting_human");
    expect(r.run().conflict).toEqual(before.conflict);
    expect(r.run().conflicts).toEqual(before.conflicts);
    expect(r.seen).toEqual([]);

    expect(await r.approve(second), r.w.stderr()).toBe(0);

    expect(r.run()).toMatchObject({ state: "done" });
    expect(r.run().conflicts).toEqual([expect.objectContaining({ line: LINE, ending })]);
    expect(r.events().filter((e) => e.gate === "conflict-answer").at(-1)?.data).toEqual({ answer });
    // The answer that could not be recorded leaves no trace: only the one that was saved and acted on is there.
    expect(r.events().filter((e) => e.gate === "conflict-answer").map((e) => e.data)).toEqual([{ answer }]);
    const told = [...r.of("code"), ...r.of("review")];
    expect(told.length).toBeGreaterThan(0);
    for (const step of told) {
      if (ending === "taken") {
        expect(step.prompt).toContain("A person accepted a departure from the design line");
        expect(step.prompt).not.toContain("A person decided that this design line holds");
      } else {
        expectKept(step.prompt, step.kind === "review" ? r.baseline : "");
        expect(step.prompt).not.toContain("A person accepted a departure from the design line");
      }
    }
  });

  // scenario: a-person-settles-a-conflict-with-the-design/design-kept-with-other-changes, a-person-settles-a-conflict-with-the-design/design-kept-with-nothing-else-to-change
  it.each([
    ["a coder step", insisted({ comments: OTHER }), "code"],
    ["a review only", insisted(), "review"],
  ] as const)("keeps the protected tests and the remaining %s when cancelled before the attempt starts", async (_name, reconsider, next) => {
    const r = await stopped({ reconsider });
    const testFile = join(r.worktree(), "test", "t1.test.js");
    const protectedTest = readFileSync(testFile, "utf8");

    // The state an answered conflict is saved in, before anything has carried the task on. It is written here because
    // no command stops between saving the answer and starting the attempt.
    const saved = JSON.parse(r.runJson()) as { state: string; conflict: { answer?: string }; conflicts: { ending?: string }[] };
    saved.state = "building";
    saved.conflict.answer = "keep-design";
    saved.conflicts[0]!.ending = "kept";
    writeFileSync(runFiles(r.store, r.id).run, JSON.stringify(saved, null, 2));
    const env = r.env();

    const run = r.run();
    const plan = parsePlanDir(changeDir(run.workspace!.path, "add-slugify")).plan!;
    const bindings = {
      coder: { adapter: env.adapters!.codex!, model: CONFIG.roles.coder.model },
      reviewer: { adapter: env.adapters!.claude!, model: CONFIG.roles.reviewer.model },
    };
    const go = (signal?: AbortSignal) =>
      runTask({
        store: r.store, runId: r.id, workspace: run.workspace!, plan, task: plan.tasks[0]!, ...bindings,
        budgets: BudgetsSchema.parse({ maxCalls: 80 }), log: new EventLog(runFiles(r.store, r.id).events, r.id, { factory: "0.0.0" }),
        evidenceDir: runFiles(r.store, r.id).evidence, signal,
      });

    // Cancelled once the task is being picked up again, not before the call.
    const stop = new AbortController();
    const cancelled = go(stop.signal).catch(() => undefined);
    stop.abort();
    await cancelled;
    expect(r.seen).toEqual([]);

    expect(await go()).toMatchObject({ status: "done" });

    expect(r.of("verify")).toEqual([]); // the tester is not asked to start the task over
    expect(r.first().kind).toBe(next);
    expect(r.of("code")).toHaveLength(next === "code" ? 1 : 0);
    expect(r.of("review")).toHaveLength(1);
    if (next === "code") expect(r.first().prompt).toContain(OTHER);
    expect(readFileSync(testFile, "utf8")).toBe(protectedTest);
  });
});
