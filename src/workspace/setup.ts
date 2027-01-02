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


import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { PinnedCommand, Run, Workspace } from "../schemas/run.js";
import { runCommands, timedOutText } from "../verify/commands.js";
import { discardUncommitted, git } from "./git.js";

/** Whether the run still has to run its approved setup command: it has one, has not run it, and is not in a follow-up round. */
export function needsSetup(run: Pick<Run, "pinnedSetup" | "setupDoneAt" | "followUp">): boolean {
  return Boolean(run.pinnedSetup) && !run.setupDoneAt && !run.followUp?.active;
}

export interface SetupOutcome {
  ok: boolean;
  /** Fixed text, safe for the trace and the run's reason: it never holds the command's output. */
  reason?: string;
  /** Where the output was written, relative to the run's directory, when the setup did not succeed. */
  evidenceRef?: string;
}

/**
 * Run the approved plan's setup command once in the run's worktree. It succeeds only when the command exits cleanly and
 * leaves the worktree exactly as it found it as far as git is concerned: a tracked file it changed or a file it created
 * that git does not ignore would end up in a task's commit. Whatever it left is discarded when it fails that way.
 * The command's output goes to an evidence file; nothing from it is returned.
 */
export async function runSetup(
  ws: Workspace,
  command: PinnedCommand,
  options: { evidenceDir?: string; timeoutMs?: number; signal?: AbortSignal },
): Promise<SetupOutcome> {
  const [result] = await runCommands(ws.path, [command], { timeoutMs: options.timeoutMs, signal: options.signal });
  const dirty = result!.ok ? (await git(ws.path, ["status", "--porcelain"])).trim() !== "" : false;
  if (result!.ok && !dirty) return { ok: true };
  let evidenceRef: string | undefined;
  if (options.evidenceDir) {
    mkdirSync(options.evidenceDir, { recursive: true });
    writeFileSync(join(options.evidenceDir, "setup.txt"), result!.output);
    evidenceRef = "evidence/setup.txt";
  }
  if (dirty) {
    await discardUncommitted(ws);
    return { ok: false, evidenceRef, reason: `the setup command ${command.name} changed tracked files or left files that git does not ignore, which would end up in a commit; make it write only ignored paths` };
  }
  const why = result!.timedOut ? timedOutText(result!) : `${command.name} failed`;
  return { ok: false, evidenceRef, reason: `the setup command ${why}` };
}
