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

import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { runCommand } from "../../src/platform/index.js";

export async function sh(cwd: string, args: string[]): Promise<string> {
  const r = await runCommand("git", args, { cwd });
  if (r.code !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

/** A git repository with one commit, and a local identity so commits work anywhere. */
export async function initRepo(): Promise<string> {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "repo-")));
  await sh(dir, ["init", "-q", "-b", "main"]);
  await sh(dir, ["config", "user.email", "t@example.com"]);
  await sh(dir, ["config", "user.name", "Test"]);
  put(dir, "README.md", "hello\n");
  await sh(dir, ["add", "."]);
  await sh(dir, ["commit", "-qm", "initial"]);
  return dir;
}

export async function addBareRemote(repo: string): Promise<string> {
  const bare = realpathSync(mkdtempSync(join(tmpdir(), "remote-")));
  await sh(bare, ["init", "-q", "--bare"]);
  await sh(repo, ["remote", "add", "origin", bare]);
  return bare;
}

export function put(dir: string, rel: string, text: string): void {
  mkdirSync(dirname(join(dir, rel)), { recursive: true });
  writeFileSync(join(dir, rel), text);
}
