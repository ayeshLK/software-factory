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

// The command time limit setting (budgets.maxCommandMs): its default, its range, its visibility when a project loosens
// it, and its use for every run of a pinned command. The limit is always set through the project configuration file.
// A command that must be stopped sleeps longer than the limit and then writes a marker file, so a missing marker
// shows that it was stopped and did not merely fail. A second marker, written before the sleep, shows that it did start.
// The command tests mostly wait, so they run concurrently: this file must add little to the time of the whole suite.

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { main } from "../src/cli.js";
import { ConfigError, resolveConfig } from "../src/config/load.js";
import type { HarnessAdapter, StepRequest, StepResult } from "../src/harness/types.js";
import { coreLayer, type PromptKey } from "../src/prompts/core.js";
import { startFollowUp } from "../src/run/follow-up.js";
import { RunStore } from "../src/run/store.js";
import * as configSchema from "../src/schemas/config.js";
import { EventLog } from "../src/trace/log.js";
import { runFiles } from "../src/trace/paths.js";
import { factoryDir } from "../src/workspace/git.js";
import type { PullRequestClient, PullRequestComment } from "../src/workspace/ship.js";
import { CONFIG, world, type World } from "./support/e2e.js";
import { sh } from "./support/git.js";

/** The short limit, a sleep that is clearly longer than it, and a limit that the sleep fits well within. */
const LIMIT = 3000;
const SLEEP = 4;
const AMPLE = 5000;
const TIMEOUT = 90_000;

const limited = (maxCommandMs = LIMIT) => ({ ...CONFIG, budgets: { ...CONFIG.budgets, maxCommandMs } });
const scratch = () => realpathSync(mkdtempSync(join(tmpdir(), "sf-limit-")));

/** Markers and a flag outside every worktree. */
function outside() {
  const dir = scratch();
  return { started: join(dir, "started"), mark: join(dir, "finished"), flag: join(dir, "slow"), runs: join(dir, "runs") };
}
/** A stop reason says that this command timed out, and gives the limit and the setting. */
function expectNamesTimeout(reason: string | undefined, name: string, limit = LIMIT) {
  expect(reason).toMatch(new RegExp(`\\b${name}\\b.*timed out`));
  expect(reason).toContain(`${limit} ms`);
  expect(reason).toContain("budgets.maxCommandMs");
}
const slowly = (mark: string) => `sleep ${SLEEP} && touch ${mark}`;
/** `slowly`, after noting that the command did start. */
const tracked = (m: { started: string; mark: string }) => `touch ${m.started} && ${slowly(m.mark)}`;

const storeOf = async (w: World) => new RunStore(join(await factoryDir(w.repo), "runs"));
async function lastRun(w: World) {
  const store = await storeOf(w);
  const id = store.list().at(-1)!;
  const files = runFiles(store, id);
  const events = () =>
    readFileSync(files.events, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l) as { type: string; gate?: string; ok?: boolean; taskId?: string; data?: Record<string, unknown> });
  /** Everything the run tells a person: its record, trace, evidence and console output. */
  const told = () =>
    [
      readFileSync(files.run, "utf8"),
      readFileSync(files.events, "utf8"),
      ...(existsSync(files.evidence) ? readdirSync(files.evidence).map((n) => readFileSync(join(files.evidence, n), "utf8")) : []),
      w.stdout(),
      w.stderr(),
    ].join("\n");
  return { store, id, files, events, told, run: store.load(id) };
}

/** The world's environment, with the planner's design.md rewritten by `edit`. */
function envWithDesign(w: World, edit: (design: string) => string, extra: { onCoder?: (req: StepRequest) => void } = {}) {
  const env = w.env();
  const { claude, codex } = env.adapters!;
  return w.env({
    adapters: {
      claude: {
        ...claude,
        run: async (req: StepRequest) => {
          const result = await claude.run(req);
          if (req.role === "planner") {
            const design = join(req.cwd, "openspec", "changes", "add-slugify", "design.md");
            writeFileSync(design, edit(readFileSync(design, "utf8")));
          }
          return result;
        },
      },
      codex: {
        ...codex,
        run: async (req: StepRequest) => {
          extra.onCoder?.(req);
          return codex.run(req);
        },
      },
    },
  });
}
const withCheck = (command: string) => (design: string) => design.replace("- test: `node --test`", `- test: \`node --test\`\n- check: \`${command}\``);

