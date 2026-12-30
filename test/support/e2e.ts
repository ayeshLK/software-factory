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

import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ApprovalChannel, ApprovalDecision, ApprovalRequest } from "../../src/approval/channel.js";
import type { CliEnv } from "../../src/cli.js";
import type { AdapterSet } from "../../src/harness/preflight.js";
import type { HarnessAdapter, StepRequest, StepResult } from "../../src/harness/types.js";
import type { PullRequestClient, PullRequestRequest, PullRequestState } from "../../src/workspace/ship.js";
import { addBareRemote, initRepo, put } from "./git.js";
import { SLUG_FIXTURE } from "./workspace.js";

export const SCENARIOS = "slugify-text/punctuation-and-case, slugify-text/surrounding-separators, truncate-by-words/text-longer-than-the-limit, truncate-by-words/invalid-limit";
export const CONFIG = {
  roles: { planner: { harness: "claude", model: "opus" }, coder: { harness: "codex", model: "gpt-6.2-sol" }, reviewer: { harness: "claude", model: "sonnet" } },
  budgets: { maxCalls: 60, maxRetriesPerTask: 3 },
};

export interface Script {
  /** Called for each coder step with the number of the task being built; return true to write a wrong implementation. */
  badCode?: (task: number, attempt: number) => boolean;
  /** Called for each review step; return false to reject. */
  approveReview?: (call: number) => boolean;
  /** Called for each judgement of failed checks; returns the judge's reply. Without it the code is at fault. */
  judge?: (call: number) => string;
  /** Called for each tester step; return the test file to write instead of the usual one. */
  testSource?: (call: number) => string | undefined;
}

export interface World {
  repo: string;
  bare: string;
  env: (extra?: Partial<CliEnv>) => CliEnv;
  stdout: () => string;
  stderr: () => string;
  clearOutput: () => void;
  calls: { planner: string[]; verify: number; code: number; review: number; publish: number };
  prs: PullRequestRequest[];
  asked: ApprovalRequest[];
  /** What the next approvals say. Defaults to approving as "ayesh". */
  decisions: ((r: ApprovalRequest) => ApprovalDecision | Promise<ApprovalDecision>)[];
  script: Script;
  /** What the fake host says about a pull request; open until a test changes it. */
  prState: (url: string) => PullRequestState;
  /** This world's user factory directory (SOFTWARE_FACTORY_HOME): empty, so a developer's real one is never read. */
  home: string;
}

