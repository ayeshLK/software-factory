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

import { chmodSync, existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ClaudeAdapter } from "../src/harness/claude.js";
import type { StepRequest } from "../src/harness/types.js";

interface Call { args: string[]; stdin: string }

/** A fake `claude` that emits recorded stream-json lines, with a pause between the text parts. */
function streamStub(opts: { fail?: boolean } = {}): { bin: string; calls: () => Call[] } {
  const dir = mkdtempSync(join(tmpdir(), "claude-chat-stub-"));
  const bin = join(dir, "claude");
  writeFileSync(bin, `#!${process.execPath}
const fs = require("fs"), path = require("path");
const args = process.argv.slice(2);
if (args[0] === "--version") { console.log("stub 1.2.3"); process.exit(0); }
let stdin = ""; try { stdin = fs.readFileSync(0, "utf8"); } catch {}
fs.appendFileSync(path.join(__dirname, "calls.jsonl"), JSON.stringify({ args, stdin }) + "\\n");
const sid = (() => { const i = args.indexOf("--session-id"); const j = args.indexOf("--resume"); return i >= 0 ? args[i + 1] : j >= 0 ? args[j + 1] : "none"; })();
const out = (o) => console.log(JSON.stringify(o));
const delta = (text) => out({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  out({ type: "system", subtype: "init", session_id: sid });
  out({ type: "stream_event", event: { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } } });
  delta("Hello ");
  await sleep(400);
  delta("there, ");
  await sleep(400);
  delta("friend.");
  out({ type: "stream_event", event: { type: "content_block_stop", index: 0 } });
  out({ type: "stream_event", event: { type: "content_block_start", index: 1, content_block: { type: "tool_use", id: "t1", name: "Read", input: {} } } });
  out({ type: "stream_event", event: { type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: "{\\"file_path\\":\\"TOOLINPUT-SECRET\\"}" } } });
  out({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "Hello there, friend." }, { type: "tool_use", id: "t1", name: "Read", input: { file_path: "TOOLINPUT-SECRET" } }] } });
  out({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "TOOLOUTPUT-SECRET" }] } });
  ${opts.fail ? `out({ type: "result", subtype: "error_during_execution", is_error: true, result: "kaput", session_id: sid }); process.exit(1);` : `out({ type: "result", subtype: "success", is_error: false, result: "Hello there, friend.", session_id: sid, total_cost_usd: 0.0123, usage: { input_tokens: 11, output_tokens: 7 } });`}
})();
`);
  chmodSync(bin, 0o755);
  return {
    bin,
    calls: () => {
      const f = join(dir, "calls.jsonl");
      return existsSync(f) ? readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Call) : [];
    },
  };
}

const PARENT = { PATH: process.env.PATH, HOME: "/home/x" };
const SID = "22222222-2222-2222-2222-222222222222";
const req = (over: Partial<StepRequest> = {}): StepRequest => ({
  role: "planner", prompt: "plan this", system: "You are the planner.", cwd: realpathSync(mkdtempSync(join(tmpdir(), "ws-"))),
  model: "m1", privilege: "plan-write", ...over,
});
const adapter = (bin: string) => new ClaudeAdapter({ bin, parentEnv: PARENT, home: "/nonexistent" });
const flag = (a: string[], f: string) => a[a.indexOf(f) + 1];

describe("Claude chatTurn", () => {
  it("scenario: planning-chat-inside-the-factory-cli/first-turn-starts-the-conversation — runs non-interactively with streamed output, a new session id, allow-list and system prompt", async () => {
    const stub = streamStub();
    const chunks: string[] = [];
    const r = await adapter(stub.bin).chatTurn!(req({ sessionId: SID }), (t) => chunks.push(t));
    expect(r.ok).toBe(true);
    const c = stub.calls()[0]!;
    expect(c.args).toContain("-p");
    expect(flag(c.args, "--output-format")).toBe("stream-json");
    expect(c.args).toContain("--include-partial-messages");
    expect(flag(c.args, "--session-id")).toBe(SID);
    expect(c.args).not.toContain("--resume");
    expect(flag(c.args, "--model")).toBe("m1");
    expect(flag(c.args, "--append-system-prompt")).toBe("You are the planner.");
    expect(c.args).toContain("--allowedTools");
    expect(c.stdin === "plan this" || c.args.includes("plan this")).toBe(true);
    expect(chunks.join("")).toBe("Hello there, friend.");
    expect(r.sessionRef?.sessionId).toBe(SID);
  });

  it("scenario: planning-chat-inside-the-factory-cli/later-turns-resume-the-same-session — resumes the session with the reply as prompt", async () => {
    const stub = streamStub();
    const first = await adapter(stub.bin).chatTurn!(req({ sessionId: SID }), () => {});
    expect(first.ok).toBe(true);
    const r = await adapter(stub.bin).chatTurn!(req({ resumeSessionId: SID, prompt: "my reply" }), () => {});
    const [firstCall, c] = [stub.calls()[0]!, stub.calls()[1]!];
    expect(flag(c.args, "--resume")).toBe(SID);
    expect(c.args).not.toContain("--session-id");
    expect(c.args).toContain("-p");
    expect(c.stdin === "my reply" || c.args.includes("my reply")).toBe(true);
    expect(flag(c.args, "--allowedTools")).toBe(flag(firstCall.args, "--allowedTools"));
    expect(r.sessionRef?.sessionId).toBe(SID);
  });

  it("scenario: planning-chat-inside-the-factory-cli/reply-streamed-as-it-arrives — each part is delivered before the turn finishes", async () => {
    const stub = streamStub();
    const times: number[] = [];
    const chunks: string[] = [];
    const r = await adapter(stub.bin).chatTurn!(req({ sessionId: SID }), (t) => { chunks.push(t); times.push(Date.now()); });
    const done = Date.now();
    expect(chunks).toEqual(["Hello ", "there, ", "friend."]);
    expect(done - times[0]!).toBeGreaterThanOrEqual(500);
    expect(r.ok).toBe(true);
  });

  it("scenario: planning-chat-shows-messages-and-turn-metadata-only/tool-activity-hidden — tool calls and results never reach onText", async () => {
    const stub = streamStub();
    const chunks: string[] = [];
    await adapter(stub.bin).chatTurn!(req({ sessionId: SID }), (t) => chunks.push(t));
    const all = chunks.join("");
    expect(all).not.toContain("TOOLINPUT-SECRET");
    expect(all).not.toContain("TOOLOUTPUT-SECRET");
    expect(all).not.toContain("tool_use");
    expect(all).toBe("Hello there, friend.");
  });

  it("scenario: planning-chat-shows-messages-and-turn-metadata-only/metadata-line-with-cost — returns session ref, tokens and cost", async () => {
    const stub = streamStub();
    const r = await adapter(stub.bin).chatTurn!(req({ sessionId: SID }), () => {});
    expect(r).toMatchObject({ ok: true, costUsd: 0.0123, tokens: { input: 11, output: 7 } });
    expect(r.sessionRef?.sessionId).toBe(SID);
    expect(r.durationMs).toBeGreaterThan(0);
  });

  it("scenario: planning-chat-failures-and-interruption/harness-turn-fails — a failing turn reports not ok with an error", async () => {
    const stub = streamStub({ fail: true });
    const r = await adapter(stub.bin).chatTurn!(req({ sessionId: SID }), () => {});
    expect(r.ok).toBe(false);
    expect(r.exitCode).toBe(1);
    expect(r.error).toBeTruthy();
  });
});
