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


import type { RoleBinding } from "../schemas/config.js";

/** Which provider the starter's roles use: `both` spreads them over the two harnesses. */
export type HarnessChoice = "claude" | "codex" | "both";
export const HARNESS_CHOICES: readonly HarnessChoice[] = ["claude", "codex", "both"];

export interface StarterRoles {
  planner: RoleBinding;
  coder: RoleBinding;
  tester: RoleBinding;
  reviewer: RoleBinding;
}

const claude = (model: string): RoleBinding => ({ harness: "claude", model });
const codex = (model: string): RoleBinding => ({ harness: "codex", model });

/**
 * The starter bindings. Each model ID was checked with one small call against its CLI. In every starter the reviewer
 * is a different model from the coder, and with both CLIs a different provider. Model IDs come from the harnesses'
 * own documentation, never from memory, and `init` checks them again against the account before it writes them.
 */
export const STARTERS: Record<HarnessChoice, StarterRoles> = {
  both: { planner: claude("claude-opus-5-6"), coder: claude("claude-sonnet-5-6"), tester: claude("claude-haiku-5-5"), reviewer: codex("gpt-6.3-astra") },
  claude: { planner: claude("claude-opus-5-6"), coder: claude("claude-sonnet-5-6"), tester: claude("claude-haiku-5-5"), reviewer: claude("claude-opus-5-6") },
  codex: { planner: codex("gpt-6.3-astra"), coder: codex("gpt-6.2-sol"), tester: codex("gpt-6.1-terra"), reviewer: codex("gpt-6.3-astra") },
};

export const STARTER_BUDGETS = { maxCalls: 60, maxRetriesPerTask: 3 };

export const REQUIRED_ROLES = ["planner", "coder", "reviewer"] as const;
export const STARTER_ROLES = ["planner", "coder", "tester", "reviewer"] as const;

export const describeChoice = (choice: HarnessChoice): string =>
  choice === "both" ? "Claude Code and Codex" : choice === "claude" ? "Claude Code only" : "Codex only";
