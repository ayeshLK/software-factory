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

import { existsSync, mkdtempSync, readdirSync, realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { runCommand } from "../../src/platform/index.js";

// Spike 2.2: Codex session id capture, sandbox modes as role privileges, model selection.
function threadId(stdout: string): string | undefined {
  for (const line of stdout.split("\n")) {
    if (!line.startsWith("{")) continue;
    try {
      const e = JSON.parse(line) as { type?: string; thread_id?: string };
      if (e.type === "thread.started") return e.thread_id;
    } catch { /* not an event line */ }
  }
  return undefined;
}

function findRollout(id: string): string | undefined {
  const root = join(homedir(), ".codex", "sessions");
  const walk = (dir: string): string | undefined => {
    for (const name of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, name.name);
      if (name.isDirectory()) { const hit = walk(p); if (hit) return hit; }
      else if (name.name.endsWith(`${id}.jsonl`)) return p;
    }
    return undefined;
  };
  return existsSync(root) ? walk(root) : undefined;
}

async function step(sandbox: "read-only" | "workspace-write") {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), `spike-codex-${sandbox}-`)));
  const args = ["exec", "--sandbox", sandbox, "--skip-git-repo-check", "--json",
    "-o", join(cwd, "last.txt")];
  if (process.env.SPIKE_CODEX_MODEL) args.push("-m", process.env.SPIKE_CODEX_MODEL);
  args.push("Create a file named hello.txt containing the word hi. If you cannot, reply CANNOT.");
  const r = await runCommand("codex", args, { cwd, timeoutMs: 180_000 });
  const id = threadId(r.stdout);
  const wrote = existsSync(join(cwd, "hello.txt"));
  const rollout = id ? findRollout(id) : undefined;
  console.log(`${sandbox}: exit=${r.code} thread_id=${id} wroteFile=${wrote} rollout=${rollout ? "FOUND" : "NOT FOUND"}`);
  return { id, wrote, rollout };
}

const ro = await step("read-only");
const rw = await step("workspace-write");
const ok = !!ro.id && !ro.wrote && !!ro.rollout && !!rw.id && rw.wrote && !!rw.rollout;
console.log(ok ? "PASS" : "FAIL");
process.exitCode = ok ? 0 : 1;
