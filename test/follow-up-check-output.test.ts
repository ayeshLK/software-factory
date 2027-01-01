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

// The output of failed final checks in a follow-up round is kept in the run's evidence. Each run here pins a second
// command, `check`, which is a script outside the repository: it passes until a test writes its control file, so the
// rounds are built green and only the final checks fail.

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { main } from "../src/cli.js";
import type { StepRequest, StepResult } from "../src/harness/types.js";
import { coreLayer, type PromptKey } from "../src/prompts/core.js";
import { startFollowUp } from "../src/run/follow-up.js";
import { RunStore } from "../src/run/store.js";
import { exportRun } from "../src/trace/export.js";
import { EventLog } from "../src/trace/log.js";
import { runFiles } from "../src/trace/paths.js";
import { factoryDir } from "../src/workspace/git.js";
import type { PullRequestClient, PullRequestComment } from "../src/workspace/ship.js";
import { CONFIG, world } from "./support/e2e.js";
import { put, sh } from "./support/git.js";

const SHIP_FILE = "final-verification.txt";
const file = (n: number) => `follow-up-final-verification-${n}.txt`;
const ref = (n: number) => `evidence/${file(n)}`;

/** Two parts that the failing command joins when it runs, so the whole string is written nowhere else. */
type Parts = [string, string];
const FIRST: Parts = ["distinctive-first-", "failure-7c1e"];
const SECOND: Parts = ["distinctive-second-", "failure-b94a"];

function checkScript() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "sf-check-")));
  const script = join(dir, "check.cjs");
  const control = join(dir, "control.json");
  writeFileSync(script, `const fs = require("node:fs");
const control = ${JSON.stringify(control)};
if (fs.existsSync(control)) {
  const state = JSON.parse(fs.readFileSync(control, "utf8"));
  if (state.push) require("node:child_process").execFileSync("git", ["-C", state.push.clone, "push", "-q", "origin", state.push.branch], { stdio: "ignore" });
  delete state.push;
  const parts = state.messages.length > 1 ? state.messages.shift() : state.messages[0];
  fs.writeFileSync(control, JSON.stringify(state));
  process.stdout.write(parts.join("") + "\\n");
  process.exitCode = 3;
}
`);
  return {
    command: `node ${script}`,
    /** From now on the command fails, printing these in turn (the last one repeats). */
    fail: (messages: Parts[], push?: { clone: string; branch: string }) => writeFileSync(control, JSON.stringify({ messages, push })),
    /** From now on the command passes again. */
    repair: () => rmSync(control, { force: true }),
  };
}

interface Options {
  /** Files pushed to the base branch; the host then reports a conflict. */
  base?: Record<string, string>;
}

