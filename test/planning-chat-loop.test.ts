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

import { describe, expect, it } from "vitest";
import type { HarnessAdapter, StepRequest, StepResult } from "../src/harness/types.js";
import { runChat, type ChatIO } from "../src/planning/chat.js";

// Contract assumed for src/planning/chat.ts:
//   ChatIO { readLine(): Promise<string | null>  // null = end of input (Ctrl-D); the prompt is the IO's business
//            write(text: string): void           // everything shown to the user
//            interrupt: AbortSignal }            // aborted on Ctrl-C
//   runChat({ adapter, request, io }): Promise<{ ok: boolean; turns: number; error?: string }>
//   The first turn sends request.prompt; later turns send each non-empty line with
//   resumeSessionId taken from the previous turn's sessionRef. "/done" or null ends the loop.

interface Script {
  chunks?: string[];
  tokens?: { input?: number; output?: number };
  costUsd?: number | null;
  ok?: boolean;
  error?: string;
  hang?: boolean;
  beforeFinish?: () => void | Promise<void>;
}

function result(s: Script, req: StepRequest, n: number): StepResult {
  return {
    ok: s.ok ?? true,
    output: (s.chunks ?? []).join(""),
    exitCode: s.ok === false ? 1 : 0,
    timedOut: false,
    error: s.error,
    sessionRef: { harness: "claude", sessionId: "sess-1" },
    costUsd: s.costUsd ?? null,
    tokens: s.tokens,
    durationMs: 5 + n,
    harnessVersion: "stub",
  };
}

function fakeAdapter(scripts: Script[]) {
  const calls: StepRequest[] = [];
  const adapter: HarnessAdapter = {
    name: "claude",
    version: async () => "stub",
    run: async () => {
      throw new Error("run must not be used by the chat");
    },
    runInteractive: async () => {
      throw new Error("the interactive program must never be launched");
    },
    chatTurn: async (req, onText) => {
      const n = calls.length;
      calls.push(req);
      const s = scripts[n] ?? {};
      for (const c of s.chunks ?? []) onText(c);
      if (s.beforeFinish) await s.beforeFinish();
      if (s.hang) {
        await new Promise<void>((resolve) => {
          if (req.signal?.aborted) return resolve();
          req.signal?.addEventListener("abort", () => resolve());
        });
        return { ...result(s, req, n), ok: false, error: "claude aborted" };
      }
      return result(s, req, n);
    },
  };
  return { adapter, calls };
}

function scriptedIO(lines: (string | null)[], signal: AbortSignal = new AbortController().signal) {
  const out: string[] = [];
  let reads = 0;
  const io: ChatIO = {
    readLine: async () => {
      reads++;
      return lines.length ? lines.shift()! : null;
    },
    write: (t: string) => {
      out.push(t);
    },
    interrupt: signal,
  };
  return { io, out, text: () => out.join(""), reads: () => reads };
}

function request(over: Partial<StepRequest> = {}): StepRequest {
  return {
    role: "planner", prompt: "PLANNER PROMPT", system: "sys", cwd: process.cwd(), model: "stub",
    privilege: "plan-write", sessionId: "sess-1", ...over,
  };
}

