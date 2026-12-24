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
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { lockDirectory, LockBusyError, processExists } from "../run/lock.js";

function entryPath(home: string, repo: string, runId: string): string {
  const key = createHash("sha256").update(JSON.stringify({ repo, runId })).digest("hex");
  return join(home, "watch", "runs", `${key}.json`);
}

export function isEnrolled(home: string, repo: string, runId: string): boolean {
  return existsSync(entryPath(home, repo, runId));
}

export function removeEnrolment(home: string, repo: string, runId: string): void {
  rmSync(entryPath(home, repo, runId), { force: true });
}

export function enrolRun(home: string, repo: string, runId: string): void {
  const file = entryPath(home, repo, runId);
  const temporary = `${file}.${randomUUID()}.tmp`;
  mkdirSync(join(home, "watch", "runs"), { recursive: true });
  try {
    writeFileSync(temporary, JSON.stringify({ repo, runId }) + "\n", { mode: 0o600, flag: "wx" });
    renameSync(temporary, file);
  } finally {
    rmSync(temporary, { force: true });
  }
}

function watchEntries(home: string): string[] {
  try {
    const dir = join(home, "watch", "runs");
    return readdirSync(dir).filter((name) => /^[a-f0-9]{64}\.json$/.test(name)).sort().map((name) => join(dir, name));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

export function enrolledRuns(home: string, report: (message: string) => void) {
  return watchEntries(home).flatMap((file) => {
    try {
      const entry = JSON.parse(readFileSync(file, "utf8")) as { repo?: unknown; runId?: unknown } | null;
      if (typeof entry?.repo !== "string" || !isAbsolute(entry.repo) ||
        typeof entry.runId !== "string" || !/^[a-zA-Z0-9_-]+$/.test(entry.runId)) {
        throw new Error("invalid watch entry");
      }
      return [{ file, repo: entry.repo, runId: entry.runId }];
    } catch (error) {
      report(`${file}: ${error instanceof Error ? error.message : String(error)}`);
      return [];
    }
  });
}

interface WatcherLock {
  pid?: number;
  heartbeat?: number;
  owner?: string;
}

function readLock(home: string): WatcherLock | null {
  try {
    return JSON.parse(readFileSync(join(home, "watch", "watcher.lock"), "utf8")) as WatcherLock | null;
  } catch (error) {
    if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/** The lock's heartbeat is a Unix timestamp in milliseconds. */
export function watcherRunning(home: string, now = Date.now()): boolean {
  const lock = readLock(home);
  const pid = lock?.pid;
  const heartbeat = lock?.heartbeat;
  return typeof pid === "number" && Number.isSafeInteger(pid) && pid > 0 && pid <= 0x7fffffff
    && typeof heartbeat === "number" && now - heartbeat <= 120_000 && processExists(pid);
}

export function lockWatcher(home: string) {
  const dir = join(home, "watch");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "watcher.lock");
  const owner = randomUUID();
  const temp = join(dir, `watcher.${owner}.tmp`);
  const busy = "a watcher is already running";
  const guard = () => lockDirectory(join(dir, "watcher.claims"), busy);
  const refresh = () => {
    try {
      writeFileSync(temp, JSON.stringify({ pid: process.pid, heartbeat: Date.now(), owner }), { mode: 0o600, flag: "wx" });
      renameSync(temp, file);
    } finally {
      rmSync(temp, { force: true });
    }
  };
  const claim = guard();
  try {
    if (watcherRunning(home)) throw new Error(busy);
    refresh();
  } finally {
    claim.release();
  }
  return {
    refresh() {
      let updating;
      try {
        updating = guard();
      } catch (error) {
        if (error instanceof LockBusyError) return;
        throw error;
      }
      try {
        if (readLock(home)?.owner !== owner) throw new Error("the watcher lock was taken by another process");
        refresh();
      } finally {
        updating.release();
      }
    },
    async release() {
      // The guard keeps release from removing a replacement owner's lock.
      while (readLock(home)?.owner === owner) {
        let releasing;
        try {
          releasing = guard();
        } catch (error) {
          if (!(error instanceof LockBusyError)) throw error;
          await sleep(10);
          continue;
        }
        try {
          if (readLock(home)?.owner === owner) rmSync(file, { force: true });
        } finally {
          releasing.release();
        }
        return;
      }
    },
  };
}
