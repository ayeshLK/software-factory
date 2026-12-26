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

import { chmodSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ClaudeAdapter } from "../src/harness/claude.js";
import { CodexAdapter } from "../src/harness/codex.js";
import type { StepRequest } from "../src/harness/types.js";

/** One entry per callback: the sentinel for `onMessage`, or the text passed to `onText`. */
const MSG = Symbol("message");
type Event = typeof MSG | string;

/** A fake `claude` that streams a text block, a tool call, then a second text block. */
function claudeBoundaryStub(): string {
  const dir = mkdtempSync(join(tmpdir(), "claude-boundary-stub-"));
  const bin = join(dir, "claude");
  writeFileSync(bin, `#!${process.execPath}
const args = process.argv.slice(2);
if (args[0] === "--version") { console.log("stub 1.2.3"); process.exit(0); }
const sid = (() => { const i = args.indexOf("--session-id"); const j = args.indexOf("--resume"); return i >= 0 ? args[i + 1] : j >= 0 ? args[j + 1] : "none"; })();
const out = (o) => console.log(JSON.stringify(o));
const delta = (index, text) => out({ type: "stream_event", event: { type: "content_block_delta", index, delta: { type: "text_delta", text } } });
out({ type: "system", subtype: "init", session_id: sid });
out({ type: "stream_event", event: { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } } });
delta(0, "Hello ");
delta(0, "there, ");
delta(0, "friend.");
out({ type: "stream_event", event: { type: "content_block_stop", index: 0 } });
out({ type: "stream_event", event: { type: "content_block_start", index: 1, content_block: { type: "tool_use", id: "t1", name: "Read", input: {} } } });
out({ type: "stream_event", event: { type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: "{\\"file_path\\":\\"TOOLINPUT-SECRET\\"}" } } });
out({ type: "stream_event", event: { type: "content_block_stop", index: 1 } });
out({ type: "stream_event", event: { type: "content_block_start", index: 2, content_block: { type: "text", text: "" } } });
delta(2, "Second text.");
out({ type: "stream_event", event: { type: "content_block_stop", index: 2 } });
out({ type: "result", subtype: "success", is_error: false, result: "Hello there, friend. Second text.", session_id: sid, total_cost_usd: 0.0123, usage: { input_tokens: 11, output_tokens: 7 } });
`);
  chmodSync(bin, 0o755);
  return bin;
}

/** A fake `codex exec` that completes two agent messages with a command between them. */
function codexBoundaryStub(): string {
  const dir = mkdtempSync(join(tmpdir(), "codex-boundary-stub-"));
  const bin = join(dir, "codex");
  writeFileSync(bin, `#!${process.execPath}
const args = process.argv.slice(2);
if (args[0] === "--version") { console.log("stub 1.2.3"); process.exit(0); }
const out = (o) => console.log(JSON.stringify(o));
const resumed = args.includes("resume");
const threadId = resumed ? args[args.indexOf("resume") + 1] : "thread-abc-123";
console.log("WARN codex_mcp_startup: MCP server unavailable");
out({ type: "thread.started", thread_id: threadId });
out({ type: "turn.started" });
out({ type: "item.completed", item: { id: "i0", type: "agent_message", text: "First part." } });
out({ type: "item.started", item: { id: "i1", type: "command_execution", command: "TOOLCMD-SECRET", status: "in_progress" } });
out({ type: "item.completed", item: { id: "i1", type: "command_execution", command: "TOOLCMD-SECRET", aggregated_output: "TOOLOUTPUT-SECRET", exit_code: 0, status: "completed" } });
out({ type: "item.completed", item: { id: "i2", type: "agent_message", text: "Second part." } });
out({ type: "turn.completed", usage: { input_tokens: 21, output_tokens: 5 } });
`);
  chmodSync(bin, 0o755);
  return bin;
}

const PARENT = { PATH: process.env.PATH, HOME: "/home/x" };
const SID = "22222222-2222-2222-2222-222222222222";
const req = (over: Partial<StepRequest> = {}): StepRequest => ({
  role: "planner", prompt: "plan this", system: "You are the planner.", cwd: realpathSync(mkdtempSync(join(tmpdir(), "ws-"))),
  model: "m1", privilege: "plan-write", ...over,
});

