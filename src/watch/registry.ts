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

import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { processExists } from "../run/lock.js";

export function enrolRun(home: string, repo: string, runId: string): void {
  const entry = JSON.stringify({ repo, runId });
  const key = createHash("sha256").update(entry).digest("hex");
  const dir = join(home, "watch", "runs");
  const temporary = join(dir, `${key}.${randomUUID()}.tmp`);
  mkdirSync(dir, { recursive: true });
  try {
    writeFileSync(temporary, entry + "\n", { mode: 0o600, flag: "wx" });
    renameSync(temporary, join(dir, `${key}.json`));
  } finally {
    rmSync(temporary, { force: true });
  }
}

/** The lock's heartbeat is a Unix timestamp in milliseconds. */
export function watcherRunning(home: string, now = Date.now()): boolean {
  try {
    const lock = JSON.parse(readFileSync(join(home, "watch", "watcher.lock"), "utf8")) as
      { pid?: number; heartbeat?: number } | null;
    const pid = lock?.pid;
    const heartbeat = lock?.heartbeat;
    return typeof pid === "number" && Number.isSafeInteger(pid) && pid > 0 && pid <= 0x7fffffff
      && typeof heartbeat === "number" && now - heartbeat <= 120_000 && processExists(pid);
  } catch (error) {
    if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}
