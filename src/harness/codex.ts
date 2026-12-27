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

import { mkdtempSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCommand, runInteractive } from "../platform/index.js";
import type { SessionRef } from "../schemas/events.js";
import { canDenyRead, codexHome, writeCodexProfile } from "./boundary.js";
import { buildEnv } from "./env.js";
import { findCodexRollout, findNewestCodexRollout } from "./session.js";
import { STEP_STOP_GRACE_MS, type HarnessAdapter, type Privilege, type StepRequest, type StepResult } from "./types.js";

/** Role privilege expressed as a Codex sandbox mode. Path-level limits are enforced after the step by the factory. */
export const CODEX_SANDBOX: Record<Privilege, "read-only" | "workspace-write"> = {
  "read-only": "read-only",
  "plan-write": "workspace-write",
  "workspace-write": "workspace-write",
};

export interface CodexOptions {
  bin?: string;
  parentEnv?: NodeJS.ProcessEnv;
  envAllow?: string[];
  home?: string;
}

interface CodexEvent {
  type?: string;
  thread_id?: string;
  message?: string;
  error?: { message?: string };
  item?: { type?: string; text?: string; phase?: string };
  usage?: { input_tokens?: number; output_tokens?: number };
}

export class CodexAdapter implements HarnessAdapter {
  readonly name = "codex" as const;
  private cachedVersion?: string;

  constructor(private readonly options: CodexOptions = {}) {}

  private get bin(): string {
    return this.options.bin ?? "codex";
  }

  private env(): Record<string, string> {
    return buildEnv(this.options.parentEnv ?? process.env, "codex", this.options.envAllow);
  }

  async version(signal?: AbortSignal): Promise<string> {
    if (!this.cachedVersion) {
      const r = await runCommand(this.bin, ["--version"], { env: this.env(), timeoutMs: 15_000, signal });
      if (r.aborted) return "unknown";
      this.cachedVersion = r.stdout.trim() || "unknown";
    }
    return this.cachedVersion;
  }

  /**
   * Interactive session seeded with the prompt. Codex prints no event stream here, so the session reference is
   * the newest rollout written during the session (recorded after it ends).
   */
  async runInteractive(req: StepRequest): Promise<StepResult> {
    const startedAt = Date.now();
    const harnessVersion = await this.version();
    const args = ["--sandbox", CODEX_SANDBOX[req.privilege], "-m", req.model, `${req.system}\n\n---\n\n${req.prompt}`];
    const r = await runInteractive(this.bin, args, { cwd: req.cwd, env: this.env() });
    const path = findNewestCodexRollout(startedAt, this.options.home);
    const id = path?.match(/-([0-9a-f]{8}-[0-9a-f-]{27})\.jsonl$/)?.[1];
    const ref: SessionRef | null = path && id ? { harness: "codex", sessionId: id, path } : null;
    if (ref) req.onSession?.(ref);
    const ok = r.code === 0;
    return {
      ok, output: "", exitCode: r.code, timedOut: false,
      error: ok ? undefined : `codex exited ${r.code}${r.signal ? ` (${r.signal})` : ""}`,
      sessionRef: ref, costUsd: null, durationMs: Date.now() - startedAt, harnessVersion,
    };
  }

  canDenyRead(): Promise<boolean> {
    return canDenyRead("codex");
  }

  run(req: StepRequest): Promise<StepResult> {
    return this.exec(req);
  }

  chatTurn(req: StepRequest, onText: (text: string) => void, onMessage?: () => void): Promise<StepResult> {
    return this.exec(req, onText, onMessage);
  }

  private async exec(req: StepRequest, onText?: (text: string) => void, onMessage?: () => void): Promise<StepResult> {
    const started = Date.now();
    const harnessVersion = await this.version(req.signal);
    const scratch = mkdtempSync(join(tmpdir(), "factory-codex-")); // outside the workspace, so it is never shipped
    const lastFile = join(scratch, "last.txt");

    let ref: SessionRef | null = null;
    let usage: CodexEvent["usage"];
    let failure: string | undefined;
    let lastMessage = "";

    const onLine = (line: string) => {
      if (!line.startsWith("{")) return; // MCP and config warnings are not events
      let e: CodexEvent;
      try {
        e = JSON.parse(line) as CodexEvent;
      } catch {
        return;
      }
      if (e.type === "thread.started" && e.thread_id) {
        ref = { harness: "codex", sessionId: e.thread_id };
        req.onSession?.(ref); // as soon as it appears; Codex cannot be given an id up front
      } else if (e.type === "turn.completed") usage = e.usage;
      else if (e.type === "turn.failed") failure = e.error?.message ?? "turn failed";
      else if (e.type === "item.completed" && e.item?.type === "agent_message" && typeof e.item.text === "string" && e.item.text) {
        lastMessage = e.item.text;
        if (!req.signal?.aborted) {
          onMessage?.();
          onText?.(lastMessage);
        }
      }
    };

    const common = ["--skip-git-repo-check", "--json", "-o", lastFile, "-m", req.model];
    // A read boundary replaces the sandbox mode with a permission profile, which a resumed thread would not keep.
    const profile = req.denyRead?.length && !req.resumeSessionId
      ? writeCodexProfile(codexHome(this.env(), this.options.home), req.denyRead, req.privilege !== "read-only")
      : undefined;
    const args = req.resumeSessionId
      ? ["exec", "resume", req.resumeSessionId, ...common, "-"] // a resumed thread keeps its original sandbox
      : profile
        ? ["exec", "--profile", profile.name, ...common, "-"]
        : ["exec", "--sandbox", CODEX_SANDBOX[req.privilege], ...common, "-"];
    const input = onText && req.resumeSessionId ? req.prompt : `${req.system}\n\n---\n\n${req.prompt}`;

    try {
      const r = await runCommand(this.bin, args, {
        cwd: req.cwd, env: this.env(), input, timeoutMs: req.timeoutMs ?? 600_000, stopGraceMs: STEP_STOP_GRACE_MS, signal: req.signal, onStdoutLine: onLine,
      });
      const output = existsSync(lastFile) ? readFileSync(lastFile, "utf8") : lastMessage;
      const ok = r.code === 0 && !r.timedOut && !r.aborted && !failure;
      const finalRef = ref as SessionRef | null;
      const path = finalRef ? findCodexRollout(finalRef.sessionId, this.options.home) : undefined;
      return {
        ok,
        output,
        exitCode: r.code,
        timedOut: r.timedOut,
        error: ok ? undefined : r.aborted ? "codex aborted" : r.timedOut ? "codex timed out" : failure ?? `codex exited ${r.code}: ${r.stderr.slice(-300)}`,
        sessionRef: finalRef ? { ...finalRef, ...(path ? { path } : {}) } : null,
        costUsd: null, // Codex reports tokens, not cost
        tokens: usage ? { input: usage.input_tokens, output: usage.output_tokens } : undefined,
        durationMs: Date.now() - started,
        harnessVersion,
      };
    } finally {
      rmSync(scratch, { recursive: true, force: true });
      profile?.remove();
    }
  }
}
