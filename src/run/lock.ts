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

import { randomUUID } from "node:crypto";
import { linkSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { RunStore } from "./store.js";

export class RunBusyError extends Error {}

type LockStatus = "absent" | "held" | "stale";

function hasCode(error: unknown, code: string): boolean {
  return (error as NodeJS.ErrnoException).code === code;
}

function lockStatus(file: string): LockStatus {
  let contents: string;
  try {
    contents = readFileSync(file, "utf8");
  } catch (error) {
    if (hasCode(error, "ENOENT")) return "absent";
    throw error;
  }

  let pid: unknown;
  try {
    pid = JSON.parse(contents)?.pid;
  } catch {
    return "held";
  }
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0 || pid > 0x7fffffff) return "held";
  try {
    process.kill(pid, 0);
    return "held";
  } catch (error) {
    if (hasCode(error, "ESRCH")) return "stale";
    if (hasCode(error, "EPERM")) return "held";
    throw error;
  }
}

export function isRunDriven(store: RunStore, runId: string): boolean {
  return lockStatus(join(store.dir(runId), "driver.lock")) === "held";
}

export function acquireRunLock(store: RunStore, runId: string, via: "cli" | "dashboard"): () => void {
  const file = join(store.dir(runId), "driver.lock");
  const busy = () => new RunBusyError(`run ${runId} is already running`);
  if (lockStatus(file) === "held") throw busy();

  // Publish a complete record atomically so even a killed writer leaves a readable PID.
  const candidate = `${file}.${randomUUID()}`;
  try {
    writeFileSync(candidate, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString(), via }), { flag: "wx" });
    claim(file, candidate, busy);
  } finally {
    rmSync(candidate, { force: true });
  }

  let released = false;
  return () => {
    if (released) return;
    rmSync(file, { force: true });
    released = true;
  };
}

function claim(file: string, candidate: string, busy: () => RunBusyError): void {
  const link = () => {
    try {
      linkSync(candidate, file);
      return true;
    } catch (error) {
      if (hasCode(error, "EEXIST")) return false;
      throw error;
    }
  };

  if (link()) return;
  if (lockStatus(file) === "held") throw busy();

  // Serialize the recheck and removal so competing takeovers cannot unlink a new driver's lock.
  const guard = `${file}.takeover`;
  claim(guard, candidate, busy);
  try {
    if (lockStatus(file) === "stale") rmSync(file);
    if (!link()) throw busy();
  } finally {
    rmSync(guard);
  }
}
