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

import type { AgentRole, Harness } from "../schemas/config.js";
import type { SessionRef } from "../schemas/events.js";

/**
 * What an agent step may do. Mapped to each harness's own restriction mechanism
 * (a tool allow-list for Claude Code, a sandbox mode for Codex).
 */
export type Privilege = "read-only" | "plan-write" | "workspace-write";

export interface StepRequest {
  role: AgentRole;
  prompt: string;
  /** Role instructions. Claude Code appends them to its system prompt; Codex has no flag, so they are prepended. */
  system: string;
  cwd: string;
  model: string;
  privilege: Privilege;
  /** Session id to use for a new session (honored by Claude Code only). */
  sessionId?: string;
  /** Continue this session instead of starting a new one. Keep the same role and privilege. */
  resumeSessionId?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  maxBudgetUsd?: number;
  /** Absolute directories this step must not be able to read, through its tools or the commands it starts. */
  denyRead?: string[];
  /** Called as soon as the session id is known, before the step finishes, so a crash still leaves a reference. */
  onSession?: (ref: SessionRef) => void;
}

export interface StepResult {
  ok: boolean;
  /** The agent's final message. */
  output: string;
  exitCode: number | null;
  timedOut: boolean;
  /** Why the step failed, when it did. */
  error?: string;
  /** null when the harness kept no session. */
  sessionRef: SessionRef | null;
  costUsd: number | null;
  tokens?: { input?: number; output?: number };
  durationMs: number;
  harnessVersion: string;
}

export interface HarnessAdapter {
  readonly name: Harness;
  /** The CLI's version string. Rejects if the CLI is not installed. */
  version(): Promise<string>;
  run(request: StepRequest): Promise<StepResult>;
  /** Whether a step can be given `denyRead` and have it enforced. Without this, the harness is taken not to. */
  canDenyRead?(): Promise<boolean>;
  /**
   * Run one non-interactive conversation turn, streaming only assistant message text.
   * `onMessage` is called when an assistant text message starts, before that message's text.
   */
  chatTurn?(request: StepRequest, onText: (text: string) => void, onMessage?: () => void): Promise<StepResult>;
  /**
   * Run the harness's interactive session attached to the user's terminal, seeded with the request's prompt.
   * Used where a human converses with the agent, such as clarifying questions during planning.
   */
  runInteractive?(request: StepRequest): Promise<StepResult>;
}

/** How long an agent step that reached its time limit has to stop after SIGTERM, before SIGKILL. */
export const STEP_STOP_GRACE_MS = 5_000;