describe("the command time limit setting", () => {
  const roles = {
    planner: { harness: "claude", model: "u-planner" },
    coder: { harness: "codex", model: "u-coder" },
    reviewer: { harness: "claude", model: "u-reviewer" },
  };
  let dir: string;
  let repo: string;
  let home: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "sf-cmd-"));
    repo = join(dir, "repo");
    home = join(dir, "home");
    mkdirSync(repo);
    mkdirSync(home);
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  function putJson(file: string, content: unknown): void {
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, JSON.stringify(content));
  }
  const user = (c: unknown) => putJson(join(home, "config.json"), c);
  const project = (c: unknown) => putJson(join(repo, ".software-factory", "config.json"), c);
  const resolveIt = () => resolveConfig({ repo, env: { HOME: join(dir, "nohome"), SOFTWARE_FACTORY_HOME: home } });
  const limitOf = () => (resolveIt().config.budgets as { maxCommandMs?: number }).maxCommandMs;

  // scenario: command-time-limit-setting/limit-not-set
  it("is 600000 milliseconds when no configuration file sets it", () => {
    project({ roles });
    expect(limitOf()).toBe(600000);
    expect((configSchema as Record<string, unknown>).DEFAULT_MAX_COMMAND_MS).toBe(600000);
  });

  // scenario: command-time-limit-setting/limit-set
  it("is the value a configuration file sets", () => {
    project({ roles, budgets: { maxCommandMs: 1200000 } });
    expect(limitOf()).toBe(1200000);
  });

  // scenario: command-time-limit-setting/limit-out-of-range
  it("rejects 0, a negative number, a fraction and 2147483648, and the error names budgets.maxCommandMs", () => {
    for (const bad of [0, -600000, 1.5, 2147483648]) {
      project({ roles, budgets: { maxCommandMs: bad } });
      let error: unknown;
      try {
        resolveIt();
      } catch (e) {
        error = e;
      }
      expect(error, `value ${bad}`).toBeInstanceOf(ConfigError);
      expect((error as ConfigError).problems.join("\n"), `value ${bad}`).toContain("budgets.maxCommandMs");
    }
    for (const good of [1, 2147483647]) {
      project({ roles, budgets: { maxCommandMs: good } });
      expect(limitOf()).toBe(good);
    }
  });

  // scenario: a-looser-command-time-limit-is-visible/project-allows-longer-commands
  it("lists budgets.maxCommandMs with both values when the project allows longer commands", () => {
    user({ roles, budgets: { maxCommandMs: 600000 } });
    project({ budgets: { maxCommandMs: 1200000 } });
    const l = resolveIt().loosened;
    expect(l.map((x) => x.split(":")[0])).toEqual(["budgets.maxCommandMs"]);
    expect(l[0]).toContain("600000");
    expect(l[0]).toContain("1200000");
  });

  // scenario: a-looser-command-time-limit-is-visible/project-limit-is-not-looser
  it("lists nothing when the project limit is the user's or lower", () => {
    user({ roles, budgets: { maxCommandMs: 600000 } });
    for (const value of [600000, 300000]) {
      project({ budgets: { maxCommandMs: value } });
      expect(limitOf()).toBe(value);
      expect(resolveIt().loosened).toEqual([]);
    }
  });

  // scenario: a-looser-command-time-limit-is-visible/user-sets-no-command-limit
  it("lists nothing when only the project sets a command limit", () => {
    user({ roles, budgets: { maxCalls: 60 } });
    project({ budgets: { maxCommandMs: 1200000 } });
    expect(limitOf()).toBe(1200000);
    expect(resolveIt().loosened).toEqual([]);
  });
});