/** The text events between two indexes, joined. */
const textBetween = (events: Event[], from: number, to: number): string =>
  events.slice(from, to).filter((e): e is string => e !== MSG).join("");

/** Records the order of `onMessage` and `onText` calls, so tests can check the sequence. */
function recorder(): { events: Event[]; onText: (t: string) => void; onMessage: () => void } {
  const events: Event[] = [];
  return {
    events,
    onText: (t: string) => { events.push(t); },
    onMessage: () => { events.push(MSG); },
  };
}

describe("Claude chatTurn message boundaries", () => {
  it("scenario: message-boundaries-in-the-planning-chat/claude-code-messages — onMessage is called before each text block, not for the tool call", async () => {
    const adapter = new ClaudeAdapter({ bin: claudeBoundaryStub(), parentEnv: PARENT, home: "/nonexistent" });
    const rec = recorder();
    const r = await adapter.chatTurn!(req({ sessionId: SID }), rec.onText, rec.onMessage);
    expect(r.ok).toBe(true);

    const starts = rec.events.flatMap((e, i) => (e === MSG ? [i] : []));
    expect(starts).toHaveLength(2);
    // Nothing is streamed before the first message starts.
    expect(textBetween(rec.events, 0, starts[0]!)).toBe("");
    // The first block's text comes after its start and before the second block's start.
    expect(textBetween(rec.events, starts[0]! + 1, starts[1]!)).toBe("Hello there, friend.");
    // The second block's text comes after its own start.
    expect(textBetween(rec.events, starts[1]! + 1, rec.events.length)).toBe("Second text.");
    // The tool call's input is never streamed as text.
    expect(rec.events.filter((e) => e !== MSG).join("")).not.toContain("TOOLINPUT-SECRET");
  });
});

describe("Codex chatTurn message boundaries", () => {
  it("scenario: message-boundaries-in-the-planning-chat/codex-messages — onMessage is called before the text of each completed agent message", async () => {
    const adapter = new CodexAdapter({ bin: codexBoundaryStub(), parentEnv: PARENT, home: "/nonexistent" });
    const rec = recorder();
    const r = await adapter.chatTurn!(req(), rec.onText, rec.onMessage);
    expect(r.ok).toBe(true);

    const starts = rec.events.flatMap((e, i) => (e === MSG ? [i] : []));
    expect(starts).toHaveLength(2);
    expect(textBetween(rec.events, 0, starts[0]!)).toBe("");
    const first = textBetween(rec.events, starts[0]! + 1, starts[1]!);
    expect(first).toContain("First part.");
    expect(first).not.toContain("Second part.");
    const second = textBetween(rec.events, starts[1]! + 1, rec.events.length);
    expect(second).toContain("Second part.");
    // Command activity is never streamed as text.
    expect(rec.events.filter((e) => e !== MSG).join("")).not.toContain("TOOLCMD-SECRET");
  });
});

describe("chatTurn without the message callback", () => {
  it("scenario: message-boundaries-in-the-planning-chat/callback-omitted — Claude streams the text and returns the turn result as before", async () => {
    const adapter = new ClaudeAdapter({ bin: claudeBoundaryStub(), parentEnv: PARENT, home: "/nonexistent" });
    const chunks: string[] = [];
    const r = await adapter.chatTurn!(req({ sessionId: SID }), (t) => { chunks.push(t); });
    expect(chunks.join("")).toBe("Hello there, friend.Second text.");
    expect(r).toMatchObject({ ok: true, costUsd: 0.0123, tokens: { input: 11, output: 7 } });
    expect(r.sessionRef?.sessionId).toBe(SID);
  });

  it("scenario: message-boundaries-in-the-planning-chat/callback-omitted — Codex streams the text and returns the turn result as before", async () => {
    const adapter = new CodexAdapter({ bin: codexBoundaryStub(), parentEnv: PARENT, home: "/nonexistent" });
    const chunks: string[] = [];
    const r = await adapter.chatTurn!(req(), (t) => { chunks.push(t); });
    const all = chunks.join("");
    expect(all).toContain("First part.");
    expect(all).toContain("Second part.");
    expect(r).toMatchObject({ ok: true, costUsd: null, tokens: { input: 21, output: 5 } });
    expect(r.sessionRef?.sessionId).toBe("thread-abc-123");
  });
});
