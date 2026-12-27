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
import { realpathSync } from "node:fs";
import { runCommand, runInteractive } from "../platform/index.js";
import type { SessionRef } from "../schemas/events.js";
import { buildEnv } from "./env.js";
import { canDenyRead, claudeDenyReadArgs } from "./boundary.js";
import { claudeLogPath } from "./session.js";
import { STEP_STOP_GRACE_MS, type HarnessAdapter, type Privilege, type StepRequest, type StepResult } from "./types.js";

/** Role privilege expressed as Claude Code's tool allow-list. Anything not listed is denied in -p mode. */
export const CLAUDE_TOOLS: Record<Privilege, string> = {
  "read-only": "Read,Glob,Grep",
  "plan-write": "Read,Glob,Grep,Write,Edit,Skill,Bash(openspec:*)",
  "workspace-write": "Read,Glob,Grep,Write,Edit,Bash,Skill",
};

export interface ClaudeOptions {
  bin?: string;
  parentEnv?: NodeJS.ProcessEnv;
  envAllow?: string[];
  home?: string;
}

interface ClaudeResult {
  result?: string;
  session_id?: string;
  total_cost_usd?: number;
  usage?: { input_tokens?: number; output_tokens?: number };
  is_error?: boolean;
  subtype?: string;
}

interface ClaudeStreamEvent extends ClaudeResult {
  type?: string;
  event?: { type?: string; delta?: { type?: string; text?: string }; content_block?: { type?: string } };
}

export class ClaudeAdapter implements HarnessAdapter {
  readonly name = "claude" as const;
  private cachedVersion?: string;

  constructor(private readonly options: ClaudeOptions = {}) {}

  private get bin(): string {
    return this.options.bin ?? "claude";
  }

  private env(): Record<string, string> {
    return buildEnv(this.options.parentEnv ?? process.env, "claude", this.options.envAllow);
  }

  async version(signal?: AbortSignal): Promise<string> {
    if (!this.cachedVersion) {
      const r = await runCommand(this.bin, ["--version"], { env: this.env(), timeoutMs: 15_000, signal });
      if (r.aborted) return "unknown";
      this.cachedVersion = r.stdout.trim() || "unknown";
    }
    return this.cachedVersion;
  }

  /** Interactive session with the prompt as the opening message. The session id is chosen up front, as in run(). */
  async runInteractive(req: StepRequest): Promise<StepResult> {
    const started = Date.now();
    const harnessVersion = await this.version();
    const cwd = realpathSync(req.cwd);
    const sessionId = req.resumeSessionId ?? req.sessionId ?? randomUUID();
    const ref: SessionRef = { harness: "claude", sessionId, path: claudeLogPath(cwd, sessionId, this.options.home) };
    req.onSession?.(ref);
    const args = [
      "--model", req.model,
      "--allowedTools", CLAUDE_TOOLS[req.privilege],
      "--append-system-prompt", req.system,
      ...(req.resumeSessionId ? ["--resume", req.resumeSessionId] : ["--session-id", sessionId]),
      req.prompt,
    ];
    const r = await runInteractive(this.bin, args, { cwd, env: this.env() });
    const ok = r.code === 0;
    return {
      ok, output: "", exitCode: r.code, timedOut: false,
      error: ok ? undefined : `claude exited ${r.code}${r.signal ? ` (${r.signal})` : ""}`,
      sessionRef: ref, costUsd: null, durationMs: Date.now() - started, harnessVersion,
    };
  }

  canDenyRead(): Promise<boolean> {
    return canDenyRead("claude");
  }

  run(req: StepRequest): Promise<StepResult> {
    return this.print(req);
  }

  chatTurn(req: StepRequest, onText: (text: string) => void, onMessage?: () => void): Promise<StepResult> {
    return this.print(req, onText, onMessage);
  }