describe("planning chat loop", () => {
  // scenario: planning-chat-inside-the-factory-cli/first-turn-starts-the-conversation, planning-chat-inside-the-factory-cli/later-turns-resume-the-same-session
  it("starts with the planner prompt and resumes the session for each reply", async () => {
    const { adapter, calls } = fakeAdapter([{ chunks: ["Hello there"] }, { chunks: ["Second reply"] }]);
    const t = scriptedIO(["my answer", "/done"]);
    const r = await runChat({ adapter, request: request(), io: t.io });
    expect(r.ok).toBe(true);
    expect(calls).toHaveLength(2);
    expect(calls[0]!.prompt).toBe("PLANNER PROMPT");
    expect(calls[0]!.resumeSessionId).toBeUndefined();
    expect(calls[1]!.prompt).toBe("my answer");
    expect(calls[1]!.resumeSessionId).toBe("sess-1");
    expect(t.text()).toContain("Hello there");
    expect(t.text()).toContain("Second reply");
  });

  // scenario: planning-chat-inside-the-factory-cli/reply-streamed-as-it-arrives
  it("writes each streamed part before the turn finishes", async () => {
    let seenDuringTurn = "";
    const t = scriptedIO(["/done"]);
    const { adapter } = fakeAdapter([{ chunks: ["part-A ", "part-B"], beforeFinish: () => { seenDuringTurn = t.text(); } }]);
    await runChat({ adapter, request: request(), io: t.io });
    expect(seenDuringTurn).toContain("part-A ");
    expect(seenDuringTurn).toContain("part-B");
  });

  // scenario: planning-chat-inside-the-factory-cli/empty-line-ignored
  it("ignores empty and whitespace-only lines and prompts again", async () => {
    const { adapter, calls } = fakeAdapter([{ chunks: ["hi"] }]);
    const t = scriptedIO(["", "   ", "\t", "/done"]);
    const r = await runChat({ adapter, request: request(), io: t.io });
    expect(r.ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(t.reads()).toBe(4);
  });

  // scenario: planning-chat-shows-messages-and-turn-metadata-only/metadata-line-with-cost
  it("prints one metadata line with input, output and cost", async () => {
    const { adapter } = fakeAdapter([{ chunks: ["reply text"], tokens: { input: 1204, output: 380 }, costUsd: 0.0123 }]);
    const t = scriptedIO(["/done"]);
    await runChat({ adapter, request: request(), io: t.io });
    const lines = t.text().split("\n").filter((l) => l.includes("380"));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/1,?204/);
    expect(lines[0]).toContain("$0.0123");
    expect(lines[0]).not.toContain("reply text");
    expect(t.text().indexOf("reply text")).toBeLessThan(t.text().indexOf("380"));
  });

  // scenario: planning-chat-shows-messages-and-turn-metadata-only/metadata-line-without-cost
  it("leaves cost out of the metadata line when the harness reported none", async () => {
    const { adapter } = fakeAdapter([{ chunks: ["reply text"], tokens: { input: 900, output: 55 }, costUsd: null }]);
    const t = scriptedIO(["/done"]);
    await runChat({ adapter, request: request(), io: t.io });
    const lines = t.text().split("\n").filter((l) => l.includes("55"));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("900");
    expect(lines[0]).not.toContain("$");
    expect(lines[0]!.toLowerCase()).not.toContain("cost");
  });

  // scenario: ending-the-planning-chat/done-with-a-valid-plan
  it("ends on /done without sending it to the planner", async () => {
    const { adapter, calls } = fakeAdapter([{ chunks: ["ok"] }]);
    const t = scriptedIO(["  /done  ", "never read"]);
    const r = await runChat({ adapter, request: request(), io: t.io });
    expect(r.ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(t.reads()).toBe(1);
  });

  // scenario: ending-the-planning-chat/end-of-input-treated-as-done
  it("treats end of input like /done", async () => {
    const { adapter, calls } = fakeAdapter([{ chunks: ["ok"] }, { chunks: ["more"] }]);
    const t = scriptedIO(["one", null]);
    const r = await runChat({ adapter, request: request(), io: t.io });
    expect(r.ok).toBe(true);
    expect(calls).toHaveLength(2);
    expect(r.turns).toBe(2);
  });

  // scenario: planning-chat-failures-and-interruption/harness-turn-fails
  it("shows the error, starts no further turn and fails when a turn fails", async () => {
    const { adapter, calls } = fakeAdapter([{ chunks: ["fine"] }, { ok: false, error: "claude exited with code 3" }, { chunks: ["no"] }]);
    const t = scriptedIO(["go on", "again", "/done"]);
    const r = await runChat({ adapter, request: request(), io: t.io });
    expect(r.ok).toBe(false);
    expect(calls).toHaveLength(2);
    expect(t.text()).toContain("claude exited with code 3");
  });

  // scenario: planning-chat-failures-and-interruption/harness-turn-fails
  it("fails without retrying when the first turn fails", async () => {
    const { adapter, calls } = fakeAdapter([{ ok: false, error: "boom first" }]);
    const t = scriptedIO(["x", "/done"]);
    const r = await runChat({ adapter, request: request(), io: t.io });
    expect(r.ok).toBe(false);
    expect(calls).toHaveLength(1);
    expect(t.text()).toContain("boom first");
  });

  // scenario: planning-chat-failures-and-interruption/interrupt-during-a-turn
  it("aborts the running turn on interrupt and fails", async () => {
    const controller = new AbortController();
    const { adapter, calls } = fakeAdapter([{ chunks: ["start"] }, { hang: true, beforeFinish: () => { setTimeout(() => controller.abort(), 10); } }, { chunks: ["no"] }]);
    const t = scriptedIO(["slow question", "/done"], controller.signal);
    const r = await runChat({ adapter, request: request(), io: t.io });
    expect(r.ok).toBe(false);
    expect(calls).toHaveLength(2);
    expect(calls[1]!.signal?.aborted).toBe(true);
  });
});