/** A done run with two pinned commands, whose pull request has work for a round. */
async function setup(options: Options = {}) {
  const w = await world({ config: { ...CONFIG, risk: { sensitivePaths: ["secrets/**"] } } });
  await sh(w.repo, ["push", "-q", "origin", "main"]);
  const check = checkScript();
  const planned = w.env();
  const original = planned.adapters!.claude;
  const code = await main(["run", "add a slugify helper"], {
    ...planned,
    adapters: {
      ...planned.adapters!,
      claude: {
        ...original,
        run: async (req: StepRequest) => {
          const result = await original.run(req);
          if (req.role === "planner") {
            const design = join(req.cwd, "openspec", "changes", "add-slugify", "design.md");
            writeFileSync(design, readFileSync(design, "utf8").replace("- test: `node --test`", `- test: \`node --test\`\n- check: \`${check.command}\``));
          }
          return result;
        },
      },
    },
  });
  expect(code, w.stderr()).toBe(0);
  const store = new RunStore(join(await factoryDir(w.repo), "runs"));
  const id = store.list().at(-1)!;
  const run = store.load(id);
  expect(run).toMatchObject({ state: "done" });
  expect(run.pinnedCommands?.map((c) => c.name)).toEqual(["test", "check"]);
  const { branch } = run.workspace!;
  const files = runFiles(store, id);
  const log = new EventLog(files.events, id, { factory: "0.0.0" });

  const person = async (on: string = branch) => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "person-")));
    await sh(dir, ["clone", "-q", "--branch", on, w.bare, "."]);
    await sh(dir, ["config", "user.email", "person@example.com"]);
    await sh(dir, ["config", "user.name", "Person"]);
    const commit = async (changes: Record<string, string>) => {
      for (const [name, text] of Object.entries(changes)) put(dir, name, text);
      await sh(dir, ["add", "-A"]);
      await sh(dir, ["commit", "-qm", `a person changes ${on}`]);
      return sh(dir, ["rev-parse", "HEAD"]);
    };
    const push = async (changes: Record<string, string>) => {
      const sha = await commit(changes);
      await sh(dir, ["push", "-q", "origin", on]);
      return sha;
    };
    return { dir, commit, push };
  };
  if (options.base) await (await person("main")).push(options.base);

  const pushed = () => sh(w.bare, ["rev-parse", `refs/heads/${branch}`]);
  const pushedBefore = await pushed();
  const askedBefore = w.asked.length;
  const gatesBefore = log.read().filter((e) => e.gate === "final-verification").length;

  const state = { commentId: "IC_one" };
  const agents: { code: (cwd: string) => void | Promise<void>; review: (cwd: string) => void | Promise<void> } = {
    code: (cwd) => {
      const lib = join(cwd, "lib.js");
      writeFileSync(lib, readFileSync(lib, "utf8").replace("exports.f1 = () => 1;", "const firstValue = () => 1;\nexports.f1 = firstValue;"));
    },
    review: () => undefined,
  };
  const done = (harness: "claude" | "codex", output: string): StepResult => ({ ok: true, output, exitCode: 0, timedOut: false, sessionRef: { harness, sessionId: "round" }, costUsd: 0.01, durationMs: 1, harnessVersion: "stub-1" });
  const cli = (command: "resume" | "approve") => {
    const env = w.env();
    const adapters = {
      claude: {
        ...env.adapters!.claude,
        run: async (req: StepRequest) => {
          if (req.system.includes(coreLayer("reviewer.triage" as PromptKey))) {
            return done("claude", JSON.stringify({ comments: [{ id: state.commentId, decision: "fix", kind: "other", request: "Tidy up the helper.", explanation: "asked for" }] }));
          }
          if (req.privilege !== "read-only") return done("claude", "written");
          await agents.review(req.cwd);
          return done("claude", JSON.stringify({ approve: true, comments: "", concerns: [] }));
        },
      },
      codex: {
        ...env.adapters!.codex,
        run: async (req: StepRequest) => {
          await agents.code(req.cwd);
          return done("codex", "implemented");
        },
      },
    };
    const prClient: PullRequestClient = {
      ...env.prClient!,
      facts: async () => {
        const comment: PullRequestComment = {
          id: state.commentId, body: "Could you take care of this?", url: `https://example.test/pr/1#comment-${state.commentId}`,
          createdAt: "2026-01-01T00:00:00Z", author: { login: "someone", bot: false },
        };
        return { state: "open", mergeable: options.base ? "conflicting" : "mergeable", threads: [], reviews: [], comments: [comment] };
      },
      reply: async () => undefined,
    };
    w.clearOutput();
    return main([command, id], w.env({ adapters, prClient }));
  };

  const round = async () => {
    startFollowUp(store, id, { maxRounds: 3, log });
    expect(await cli("resume"), w.stderr()).toBe(0);
    return store.load(id);
  };
  const approve = async () => {
    await cli("approve");
    return store.load(id);
  };
  /** A round that is built with green commands, whose final checks then fail. */
  const failingRound = async (messages: Parts[] = [FIRST]) => {
    // A round that brings in the base reviews that first, while the commands must still pass. Only the round's last
    // review, of the tree that holds the comment fix, makes the command fail.
    agents.review = (cwd) => {
      if (readFileSync(join(cwd, "lib.js"), "utf8").includes("firstValue")) check.fail(messages);
    };
    const after = await round();
    expect(after.state, w.stderr()).toBe("awaiting_human");
    agents.review = () => undefined;
    return after;
  };
  /** The `final-verification` gate events of the follow-up rounds. */
  const gates = () => log.read().filter((e) => e.gate === "final-verification").slice(gatesBefore);
  const evidence = (name: string) => readFileSync(join(files.evidence, name), "utf8");
  const followUpFiles = () => (existsSync(files.evidence) ? readdirSync(files.evidence) : []).filter((n) => n.startsWith("follow-up-final-verification")).sort();
  const kept = (parts: Parts) => `$ ${check.command}  (check, exit 3)\n${parts.join("")}`;

  return { w, store, id, files, log, branch, check, person, pushed, pushedBefore, asked: () => w.asked.length - askedBefore, state, agents, round, approve, failingRound, gates, evidence, followUpFiles, kept };
}