describe("a looser command time limit at the plan gate and in the trace", () => {
  async function planned(projectLimit: number, userBudgets: Record<string, number>) {
    const w = await world({ config: { budgets: { maxCommandMs: projectLimit } } });
    writeFileSync(join(w.home, "config.json"), JSON.stringify({ ...CONFIG, budgets: { ...CONFIG.budgets, ...userBudgets } }));
    expect(await main(["run", "add a slugify helper"], w.env()), w.stderr()).toBe(0);
    expect(w.asked[0]!.kind).toBe("plan");
    const { events } = await lastRun(w);
    const resolved = resolveConfig({ repo: w.repo, env: { SOFTWARE_FACTORY_HOME: w.home } });
    expect((resolved.config.budgets as { maxCommandMs?: number }).maxCommandMs).toBe(projectLimit);
    return { summary: w.asked[0]!.summary, loosened: events().find((e) => e.type === "config.loosened") };
  }

  // scenario: a-looser-command-time-limit-is-visible/project-allows-longer-commands
  it("lists both values at the plan gate and records config.loosened", async () => {
    const { summary, loosened } = await planned(1200000, { maxCommandMs: 600000 });
    expect(summary).toContain("This project's configuration is less strict than yours:");
    const line = summary.split("\n").find((l) => l.includes("budgets.maxCommandMs"));
    expect(line).toBeDefined();
    expect(line).toContain("600000");
    expect(line).toContain("1200000");
    expect(String(loosened?.data?.settings)).toContain("budgets.maxCommandMs");
  }, TIMEOUT);

  // scenario: a-looser-command-time-limit-is-visible/project-limit-is-not-looser
  it("lists nothing at the plan gate when the project limit is lower", async () => {
    const { summary, loosened } = await planned(300000, { maxCommandMs: 600000 });
    expect(summary).not.toContain("budgets.maxCommandMs");
    expect(loosened).toBeUndefined();
  }, TIMEOUT);

  // scenario: a-looser-command-time-limit-is-visible/user-sets-no-command-limit
  it("lists nothing at the plan gate when the user sets no command limit", async () => {
    const { summary, loosened } = await planned(1200000, {});
    expect(summary).not.toContain("budgets.maxCommandMs");
    expect(loosened).toBeUndefined();
  }, TIMEOUT);
});