  private async print(req: StepRequest, onText?: (text: string) => void, onMessage?: () => void): Promise<StepResult> {
    const started = Date.now();
    const harnessVersion = await this.version(req.signal);
    const cwd = realpathSync(req.cwd);
    const sessionId = req.resumeSessionId ?? req.sessionId ?? randomUUID();
    let ref: SessionRef = { harness: "claude", sessionId, path: claudeLogPath(cwd, sessionId, this.options.home) };
    req.onSession?.(ref); // recorded before the process starts, so a crash or timeout still leaves a pointer
    const updateSession = (id: string | undefined) => {
      if (typeof id !== "string" || !id || id === ref.sessionId) return;
      ref = { harness: "claude", sessionId: id, path: claudeLogPath(cwd, id, this.options.home) };
      req.onSession?.(ref);
    };

    const args = [
      "-p",
      ...(onText ? ["--output-format", "stream-json", "--verbose", "--include-partial-messages"] : ["--output-format", "json"]),
      "--model", req.model,
      "--allowedTools", CLAUDE_TOOLS[req.privilege],
      "--append-system-prompt", req.system,
      ...(req.resumeSessionId ? ["--resume", req.resumeSessionId] : ["--session-id", sessionId]),
      ...(req.maxBudgetUsd ? ["--max-budget-usd", String(req.maxBudgetUsd)] : []),
      ...(req.denyRead?.length ? claudeDenyReadArgs(req.denyRead) : []),
    ];
    let parsed: ClaudeResult | undefined;
    const onStdoutLine = onText && ((line: string) => {
      const e = parseJson<ClaudeStreamEvent>(line);
      if (e?.type === "result") {
        parsed = e;
        updateSession(e.session_id);
      } else if (e?.type === "system" && e.subtype === "init") {
        updateSession(e.session_id);
      } else if (e?.type === "stream_event" && e.event?.type === "content_block_start") {
        if (!req.signal?.aborted && e.event.content_block?.type === "text") onMessage?.();
      } else if (e?.type === "stream_event" && e.event?.type === "content_block_delta") {
        const delta = e.event.delta;
        if (!req.signal?.aborted && delta?.type === "text_delta" && typeof delta.text === "string") {
          onText(delta.text);
        }
      }
    });
    const r = await runCommand(this.bin, args, {
      cwd, env: this.env(), input: req.prompt, timeoutMs: req.timeoutMs ?? 600_000, stopGraceMs: STEP_STOP_GRACE_MS, signal: req.signal, onStdoutLine,
    });
    if (!onText) {
      parsed = parseJson<ClaudeResult>(r.stdout);
      updateSession(parsed?.session_id);
    }
    const ok = r.code === 0 && !r.timedOut && !r.aborted && parsed !== undefined && !parsed.is_error;
    return {
      ok,
      output: parsed?.result ?? "",
      exitCode: r.code,
      timedOut: r.timedOut,
      error: ok ? undefined : r.aborted ? "claude aborted" : describeFailure(r.timedOut, r.code, parsed, r.stderr, onText ? "" : r.stdout),
      sessionRef: ref,
      costUsd: parsed?.total_cost_usd ?? null,
      tokens: parsed?.usage ? { input: parsed.usage.input_tokens, output: parsed.usage.output_tokens } : undefined,
      durationMs: Date.now() - started,
      harnessVersion,
    };
  }
}

function parseJson<T>(text: string): T | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value) ? value as T : undefined;
  } catch {
    return undefined;
  }
}

function describeFailure(timedOut: boolean, code: number | null, parsed: ClaudeResult | undefined, stderr: string, stdout: string): string {
  if (timedOut) return "claude timed out";
  if (!parsed) return `claude exited ${code} with unreadable output: ${(stderr || stdout).slice(0, 300)}`;
  if (parsed.is_error) return `claude reported an error (${parsed.subtype ?? "unknown"}): ${(parsed.result ?? "").slice(0, 300)}`;
  return `claude exited ${code}: ${stderr.slice(0, 300)}`;
}
