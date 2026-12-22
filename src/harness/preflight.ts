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

import type { Config, AgentRole } from "../schemas/config.js";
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
  options: { adapters?: AdapterSet; probe?: boolean; cwd?: string } = {},
): Promise<PreflightProblem[]> {
  const adapters = options.adapters ?? defaultAdapters();
  const problems: PreflightProblem[] = [];
  const roles = Object.keys(config.roles) as AgentRole[];
  const probed = new Set<string>();
  for (const role of roles) {
    const binding = config.roles[role];
    if (!binding) continue; // an optional role (the publisher) that is not bound uses another role's binding
    const { harness, model } = binding;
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
