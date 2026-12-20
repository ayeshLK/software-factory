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

import { existsSync, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { SessionRef } from "../schemas/events.js";
import type { EventLog } from "../trace/log.js";

/** Claude Code stores sessions under ~/.claude/projects/<real cwd with non-alphanumerics replaced by "-">/<id>.jsonl */
export function claudeLogPath(cwd: string, sessionId: string, home: string = homedir()): string {
  const real = existsSync(cwd) ? realpathSync(cwd) : cwd;
  return join(home, ".claude", "projects", real.replace(/[^a-zA-Z0-9]/g, "-"), `${sessionId}.jsonl`);
}

/** Codex stores rollouts under ~/.codex/sessions/YYYY/MM/DD/rollout-<timestamp>-<thread id>.jsonl */
export function findCodexRollout(threadId: string, home: string = homedir()): string | undefined {
  const root = join(home, ".codex", "sessions");
  if (!existsSync(root)) return undefined;
  const walk = (dir: string): string | undefined => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, entry.name);
      if (entry.isDirectory()) {
        const hit = walk(p);
        if (hit) return hit;
      } else if (entry.name.endsWith(`${threadId}.jsonl`)) return p;
    }
    return undefined;
  };
  return walk(root);
}

/** The most recent rollout written at or after `sinceMs`. Used when Codex runs interactively and prints no event stream. */
export function findNewestCodexRollout(sinceMs: number, home: string = homedir()): string | undefined {
  const root = join(home, ".codex", "sessions");
  if (!existsSync(root)) return undefined;
  let best: { path: string; mtime: number } | undefined;
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, entry.name);
      if (entry.isDirectory()) walk(p);
      else if (entry.name.startsWith("rollout-") && entry.name.endsWith(".jsonl")) {
        const mtime = statSync(p).mtimeMs;
        if (mtime >= sinceMs && (!best || mtime > best.mtime)) best = { path: p, mtime };
      }
    }
  };
  walk(root);
  return best?.path;
}

export function sessionExists(ref: SessionRef | null, home: string = homedir()): boolean {
  if (!ref) return false;
  if (ref.path) return existsSync(ref.path);
  return ref.harness === "codex" ? findCodexRollout(ref.sessionId, home) !== undefined : false;
}

/** At the end of a run, record whether each referenced session still exists. Null references are skipped. */
export function recordSessionExistence(
  log: EventLog,
  refs: { taskId?: string; ref: SessionRef | null }[],
  home: string = homedir(),
): void {
  for (const { taskId, ref } of refs) {
    if (!ref) continue;
    log.append({
      type: "session.check",
      taskId,
      sessionRef: ref,
      ok: sessionExists(ref, home),
    });
  }
}
