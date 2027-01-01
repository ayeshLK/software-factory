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

import { buildEnv } from "../harness/env.js";
import { runCommand } from "../platform/index.js";
import { DEFAULT_MAX_COMMAND_MS } from "../schemas/config.js";
import type { PinnedCommand } from "../schemas/run.js";

export interface CommandResult {
  name: string;
  command: string;
  ok: boolean;
  exitCode: number | null;
  timedOut: boolean;
  /** Tail of combined output, enough to give an agent feedback without flooding its context. */
  output: string;
  durationMs: number;
  /** The time limit the command ran under. */
  limitMs?: number;
}

const TAIL = 6000;

/** How a stop names a command that ran out of time. It holds no output, so it is safe for the trace and the run's reason. */
export function timedOutText(result: Pick<CommandResult, "name" | "limitMs">): string {
  const limit = result.limitMs === undefined ? "" : ` after ${result.limitMs} ms (budgets.maxCommandMs sets the limit)`;
  return `${result.name} timed out${limit}`;
}

/**
 * Run the pinned verification commands. The factory runs them and trusts only their exit status; an agent's
 * claim that tests pass is never consulted. Commands see an allow-listed environment, not the whole parent one.
 */
export async function runCommands(
  cwd: string,
  commands: readonly PinnedCommand[],
  options: { timeoutMs?: number; parentEnv?: NodeJS.ProcessEnv; envAllow?: string[]; signal?: AbortSignal } = {},
): Promise<CommandResult[]> {
  const env = buildEnv(options.parentEnv ?? process.env, undefined, options.envAllow);
  const results: CommandResult[] = [];
  const limitMs = options.timeoutMs ?? DEFAULT_MAX_COMMAND_MS;
  for (const c of commands) {
    options.signal?.throwIfAborted();
    const started = Date.now();
    const r = await runCommand("sh", ["-c", c.command], { cwd, env, timeoutMs: limitMs, signal: options.signal });
    options.signal?.throwIfAborted();
    const output = (r.stdout + (r.stderr ? `\n${r.stderr}` : "")).trim();
    results.push({
      name: c.name, command: c.command, ok: r.code === 0 && !r.timedOut, exitCode: r.code, timedOut: r.timedOut,
      output: output.length > TAIL ? `...${output.slice(-TAIL)}` : output, durationMs: Date.now() - started, limitMs,
    });
  }
  return results;
}
