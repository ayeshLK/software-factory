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

import { cpSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { HarnessAdapter, StepRequest, StepResult } from "../src/harness/types.js";
import { BuiltinPlanner } from "../src/planning/builtin.js";
import type { ChatIO } from "../src/planning/chat.js";
import { runPlanning } from "../src/planning/run.js";
import { EventLog } from "../src/trace/log.js";
import { initRepo } from "./support/git.js";

// Assumed contract: runPlanning accepts `ui: "chat" | "native"` and `chatIO: ChatIO` (used when mode is
// "interactive" and ui is "chat"). The chat uses adapter.chatTurn; runInteractive/run are never used.

const BUILTIN = "test/fixtures/plans/builtin-style/add-greeter";

function install(ws: string): void {
  mkdirSync(join(ws, "openspec", "changes"), { recursive: true });
  cpSync(BUILTIN, join(ws, "openspec", "changes", "add-greeter"), { recursive: true });
}

type Turn = (req: StepRequest, n: number) => { text?: string; ok?: boolean; error?: string } | void;

function chatAdapter(turn: Turn) {
  const requests: StepRequest[] = [];
  const adapter: HarnessAdapter = {
    name: "claude",
    version: async () => "stub",
    run: async () => { throw new Error("run must not be used"); },
    runInteractive: async () => { throw new Error("native program must not be launched"); },
    chatTurn: async (req, onText) => {
      requests.push(req);
      const n = requests.length;
      const r = turn(req, n) ?? {};
      if (r.text) onText(r.text);
      const ok = r.ok ?? true;
      return {
        ok, output: r.text ?? "", exitCode: ok ? 0 : 1, timedOut: false, error: r.error,
        sessionRef: { harness: "claude", sessionId: "chat-session" }, costUsd: 0.0173, tokens: { input: 4321, output: 87 },
        durationMs: 9 + n, harnessVersion: "stub",
      } satisfies StepResult;
    },
  };
  return { adapter, requests };
}

function io(lines: (string | null)[], signal: AbortSignal = new AbortController().signal) {
  const out: string[] = [];
  const chat: ChatIO = { readLine: async () => (lines.length ? lines.shift()! : null), write: (t) => { out.push(t); }, interrupt: signal };
  return { chat, text: () => out.join("") };
}

async function base() {
  const ws = await initRepo();
  const dir = mkdtempSync(join(tmpdir(), "pchat-"));
  return { ws, log: new EventLog(join(dir, "events.jsonl"), "r1", { factory: "0.0.0" }) };
}

const run = (ws: string, adapter: HarnessAdapter, chat: ChatIO, log?: EventLog, maxAttempts?: number) =>
  runPlanning({ idea: "a greeter", workspace: ws, planner: new BuiltinPlanner(), adapter, model: "m", mode: "interactive", ui: "chat", chatIO: chat, log, maxAttempts } as never);

describe("planning chat in runPlanning", () => {
  // scenario: ending-the-planning-chat/done-with-a-valid-plan, planning-chat-inside-the-factory-cli/first-turn-starts-the-conversation
  it("runs the gates after /done and succeeds with a valid plan", async () => {
    const { ws, log } = await base();
    const { adapter, requests } = chatAdapter((_r, n) => { if (n === 1) install(ws); return { text: "Plan written." }; });
    const t = io(["/done"]);
    const r = await run(ws, adapter, t.chat, log);
    expect(r).toMatchObject({ ok: true, change: "add-greeter", attempts: 1 });
    expect(requests).toHaveLength(1);
    expect(requests[0]!.system).toContain("/done");
    expect(t.text()).toContain("Plan written.");
    expect(log.read().filter((e) => e.type === "gate").map((e) => e.ok)).not.toContain(false);
  });

  // scenario: ending-the-planning-chat/end-of-input-treated-as-done
  it("treats end of input as /done", async () => {
    const { ws } = await base();
    const { adapter } = chatAdapter((_r, n) => { if (n === 1) install(ws); });
    const r = await run(ws, adapter, io([null]).chat);
    expect(r.ok).toBe(true);
  });

  // scenario: ending-the-planning-chat/gate-failure-continues-the-conversation
  it("sends gate problems as the next turn of the same session and continues the chat", async () => {
    const { ws, log } = await base();
    const { adapter, requests } = chatAdapter((_r, n) => {
      if (n === 1) {
        install(ws);
        rmSync(join(ws, "openspec/changes/add-greeter/tasks.md"));
        return { text: "first draft" };
      }
      if (n === 2) { rmSync(join(ws, "openspec/changes/add-greeter"), { recursive: true }); install(ws); return { text: "fixed it" }; }
      return { text: "ok" };
    });
    const t = io(["/done", "/done"]);
    const r = await run(ws, adapter, t.chat, log, 3);
    expect(r).toMatchObject({ ok: true, attempts: 2 });
    expect(requests[1]!.prompt).toContain("The plan checks failed");
    expect(requests[1]!.prompt).toContain("tasks.md");
    expect(requests[1]!.resumeSessionId).toBe("chat-session");
    expect(t.text()).toContain("fixed it");
    expect(log.read().filter((e) => e.gate === "plan-valid").map((e) => e.ok)).toEqual([false, true]);
  });

  // scenario: ending-the-planning-chat/retries-exhausted
  it("fails as invalid with the problems once retries are exhausted", async () => {
    const { ws } = await base();
    const { adapter } = chatAdapter((_r, n) => { if (n === 1) install(ws); rmSync(join(ws, "openspec/changes/add-greeter/tasks.md"), { force: true }); });
    const r = await run(ws, adapter, io(["/done", "/done", "/done"]).chat, undefined, 2);
    expect(r.ok).toBe(false);
    if (!r.ok) { expect(r.reason).toBe("invalid"); expect(r.attempts).toBe(2); expect(r.problems.join()).toContain("tasks.md"); }
  });

  // scenario: planning-chat-failures-and-interruption/harness-turn-fails
  it("fails the planning step without retrying a failed turn", async () => {
    const { ws } = await base();
    const { adapter, requests } = chatAdapter(() => ({ ok: false, error: "claude exited with code 3" }));
    const t = io(["hello", "/done"]);
    const r = await run(ws, adapter, t.chat);
    expect(r).toMatchObject({ ok: false, reason: "step-failed" });
    expect(requests).toHaveLength(1);
    expect(t.text()).toContain("claude exited with code 3");
  });

  // scenario: planning-chat-failures-and-interruption/interrupt-during-a-turn
  it("fails the planning step when interrupted during a turn", async () => {
    const { ws } = await base();
    const controller = new AbortController();
    const requests: StepRequest[] = [];
    const adapter: HarnessAdapter = {
      name: "claude", version: async () => "stub",
      run: async () => { throw new Error("no"); },
      chatTurn: async (req) => {
        requests.push(req);
        setTimeout(() => controller.abort(), 10);
        await new Promise<void>((res) => req.signal?.addEventListener("abort", () => res()));
        return { ok: false, output: "", exitCode: 1, timedOut: false, error: "claude aborted", durationMs: 1, harnessVersion: "stub" } as StepResult;
      },
    };
    const r = await run(ws, adapter, io(["/done"], controller.signal).chat);
    expect(r).toMatchObject({ ok: false, reason: "step-failed" });
    expect(requests[0]!.signal?.aborted).toBe(true);
  });

  // scenario: planning-chat-metadata/chat-recorded-as-metadata
  it("records the UI, turn count, session and per-turn figures", async () => {
    const { ws, log } = await base();
    const { adapter } = chatAdapter((_r, n) => { if (n === 1) install(ws); return { text: `reply ${n}` }; });
    await run(ws, adapter, io(["one", "two", "/done"]).chat, log);
    const events = log.read();
    const step = events.find((e) => e.type === "plan.step");
    expect(step?.data).toMatchObject({ ui: "chat", turns: 3 });
    expect(step?.sessionRef?.sessionId).toBe("chat-session");
    const turns = events.filter((e) => e.type === "plan.turn");
    expect(turns).toHaveLength(3);
    for (const e of turns) {
      const s = JSON.stringify(e);
      expect(s).toContain("4321");
      expect(s).toContain("87");
      expect(s).toContain("0.0173");
    }
  });

  // scenario: planning-chat-metadata/no-message-content-in-the-trace
  it("never writes user messages, replies or gate feedback into the trace", async () => {
    const { ws, log } = await base();
    const MARK = "ZXQ_MARKER_7781";
    const { adapter } = chatAdapter((_r, n) => {
      if (n === 1) { install(ws); rmSync(join(ws, "openspec/changes/add-greeter/tasks.md")); }
      if (n === 2) { rmSync(join(ws, "openspec/changes/add-greeter"), { recursive: true }); install(ws); }
      return { text: `REPLY_MARK_5521 ${n}` };
    });
    await run(ws, adapter, io([`please add ${MARK}`, "/done", "/done"]).chat, log, 3);
    const all = JSON.stringify(log.read());
    expect(all).not.toContain(MARK);
    expect(all).not.toContain("REPLY_MARK_5521");
    expect(all).not.toContain("The plan checks failed");
    expect(log.read().some((e) => e.type === "plan.turn")).toBe(true);
  });
});