type Setup = Awaited<ReturnType<typeof setup>>;

/** The round stopped once with its output kept, then a person approved it with the command passing again. */
async function failThenPass(d: Setup) {
  await d.failingRound();
  expect(d.gates().at(-1)?.evidenceRef).toBe(ref(1));
  expect(await d.pushed()).toBe(d.pushedBefore);
  await d.check.repair();
  return d.approve();
}

async function expectPushedWithoutAsking(d: Setup, after: Awaited<ReturnType<Setup["approve"]>>) {
  expect(after.state, d.w.stderr()).toBe("done");
  expect(await d.pushed()).not.toBe(d.pushedBefore);
  expect(after.followUp?.lastPushedCommit).toBe(await d.pushed());
  expect(d.asked()).toBe(0);
  expect(d.gates().at(-1)?.ok).toBe(true);
  expect(d.gates().at(-1)?.evidenceRef).toBeUndefined();
  expect(d.followUpFiles()).toEqual([file(1)]);
}

const lastRisk = (d: Setup) => d.log.read().filter((e) => e.type === "risk").at(-1)?.data;

describe("a follow-up round whose final checks pass is still pushed without asking", () => {
  it("scenario: every-push-is-verified-and-its-risk-recorded/policy-is-auto - after a kept failure, passing checks push without asking", async () => {
    const d = await setup();

    await expectPushedWithoutAsking(d, await failThenPass(d));
  });

  it("scenario: every-push-is-verified-and-its-risk-recorded/sensitive-path-touched - after a kept failure, a sensitive change is pushed and recorded as high", async () => {
    const d = await setup();
    const tidy = d.agents.code;
    d.agents.code = async (cwd) => {
      await tidy(cwd);
      put(cwd, "secrets/token.txt", "placeholder\n");
    };

    await expectPushedWithoutAsking(d, await failThenPass(d));

    expect(lastRisk(d)).toMatchObject({ computed: "high", effective: "high", reasons: expect.stringContaining("secrets/token.txt") });
  });

  it("scenario: every-push-is-verified-and-its-risk-recorded/merged-base-changes-do-not-raise-risk - after a kept failure, a sensitive file from the base does not raise the risk", async () => {
    const d = await setup({ base: { "secrets/from-base.txt": "placeholder\n" } });

    await expectPushedWithoutAsking(d, await failThenPass(d));

    expect(await sh(d.w.bare, ["show", `refs/heads/${d.branch}:secrets/from-base.txt`])).toBe("placeholder");
    expect(lastRisk(d)).not.toMatchObject({ computed: "high" });
    expect(lastRisk(d)?.reasons).not.toContain("secrets/from-base.txt");
  });
});