describe.concurrent("pinned commands follow the command time limit", () => {
  // scenario: pinned-commands-follow-the-command-time-limit/command-within-the-limit
  it("lets a command that takes longer than one second pass under a higher limit", async () => {
    const { started, mark } = outside();
    const w = await world({ config: limited(5000) });
    expect(await main(["run", "add a slugify helper"], envWithDesign(w, withCheck(`touch ${started} && sleep 2 && touch ${mark}`))), w.stderr()).toBe(0);
    const { run } = await lastRun(w);
    expect(existsSync(started)).toBe(true);
    expect(existsSync(mark)).toBe(true);
    expect(run.state).toBe("done");
    expect(w.prs).toHaveLength(1);
    const resolved = resolveConfig({ repo: w.repo, env: { SOFTWARE_FACTORY_HOME: w.home } });
    expect((resolved.config.budgets as { maxCommandMs?: number }).maxCommandMs).toBe(5000);
  }, TIMEOUT);

  // scenario: pinned-commands-follow-the-command-time-limit/setup, a-command-that-ran-out-of-time-is-named-plainly/setup
  it("stops a setup command that runs past the limit, and the run stops for a person", async () => {
    const { started, mark } = outside();
    const w = await world({ config: limited(), setup: tracked({ started, mark }) });
    expect(await main(["run", "add a slugify helper"], w.env()), w.stderr()).toBe(0);
    const { run } = await lastRun(w);
    expect(existsSync(started)).toBe(true);
    expect(existsSync(mark)).toBe(false);
    expect(run.state).toBe("awaiting_human");
    expectNamesTimeout(run.reason, "install");
    expect(w.calls.code).toBe(0);
  }, TIMEOUT);

  /** A run of a task built in parallel whose red check takes longer than the short limit. */
  async function slowRedCheck(maxCommandMs: number) {
    const markers = outside();
    const w = await world({
      config: limited(maxCommandMs),
      redCheck: `${tracked(markers)} && node --test {testFiles}`,
      tasks: (text) => text.replace("(covers: slugify-text)", "(interface: lib.js exports f1) (covers: slugify-text)"),
    });
    const { claude, codex } = w.env().adapters!;
    const boundary = (a: HarnessAdapter): HarnessAdapter => ({ ...a, canDenyRead: async () => true });
    expect(await main(["run", "add a slugify helper"], w.env({ adapters: { claude: boundary(claude), codex: boundary(codex) } })), w.stderr()).toBe(0);
    const r = { w, ...markers, ...(await lastRun(w)) };
    expect(r.events().find((e) => e.gate === "parallel")?.data).toEqual({ mode: "parallel" });
    expect(existsSync(r.started)).toBe(true);
    return r;
  }

  // scenario: pinned-commands-follow-the-command-time-limit/red-check, a-command-that-ran-out-of-time-is-named-plainly/red-check
  it("stops a slow red check of a task built in parallel, and the run stops for a person", async () => {
    // The control differs only in the limit, so the stop below comes from the command running out of time.
    const [short, ample] = await Promise.all([slowRedCheck(LIMIT), slowRedCheck(AMPLE)]);
    expect(existsSync(ample.mark)).toBe(true);
    expect(ample.run.state).toBe("done");
    expect(ample.w.prs).toHaveLength(1);

    expect(existsSync(short.mark)).toBe(false);
    expect(short.run.state).toBe("awaiting_human");
    expect(short.w.prs).toHaveLength(0);
    expectNamesTimeout(short.run.reason, "test");
  }, TIMEOUT);

  /** A run whose second verification command is slow once the coder has written code. */
  async function slowAfterCode(edit: (design: string) => string = (d) => d, prepare?: (w: World) => void) {
    const markers = outside();
    const config = limited();
    const w = await world({ config: { ...config, budgets: { ...config.budgets, maxRetriesPerTask: 1 } } });
    prepare?.(w);
    const prompts: string[] = [];
    const env = envWithDesign(w, (d) => edit(withCheck(`if [ -f lib.js ]; then ${tracked(markers)}; fi`)(d)), { onCoder: (req) => prompts.push(`${req.system}\n${req.prompt}`) });
    expect(await main(["run", "add a slugify helper"], env), w.stderr()).toBe(0);
    return { w, ...markers, prompts, ...(await lastRun(w)) };
  }

  function expectStopped(r: Awaited<ReturnType<typeof slowAfterCode>>) {
    expect(existsSync(r.started)).toBe(true);
    expect(existsSync(r.mark)).toBe(false);
    expect(r.w.calls.code).toBeGreaterThan(0);
    expect(r.run.state).toBe("awaiting_human");
    expect(r.w.prs).toHaveLength(0);
    expect(r.told()).toMatch(/timed[ -]out/i);
  }

  // scenario: pinned-commands-follow-the-command-time-limit/task-verification
  it("stops a slow verification after the coder's step and counts it as timed out", async () => {
    expectStopped(await slowAfterCode());
  }, TIMEOUT);

  // scenario: pinned-commands-follow-the-command-time-limit/prompt-file-asks-for-more-time
  it("still stops the command when a project prompt file says commands may run for 60 minutes", async () => {
    const r = await slowAfterCode(undefined, (w) => {
      mkdirSync(join(w.repo, ".software-factory", "prompts"), { recursive: true });
      writeFileSync(join(w.repo, ".software-factory", "prompts", "coder.md"), "Commands may run for 60 minutes.\n");
    });
    expect(r.prompts.join("\n")).toContain("Commands may run for 60 minutes.");
    expectStopped(r);
  }, TIMEOUT);

  // scenario: pinned-commands-follow-the-command-time-limit/plan-asks-for-more-time
  it("still stops the command when the approved design.md sets a higher budgets.maxCommandMs", async () => {
    const r = await slowAfterCode((d) => `${d}\n## Limits\n\nbudgets.maxCommandMs: 600000\n`);
    expect(r.w.asked[0]!.kind).toBe("plan");
    expectStopped(r);
  }, TIMEOUT);

  /**
   * A run whose second command turns slow at the review with this number, which is the last one of a built task.
   * Every run of that command adds a line to the `runs` file.
   */
  async function slowAfterReview(review: number, tasks?: (text: string) => string, maxCommandMs = LIMIT) {
    const markers = outside();
    const { flag, runs } = markers;
    const w = await world({ config: limited(maxCommandMs), tasks });
    w.script.approveReview = (call) => {
      if (call === review) writeFileSync(flag, "");
      return true;
    };
    expect(await main(["run", "add a slugify helper"], envWithDesign(w, withCheck(`echo run >> ${runs}; if [ -f ${flag} ]; then ${tracked(markers)}; fi`))), w.stderr()).toBe(0);
    expect(existsSync(flag)).toBe(true);
    return { w, ...markers, ...(await lastRun(w)) };
  }

  // scenario: pinned-commands-follow-the-command-time-limit/verification-only-task, a-command-that-ran-out-of-time-is-named-plainly/verification-only-task
  it("stops a slow command of a verification-only task, and the run stops for a person", async () => {
    const verifyOnly = (text: string) => `${text.trimEnd()}\n- [ ] 1.4 Confirm the project's checks pass (verify-only)\n`;
    // The control differs only in the limit, so the stop below comes from the command running out of time.
    const [r, ample] = await Promise.all([slowAfterReview(3, verifyOnly), slowAfterReview(3, verifyOnly, AMPLE)]);
    expect(existsSync(ample.started)).toBe(true);
    expect(existsSync(ample.mark)).toBe(true);
    expect(ample.run.state).toBe("done");
    expect(ample.w.prs).toHaveLength(1);

    expect(existsSync(r.started)).toBe(true);
    expect(existsSync(r.mark)).toBe(false);
    expect(r.run.state).toBe("awaiting_human");
    expect(r.run.tasks.map((t) => [t.id, t.status === "done"])).toEqual([["1.1", true], ["1.2", true], ["1.3", true], ["1.4", false]]);
    expect(r.w.calls.code).toBe(3);
    expect(r.w.prs).toHaveLength(0);
    expectNamesTimeout(r.run.reason, "check");

    // Approving runs the commands again, and no agent step is needed for the task to finish.
    const steps = () => ({ tester: r.w.calls.verify, coder: r.w.calls.code, review: r.w.calls.review });
    const before = steps();
    const commandRuns = () => readFileSync(r.runs, "utf8").split("\n").filter(Boolean).length;
    const runsBefore = commandRuns();
    const eventsBefore = r.events().length;
    rmSync(r.flag);
    expect(await main(["approve", r.id], r.w.env()), r.w.stderr()).toBe(0);
    expect(r.store.load(r.id).state).toBe("done");
    expect(steps()).toEqual(before);
    // The task's own verification runs the commands again, and the final checks then run them once more.
    expect(commandRuns() - runsBefore).toBeGreaterThanOrEqual(2);
    const after = r.events().slice(eventsBefore);
    const verified = after.findIndex((e) => e.gate === "verification" && e.taskId === "1.4" && e.ok === true);
    const final = after.findIndex((e) => e.gate === "final-verification");
    expect(verified).toBeGreaterThanOrEqual(0);
    expect(final).toBeGreaterThan(verified);
  }, TIMEOUT);

  // scenario: pinned-commands-follow-the-command-time-limit/final-checks-of-a-run
  it("stops a slow command in the final checks, opens no pull request and stops for a person", async () => {
    const r = await slowAfterReview(3);
    expect(existsSync(r.started)).toBe(true);
    expect(existsSync(r.mark)).toBe(false);
    expect(r.run.tasks.every((t) => t.status === "done")).toBe(true);
    expect(r.run.state).toBe("awaiting_human");
    expect(r.events().filter((e) => e.gate === "final-verification").at(-1)?.ok).toBe(false);
    expect(r.w.prs).toHaveLength(0);
  }, TIMEOUT);

  // scenario: a-command-that-ran-out-of-time-is-named-plainly/final-checks-of-a-run
  it("says in the final checks which command timed out and which one failed with exit 1", async () => {
    const markers = outside();
    const { flag } = markers;
    const w = await world({ config: limited() });
    w.script.approveReview = (call) => {
      if (call === 3) writeFileSync(flag, ""); // the last task's review: only the final checks follow
      return true;
    };
    const commands = (design: string) =>
      withCheck(`if [ -f ${flag} ]; then ${tracked(markers)}; fi`)(design).replace("- test: `node --test`", `- test: \`node --test\`\n- lint: \`if [ -f ${flag} ]; then exit 1; fi\``);
    expect(await main(["run", "add a slugify helper"], envWithDesign(w, commands)), w.stderr()).toBe(0);
    const { run, events } = await lastRun(w);
    expect(existsSync(markers.started)).toBe(true);
    expect(existsSync(markers.mark)).toBe(false);
    expect(run.tasks.every((t) => t.status === "done")).toBe(true);
    expect(run.state).toBe("awaiting_human");
    expect(events().filter((e) => e.gate === "final-verification").at(-1)?.ok).toBe(false);
    expect(w.prs).toHaveLength(0);
    expectNamesTimeout(run.reason, "check");
    expect(run.reason).toMatch(/\blint\b.*failed.*exit 1\b/);
    expect(run.reason).not.toMatch(/\blint\b (failed \()?timed out/);
  }, TIMEOUT);

  // scenario: pinned-commands-follow-the-command-time-limit/final-checks-of-a-follow-up-round, a-command-that-ran-out-of-time-is-named-plainly/final-checks-of-a-follow-up-round
  it("stops a slow command in the final checks of a follow-up round, pushes nothing and stops for a person", async () => {
    const { started, mark, flag } = outside();
    const w = await world({ config: limited() });
    await sh(w.repo, ["push", "-q", "origin", "main"]);
    expect(await main(["run", "add a slugify helper"], envWithDesign(w, withCheck(`if [ -f ${flag} ]; then ${tracked({ started, mark })}; fi`))), w.stderr()).toBe(0);
    const { store, id, files, run } = await lastRun(w);
    expect(run).toMatchObject({ state: "done" });
    const pushed = () => sh(w.bare, ["rev-parse", `refs/heads/${run.workspace!.branch}`]);
    const pushedBefore = await pushed();
    const log = new EventLog(files.events, id, { factory: "0.0.0" });
    const finalGates = () => log.read().filter((e) => e.gate === "final-verification");
    const gatesBefore = finalGates().length;

    const env = w.env();
    const done = (harness: "claude" | "codex", output: string): StepResult => ({ ok: true, output, exitCode: 0, timedOut: false, sessionRef: { harness, sessionId: "round" }, costUsd: 0.01, durationMs: 1, harnessVersion: "stub-1" });
    const comment: PullRequestComment = { id: "IC_one", body: "Could you take care of this?", url: "https://example.test/pr/1#comment-IC_one", createdAt: "2026-01-01T00:00:00Z", author: { login: "someone", bot: false } };
    const prClient: PullRequestClient = {
      ...env.prClient!,
      facts: async () => ({ state: "open", mergeable: "mergeable", threads: [], reviews: [], comments: [comment] }),
      reply: async () => undefined,
    };
    const adapters = {
      claude: {
        ...env.adapters!.claude,
        run: async (req: StepRequest) => {
          if (req.system.includes(coreLayer("reviewer.triage" as PromptKey))) {
            return done("claude", JSON.stringify({ comments: [{ id: comment.id, decision: "fix", kind: "other", request: "Tidy up the helper.", explanation: "asked for" }] }));
          }
          if (req.privilege !== "read-only") return done("claude", "written");
          writeFileSync(flag, ""); // the round is built with fast commands; only its final checks are slow
          return done("claude", JSON.stringify({ approve: true, comments: "", concerns: [] }));
        },
      },
      codex: {
        ...env.adapters!.codex,
        run: async (req: StepRequest) => {
          const lib = join(req.cwd, "lib.js");
          writeFileSync(lib, `${readFileSync(lib, "utf8")}// tidied\n`);
          return done("codex", "implemented");
        },
      },
    };
    startFollowUp(store, id, { maxRounds: 3, log });
    expect(await main(["resume", id], w.env({ adapters, prClient })), w.stderr()).toBe(0);

    expect(existsSync(flag)).toBe(true);
    expect(existsSync(started)).toBe(true);
    expect(existsSync(mark)).toBe(false);
    expect(store.load(id).state).toBe("awaiting_human");
    expect(await pushed()).toBe(pushedBefore);
    expect(finalGates().slice(gatesBefore).at(-1)?.ok).toBe(false);
    const reason = store.load(id).reason;
    expectNamesTimeout(reason, "check");
    const evidence = /evidence\/[\w.-]+\.txt/.exec(reason ?? "")?.[0];
    expect(evidence, reason).toBeDefined();
    expect(existsSync(join(store.dir(id), evidence!))).toBe(true);
  }, TIMEOUT);
});

describe("the command time limit in docs/configuration.md", () => {
  const doc = readFileSync("docs/configuration.md", "utf8");
  /** The text under a heading, up to the next heading of the given depth or shallower. */
  function section(heading: RegExp, depth: 2 | 3): string {
    const m = heading.exec(doc);
    expect(m, heading.source).not.toBeNull();
    const rest = doc.slice(m!.index + m![0].length);
    const end = rest.search(new RegExp(`^#{1,${depth}} `, "m"));
    return end === -1 ? rest : rest.slice(0, end);
  }

  // scenario: command-time-limit-setting/limit-not-set
  it("documents the setting and its default in the budgets section, and in the setup section's words on the limit", () => {
    const budgets = section(/^## Budgets and retries$/m, 2);
    expect(budgets).toMatch(/`(budgets\.)?maxCommandMs`[^\n]*(600000|10 minutes)/);
    expect(section(/^### Setting up the worktree$/m, 3)).toContain("maxCommandMs");
  });

  // scenario: a-looser-command-time-limit-is-visible/project-allows-longer-commands
  it("names the setting in the less-strict section", () => {
    expect(section(/^### When a project is less strict than you$/m, 3)).toContain("maxCommandMs");
  });
});
