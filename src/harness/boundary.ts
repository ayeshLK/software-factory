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


import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { runCommand } from "../platform/index.js";
import type { Harness } from "../schemas/config.js";

/**
 * Whether a harness can keep a step from reading some directories, including from the commands the step starts.
 * Both CLIs do this with an operating-system sandbox, which needs bubblewrap on Linux (and socat for Claude Code)
 * and is built in on macOS. A harness that cannot is never given work that depends on the boundary.
 */
export async function canDenyRead(harness: Harness): Promise<boolean> {
  return (await readBoundaryGaps(harness)).length === 0;
}

/** What is missing for a harness to keep a step from reading a directory: programs to install, or a platform it does not support. */
export async function readBoundaryGaps(harness: Harness): Promise<string[]> {
  if (process.platform === "darwin") return [];
  if (process.platform !== "linux") return [`the read boundary is not supported on ${process.platform}`];
  const missing: string[] = [];
  for (const bin of harness === "claude" ? ["bwrap", "socat"] : ["bwrap"]) {
    const r = await runCommand("sh", ["-c", `command -v ${bin}`], { timeoutMs: 5_000 });
    if (r.code !== 0) missing.push(`${bin} is not installed`);
  }
  return missing;
}

/**
 * Where the harnesses keep saved sessions. A review's prompt, with the diff, is in them, so a step that must not see the
 * implementation is denied these too. Only paths that exist are returned: a sandbox cannot deny what is not there.
 */
export function sessionPaths(env: NodeJS.ProcessEnv = process.env): string[] {
  const home = env.HOME || homedir();
  const claude = env.CLAUDE_CONFIG_DIR || join(home, ".claude");
  const codex = codexHome(env, home);
  return [join(claude, "projects"), join(claude, "history.jsonl"), join(codex, "sessions"), join(codex, "history.jsonl")].filter((path) => existsSync(path));
}

/** Claude Code: a deny rule stops its file tools, and the sandbox stops the commands it starts. Both are needed. */
export function claudeDenyReadArgs(dirs: readonly string[]): string[] {
  const rules = dirs.map((dir) => `Read(/${dir}/**)`).join(",");
  const settings = { sandbox: { enabled: true, filesystem: { denyRead: [...dirs] } } };
  return ["--disallowedTools", rules, "--settings", JSON.stringify(settings)];
}

export interface CodexProfile {
  /** The `--profile` name. */
  name: string;
  remove(): void;
}

/** Where Codex looks for layered profile files. */
export function codexHome(env: NodeJS.ProcessEnv, home?: string): string {
  return env.CODEX_HOME || join(home ?? homedir(), ".codex");
}

/**
 * Codex takes permission profiles only from files in its home directory, so a step with a read boundary gets a
 * profile file of its own, named after the step and removed when it ends. The profile reads everything except the
 * given directories and writes only the working directory when the privilege allows writing.
 */
export function writeCodexProfile(codexHomeDir: string, dirs: readonly string[], writable: boolean): CodexProfile {
  const name = `factory-${createHash("sha1").update(dirs.join("\0")).digest("hex").slice(0, 6)}-${randomBytes(4).toString("hex")}`;
  const quote = (path: string) => JSON.stringify(path);
  const lines = [
    `default_permissions = "boundary"`,
    "",
    "[permissions.boundary.filesystem]",
    `":root" = "read"`,
    ...dirs.map((dir) => `${quote(dir)} = "deny"`),
  ];
  if (writable) lines.push("", `[permissions.boundary.filesystem.":workspace_roots"]`, `"." = "write"`);
  mkdirSync(codexHomeDir, { recursive: true });
  const file = join(codexHomeDir, `${name}.config.toml`);
  writeFileSync(file, `${lines.join("\n")}\n`, { mode: 0o600 });
  return { name, remove: () => rmSync(file, { force: true }) };
}