/** A repository with a remote, a config, and stub harnesses that behave like a simple, competent agent team. */
/** `setup` and `redCheck`: commands the fake planner declares in the plan's `## Setup` and `## Red check` sections. */
export async function world(options: { config?: unknown; withConfig?: boolean; setup?: string; redCheck?: string; tasks?: (text: string) => string } = {}): Promise<World> {
  const repo = await initRepo();
  const bare = await addBareRemote(repo);
  const home = mkdtempSync(join(tmpdir(), "sf-home-"));
  if (options.withConfig !== false) put(repo, ".software-factory/config.json", JSON.stringify(options.config ?? CONFIG, null, 2));
  let out = "";
  let err = "";
  const calls = { planner: [] as string[], verify: 0, code: 0, review: 0, publish: 0 };
  const w: World = {
    repo, bare, home, calls, prs: [], prState: () => ({ state: "open" }), asked: [], decisions: [], script: {},
    stdout: () => out, stderr: () => err, clearOutput: () => ((out = ""), (err = "")),
    env: () => ({ cwd: repo, stdout: { write: (s) => (out += s) }, stderr: { write: (s) => (err += s) }, stdin: process.stdin }),
  };
  let codeAttempts = 0;
  let judged = 0;
  const base = (name: "claude" | "codex"): Pick<HarnessAdapter, "name" | "version"> => ({ name, version: async () => "stub-1" });
  const result = (name: "claude" | "codex", output: string, id: string): StepResult => ({ ok: true, output, exitCode: 0, timedOut: false, sessionRef: { harness: name, sessionId: id }, costUsd: name === "claude" ? 0.02 : null, tokens: { input: 100, output: 20 }, durationMs: 1, harnessVersion: "stub-1" });

  const claude: HarnessAdapter = {
    ...base("claude"),
    run: async (req: StepRequest) => {
      if (req.role === "planner") {
        calls.planner.push(req.prompt);
        const dest = join(req.cwd, "openspec", "changes", "add-slugify");
        mkdirSync(join(req.cwd, "openspec", "changes"), { recursive: true });
        cpSync(SLUG_FIXTURE, dest, { recursive: true });
        const design = readFileSync(join(dest, "design.md"), "utf8").replace("- test: `python3 -m pytest -q`", "- test: `node --test`").replace(/^- lint: .*\n/m, "");
        const sections = [
          options.setup ? `\n## Setup\n\n- install: \`${options.setup}\`\n` : "",
          options.redCheck ? `\n## Red check\n\n- test: \`${options.redCheck}\`\n` : "",
        ];
        writeFileSync(join(dest, "design.md"), design + sections.join(""));
        if (options.tasks) writeFileSync(join(dest, "tasks.md"), options.tasks(readFileSync(join(dest, "tasks.md"), "utf8")));
        return result("claude", '{"change": "add-slugify"}', `planner${calls.planner.length}`);
      }
      if (req.prompt.startsWith("PHASE: VERIFY")) {
        const n = ++calls.verify;
        put(req.cwd, `test/t${n}.test.js`, w.script.testSource?.(n) ?? `// scenario: ${SCENARIOS}\nconst test = require("node:test");\nconst assert = require("node:assert");\ntest("f${n}", () => { assert.strictEqual(require("../lib.js").f${n}(), ${n}); });\n`);
        return result("claude", "tests written", `verify${n}`);
      }
      if (req.role === "publisher") {
        calls.publish++;
        return result("claude", JSON.stringify({ title: "feat(slug): add slugify", description: "Adds a slugify helper." }), `publish${calls.publish}`);
      }
      if (req.prompt.startsWith("PHASE: JUDGE")) return result("claude", w.script.judge?.(++judged) ?? JSON.stringify({ fault: "code", note: "", why: "the code does not meet the plan" }), "judge");
      const call = ++calls.review;
      const approve = w.script.approveReview?.(call) ?? true;
      return result("claude", JSON.stringify({ approve, comments: approve ? "" : "please rename things", concerns: [] }), `review${call}`);
    },
  };
  const codex: HarnessAdapter = {
    ...base("codex"),
    run: async (req: StepRequest) => {
      const n = calls.verify;
      calls.code++;
      codeAttempts = req.prompt.includes("FEEDBACK FROM THE LAST ATTEMPT") ? codeAttempts + 1 : 1;
      const lib = join(req.cwd, "lib.js");
      const bad = w.script.badCode?.(n, codeAttempts) ?? false;
      writeFileSync(lib, (existsSync(lib) ? readFileSync(lib, "utf8") : "") + `exports.f${n} = () => ${bad ? -1 : n};\n`);
      return result("codex", "implemented", `code${calls.code}`);
    },
  };
  const adapters: AdapterSet = { claude, codex };
  const channel: ApprovalChannel = {
    request: async (r) => {
      w.asked.push(r);
      const d = w.decisions.shift();
      return d ? d(r) : { approved: true, by: r.reviewerIndex === 0 ? "ayesh" : "maria", at: "2026-01-01T00:00:00Z" };
    },
  };
  const prClient: PullRequestClient = { create: async (r) => (w.prs.push(r), `https://example.test/pr/${w.prs.length}`), state: async (url) => w.prState(url),
    facts: async (url) => {
      const s = await w.prState(url);
      return s.state === "unreadable" ? s : { state: s.state, mergeable: "mergeable", threads: [], reviews: [], comments: [] };
    },
    permission: async () => "write",
    reply: async () => undefined,
  };
  w.env = (extra = {}) => ({
    cwd: repo, stdout: { write: (s) => (out += s) }, stderr: { write: (s) => (err += s) }, stdin: process.stdin,
    adapters, channel, prClient, userPromptDir: mkdtempSync(join(tmpdir(), "noprompts-")), parentEnv: { SOFTWARE_FACTORY_HOME: home }, ...extra,
  });
  return w;
}

/** Split a documented example into arguments, honouring double quotes. */
export function words(line: string): string[] {
  return [...line.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]!);
}
