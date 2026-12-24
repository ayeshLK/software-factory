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

import { testerBinding, type Config, type AgentRole } from "../schemas/config.js";
import { readBoundaryGaps } from "./boundary.js";
import { ClaudeAdapter } from "./claude.js";
import { CodexAdapter } from "./codex.js";
import type { HarnessAdapter } from "./types.js";

export interface PreflightProblem {
  role: AgentRole;
  harness: string;
  model: string;
  reason: string;
}

export type AdapterSet = Record<"claude" | "codex", HarnessAdapter>;

export function defaultAdapters(): AdapterSet {
  return { claude: new ClaudeAdapter(), codex: new CodexAdapter() };
}

/**
 * Check, before a run starts, that every bound harness is installed. With `probe`, also make one tiny
 * read-only call per role binding to confirm the model works and the harness is logged in. Codex only
 * reports an unsupported model inside the turn, so the probe is the way to catch it early.
 */
export async function preflight(
  config: Config,
  options: { adapters?: AdapterSet; probe?: boolean; cwd?: string; /** Harnesses to leave out of the check, for a binding the person has not installed yet. */ skipHarnesses?: readonly string[] } = {},
): Promise<PreflightProblem[]> {
  const adapters = options.adapters ?? defaultAdapters();
  const problems: PreflightProblem[] = [];
  const roles = Object.keys(config.roles) as AgentRole[];
  const probed = new Set<string>();
  for (const role of roles) {
    const binding = config.roles[role];
    if (!binding) continue; // an optional role (the publisher) that is not bound uses another role's binding
    const { harness, model } = binding;
    if (options.skipHarnesses?.includes(harness)) continue;
    const adapter = adapters[harness];
    try {
      await adapter.version();
    } catch (e) {
      problems.push({ role, harness, model, reason: `${harness} is not installed or cannot be started: ${(e as Error).message}` });
      continue;
    }
    const key = `${harness}:${model}`;
    if (!options.probe || probed.has(key)) continue;
    probed.add(key);
    const r = await adapter.run({
      role, prompt: "Reply with exactly PONG.", system: "You are a connectivity probe.",
      cwd: options.cwd ?? process.cwd(), model, privilege: "read-only", timeoutMs: 120_000,
    });
    if (!r.ok) problems.push({ role, harness, model, reason: `probe failed: ${r.error ?? "unknown error"}` });
  }
  return problems;
}

/**
 * Whether a task that declares an interface can be built with its tests and code in parallel on this machine: both
 * roles' harnesses must be able to keep a step from reading a directory. A report only: a machine that cannot still
 * runs, building every task in sequence.
 */
export async function parallelBuildReport(config: Config, adapters: AdapterSet): Promise<string> {
  const gaps: string[] = [];
  for (const [role, binding] of [["tester", testerBinding(config.roles)], ["coder", config.roles.coder]] as const) {
    const adapter = adapters[binding.harness];
    if (await adapter.canDenyRead?.()) continue;
    const missing = adapter.canDenyRead ? await readBoundaryGaps(binding.harness) : [`${binding.harness} does not report that it can restrict reads`];
    gaps.push(`the ${role}'s harness ${binding.harness}: ${missing.join(", ") || "it cannot restrict reads"}`);
  }
  return gaps.length === 0
    ? "parallel build: available"
    : `parallel build: not available, so every task is built in sequence (${gaps.join("; ")})`;
}
