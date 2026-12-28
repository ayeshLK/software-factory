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

import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { resolveConfig } from "../config/load.js";
import { checkWatchedRun, type DriveDeps } from "../orchestrator/drive.js";
import { RunStore } from "../run/store.js";
import { GhPullRequestClient } from "../workspace/ship.js";
import { factoryDir } from "../workspace/git.js";
import { enrolledRuns, lockWatcher } from "./registry.js";

const TICK_MS = 60_000;

interface WatchOptions {
  home: string;
  env: NodeJS.ProcessEnv;
  once: boolean;
  signal?: AbortSignal;
  clock?: () => Date;
  waitForTick?: (signal: AbortSignal) => Promise<void>;
  out: (message: string) => void;
  report: (message: string) => void;
  deps: Pick<DriveDeps, "adapters" | "channel" | "userPromptDir" | "verifyTimeoutMs"> & { prClient?: DriveDeps["prClient"] };
}

export async function watchRuns({
  home, env, once, signal, out, report, deps, clock = () => new Date(),
  waitForTick = (signal) => sleep(TICK_MS, undefined, { signal }),
}: WatchOptions): Promise<void> {
  if (signal?.aborted) return;
  const lock = lockWatcher(home);
  const shutdown = new AbortController();
  const stop = () => shutdown.abort();
  let heartbeatError: unknown;
  const heartbeat = setInterval(() => {
    try {
      lock.refresh();
    } catch (error) {
      heartbeatError = error;
      stop();
    }
  }, TICK_MS / 2);
  const stopped = signal ? AbortSignal.any([signal, shutdown.signal]) : shutdown.signal;
  const prClient = deps.prClient ?? new GhPullRequestClient(stopped);
  const lastChecked = new Map<string, number>();
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  try {
    let entries = enrolledRuns(home, report);
    out(entries.length ? `Watching ${entries.map(({ runId, repo }) => `${runId} (${repo})`).join(", ")}` : "No runs enrolled for watching.");
    while (!stopped.aborted) {
      for (const { file, repo, runId } of entries) {
        if (stopped.aborted) break;
        try {
          if (!existsSync(repo)) throw new Error("repository is missing");
          const { config } = resolveConfig({ repo, env });
          const now = clock().getTime();
          if (now - (lastChecked.get(file) ?? -Infinity) < config.followUp.pollMinutes * 60_000) continue;
          lastChecked.set(file, now);
          const store = new RunStore(join(await factoryDir(repo, stopped), "runs"), clock);
          if (await checkWatchedRun({ ...deps, prClient, store, repo, home, config, env, clock, out, signal: stopped }, runId) === "remove") {
            rmSync(file, { force: true });
            lastChecked.delete(file);
          }
        } catch (error) {
          if (!stopped.aborted) report(`watch ${runId} (${repo}): ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      if (once || stopped.aborted) break;
      try {
        await waitForTick(stopped);
      } catch (error) {
        if (!stopped.aborted) throw error;
      }
      if (stopped.aborted) break;
      entries = enrolledRuns(home, report);
    }
    if (heartbeatError) throw heartbeatError;
  } finally {
    clearInterval(heartbeat);
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    await lock.release();
  }
}