describe("the output of failed final checks is kept", () => {
  it("scenario: every-push-is-verified-and-its-risk-recorded/final-checks-fail - nothing is pushed, the run waits and the output is there to read", async () => {
    const d = await setup();

    const after = await d.failingRound();

    expect(after.state).toBe("awaiting_human");
    expect(after.followUp?.active).toBeDefined();
    expect(await d.pushed()).toBe(d.pushedBefore);
    expect(d.asked()).toBe(0);
    expect(d.gates().at(-1)).toMatchObject({ ok: false, evidenceRef: ref(1) });
    expect(d.evidence(file(1))).toContain(FIRST.join(""));
  });

  it("scenario: every-push-is-verified-and-its-risk-recorded/output-of-failed-checks-is-kept - the file holds the failing command only, as the ship gate writes it", async () => {
    const d = await setup();

    await d.failingRound();

    expect(d.gates()).toHaveLength(1);
    expect(d.gates()[0]).toMatchObject({ ok: false, evidenceRef: ref(1), data: { failing: "check" } });
    expect(d.followUpFiles()).toEqual([file(1)]);
    // Exact content: the other pinned command passed and printed its own report, none of which is here.
    expect(d.evidence(file(1))).toBe(d.kept(FIRST));
  });

  it("scenario: every-push-is-verified-and-its-risk-recorded/stop-reason-names-the-output-file - the reason names the command and the referenced file", async () => {
    const d = await setup();

    const after = await d.failingRound();

    expect(after.reason).toContain(`final checks failed: check (details in ${ref(1)})`);
    expect(d.gates().at(-1)?.evidenceRef).toBe(ref(1));
  });

  it("scenario: every-push-is-verified-and-its-risk-recorded/checks-fail-again-in-the-same-round - approving and failing again adds a second file", async () => {
    const d = await setup();
    await d.failingRound();

    d.check.fail([SECOND]);
    const after = await d.approve();

    expect(after.state).toBe("awaiting_human");
    expect(await d.pushed()).toBe(d.pushedBefore);
    expect(d.followUpFiles()).toEqual([file(1), file(2)]);
    expect(d.evidence(file(1))).toBe(d.kept(FIRST));
    expect(d.evidence(file(2))).toBe(d.kept(SECOND));
    expect(d.gates().map((e) => e.evidenceRef)).toEqual([ref(1), ref(2)]);
    expect(after.reason).toContain(`(details in ${ref(2)})`);
  });

  it("scenario: every-push-is-verified-and-its-risk-recorded/checks-fail-in-different-rounds - a later round takes the next number", async () => {
    const d = await setup();
    await d.failingRound();
    await d.check.repair();
    expect((await d.approve()).state, d.w.stderr()).toBe("done");

    d.state.commentId = "IC_two";
    d.agents.code = (cwd) => {
      const lib = join(cwd, "lib.js");
      writeFileSync(lib, `${readFileSync(lib, "utf8")}// tidied again\n`);
    };
    const after = await d.failingRound([SECOND]);

    expect(d.followUpFiles()).toEqual([file(1), file(2)]);
    expect(d.evidence(file(1))).toBe(d.kept(FIRST));
    expect(d.evidence(file(2))).toBe(d.kept(SECOND));
    expect(d.gates().filter((e) => !e.ok).map((e) => e.evidenceRef)).toEqual([ref(1), ref(2)]);
    expect(after.reason).toContain(`(details in ${ref(2)})`);
  });

  it("scenario: every-push-is-verified-and-its-risk-recorded/checks-fail-in-different-rounds - a number already taken is never written over", async () => {
    const d = await setup();
    mkdirSync(d.files.evidence, { recursive: true });
    writeFileSync(join(d.files.evidence, file(1)), "an earlier failure\n");

    const after = await d.failingRound();

    expect(d.evidence(file(1))).toBe("an earlier failure\n");
    expect(d.evidence(file(2))).toBe(d.kept(FIRST));
    expect(d.gates().at(-1)?.evidenceRef).toBe(ref(2));
    expect(after.reason).toContain(`(details in ${ref(2)})`);
  });

  it("scenario: every-push-is-verified-and-its-risk-recorded/ship-gate-evidence-is-left-alone - the ship gate's file is unchanged", async () => {
    const d = await setup();
    mkdirSync(d.files.evidence, { recursive: true });
    writeFileSync(join(d.files.evidence, SHIP_FILE), "kept by the ship gate\n");

    await d.failingRound();

    expect(d.evidence(SHIP_FILE)).toBe("kept by the ship gate\n");
    expect(d.gates().at(-1)?.evidenceRef).toBe(ref(1));
    expect(d.evidence(file(1))).toBe(d.kept(FIRST));
  });

  it("scenario: every-push-is-verified-and-its-risk-recorded/checks-fail-again-after-a-commit-is-pushed-during-them - each failure has its file and the reason names the last", async () => {
    const d = await setup();
    let theirs = "";
    d.agents.review = async () => {
      const p = await d.person();
      theirs = await p.commit({ "NOTES.md": "from a person\n" });
      d.check.fail([FIRST, SECOND], { clone: p.dir, branch: d.branch });
    };

    const after = await d.round();

    expect(after.state, d.w.stderr()).toBe("awaiting_human");
    expect(await d.pushed()).toBe(theirs);
    expect(d.followUpFiles()).toEqual([file(1), file(2)]);
    expect(d.evidence(file(1))).toBe(d.kept(FIRST));
    expect(d.evidence(file(2))).toBe(d.kept(SECOND));
    expect(d.gates().map((e) => e.evidenceRef)).toEqual([ref(1), ref(2)]);
    expect(after.reason).toContain(`(details in ${ref(2)})`);
    expect(after.reason).not.toContain(ref(1));
  });

  it("scenario: every-push-is-verified-and-its-risk-recorded/check-output-stays-out-of-the-trace - the string is in the evidence file only", async () => {
    const d = await setup();

    await d.failingRound();

    expect(d.evidence(file(1))).toContain(FIRST.join(""));
    expect(readFileSync(d.files.events, "utf8")).not.toContain(FIRST.join(""));
    expect(readFileSync(d.files.run, "utf8")).not.toContain(FIRST.join(""));
  });

  it("scenario: every-push-is-verified-and-its-risk-recorded/exported-check-output-is-redacted - the export holds the file without the secret", async () => {
    const d = await setup();
    const parts: Parts = ["ghp_", "Ab1".repeat(10)];
    const secret = parts.join("");
    await d.failingRound([parts]);
    expect(d.evidence(file(1))).toContain(secret);

    const out = join(mkdtempSync(join(tmpdir(), "sf-export-")), "bundle");
    const manifest = exportRun(d.store, d.id, out);

    expect(manifest.files).toContain(ref(1));
    const exported = readFileSync(join(out, ref(1)), "utf8");
    expect(exported).toContain("(check, exit 3)");
    expect(exported).toContain("[REDACTED]");
    expect(exported).not.toContain(secret);
  });
});

