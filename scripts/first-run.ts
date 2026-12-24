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

// A real end-to-end session on a throwaway project: real Claude Code and Codex, a real git repository with a local
// bare remote. The only stand-ins are the pull request client (there is no GitHub here) and the approval channel,
// which approves as a clearly labelled operator and prints what it was shown.
//
//   npx tsx scripts/first-run.ts [workdir]

import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ApprovalChannel } from "../src/approval/channel.js";
import { main } from "../src/cli.js";
import { runCommand } from "../src/platform/index.js";
import type { PullRequestClient } from "../src/workspace/ship.js";

const work = process.argv[2] ?? mkdtempSync(join(tmpdir(), "factory-first-run-"));
const repo = join(work, "sample");
const bare = join(work, "remote.git");

async function sh(cwd: string, ...args: string[]): Promise<string> {
  const r = await runCommand("git", args, { cwd });
  if (r.code !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

mkdirSync(repo, { recursive: true });
mkdirSync(bare, { recursive: true });
await sh(bare, "init", "-q", "--bare", "-b", "main");
await sh(repo, "init", "-q", "-b", "main");
await sh(repo, "config", "user.name", "Factory Sample");
await sh(repo, "config", "user.email", "sample@example.com");
writeFileSync(join(repo, "package.json"), JSON.stringify({ name: "text-helpers", version: "1.0.0", private: true, scripts: { test: "node --test" } }, null, 2) + "\n");
writeFileSync(join(repo, "README.md"), "# text-helpers\n\nSmall text helpers. Tests run with `npm test` (Node's built-in test runner).\n");
writeFileSync(join(repo, ".gitignore"), "node_modules\n.factory/\n");
mkdirSync(join(repo, ".factory"));
writeFileSync(
  join(repo, ".factory", "config.json"),
  JSON.stringify(
    {
      roles: {
        planner: { harness: "claude", model: "sonnet" },
        coder: { harness: "codex", model: "gpt-6.2-sol" },
        reviewer: { harness: "claude", model: "sonnet" },
      },
      policy: { low: "auto", medium: "human", high: "human_plus_reviewer" },
      budgets: { maxCalls: 30, maxRetriesPerTask: 2, maxElapsedMs: 40 * 60 * 1000 },
    },
    null,
    2,
  ) + "\n",
);
await sh(repo, "add", "-A");
await sh(repo, "commit", "-qm", "initial");
await sh(repo, "remote", "add", "origin", bare);
await sh(repo, "push", "-q", "-u", "origin", "main");

const channel: ApprovalChannel = {
  request: async (r) => {
    console.log(`\n--- approval requested: ${r.title} ---\n${r.summary}\n${r.risk ? `risk: ${r.risk.level}\n` : ""}--- approved by the operator of this scripted session ---`);
    return { approved: true, by: "operator (scripted first run)", at: new Date().toISOString() };
  },
};
const prClient: PullRequestClient = {
  create: async (r) => {
    console.log(`\n[local stand-in for gh] pull request: ${r.head} -> ${r.base}\n${r.title}\n${r.body}`);
    return `local://${r.head}`;
  },
  state: async () => ({ state: "open" }),
  facts: async () => ({ state: "open", mergeable: "mergeable", threads: [], reviews: [], comments: [] }),
  permission: async () => "write",
  reply: async () => undefined,
};

const request =
  "Add a small module src/text.js exporting slugify(text), which lowercases, turns runs of non-alphanumeric characters into single hyphens and trims hyphens from the ends, and truncateWords(text, n), which keeps the first n words and appends an ellipsis character when it cut something off and throws a RangeError when n is not a positive integer. Use CommonJS and Node's built-in test runner.";

console.log(`work directory: ${work}`);
const env = { cwd: repo, stdout: process.stdout, stderr: process.stderr, stdin: process.stdin, channel, prClient };
let code = await main(["run", request, "--planner", "builtin", "--probe"], env);
console.log(`\nrun exited with ${code}\n`);
for (const args of [["status"], ["report", "--all"]]) {
  code = (await main(args, env)) || code;
}
