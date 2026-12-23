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
import { mkdirSync, readdirSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import type { RunStore } from "./store.js";

export function processExists(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ESRCH") return false;
    if ((error as NodeJS.ErrnoException).code === "EPERM") return true;
    throw error;
  }
}

/** Publish a claim before checking for other owners. Simultaneous attempts may both refuse. */
export function lockRun(store: RunStore, runId: string): { release(): void } {
  return lockDirectory(join(store.dir(runId), "drive.lock"), `run ${runId} is in use`);
}

export class LockBusyError extends Error {}

export function lockDirectory(dir: string, busyMessage: string): { release(): void } {
  try {
    mkdirSync(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  const claim = `${process.pid}-${randomUUID()}`;
  const path = join(dir, claim);
  mkdirSync(path);
  const release = () => {
    try {
      rmdirSync(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  };

  try {
    for (const entry of readdirSync(dir)) {
      if (entry === claim) continue;
      const pid = Number(/^([1-9]\d*)-[\da-f-]+$/.exec(entry)?.[1]);
      if (!Number.isSafeInteger(pid) || pid > 0x7fffffff) continue;
      if (processExists(pid)) throw new LockBusyError(busyMessage);
      // Each claim has a unique path, so reaping it cannot remove a new owner's claim.
      try {
        rmdirSync(join(dir, entry));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
    return { release };
  } catch (error) {
    release();
    throw error;
  }
}