describe("passing commands write no file", () => {
  it("scenario: every-push-is-verified-and-its-risk-recorded/passing-checks-write-no-file - commands and traceability both pass", async () => {
    const d = await setup();

    // The helper checks that only the earlier failure's file exists and that the passing gate event references none.
    await expectPushedWithoutAsking(d, await failThenPass(d));
  });

  it("scenario: every-push-is-verified-and-its-risk-recorded/passing-checks-write-no-file - the commands pass and only traceability fails", async () => {
    const d = await setup();
    await d.failingRound();
    await d.check.repair();
    // A person removes the scenario claims, so the traceability check fails while every command passes.
    const p = await d.person();
    const claims: Record<string, string> = {};
    for (const name of (await sh(p.dir, ["ls-files", "test"])).split("\n")) {
      claims[name] = readFileSync(join(p.dir, name), "utf8").replace(/^\/\/ scenario: .*\n/m, "");
    }
    await p.push(claims);

    const after = await d.approve();

    expect(after.state).toBe("awaiting_human");
    expect(after.reason).toContain("scenarios not claimed");
    expect(after.reason).not.toContain("details in");
    expect(d.gates().at(-1)?.ok).toBe(true);
    expect(d.gates().at(-1)?.evidenceRef).toBeUndefined();
    expect(d.followUpFiles()).toEqual([file(1)]);
  });
});
