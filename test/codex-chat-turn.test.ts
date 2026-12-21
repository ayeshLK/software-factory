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
import { CodexAdapter } from "../src/harness/codex.js";
import type { StepRequest } from "../src/harness/types.js";

interface Call { args: string[]; stdin: string }

/** A fake `codex` that emits JSONL events: two agent messages with a pause between, plus tool activity. */
function codexChatStub(opts: { fail?: boolean } = {}): { bin: string; calls: () => Call[] } {
  const dir = mkdtempSync(join(tmpdir(), "codex-chat-stub-"));
  const bin = join(dir, "codex");
  writeFileSync(bin, `#!${process.execPath}
const fs = require("fs"), path = require("path");
const args = process.argv.slice(2);
if (args[0] === "--version") { console.log("stub 1.2.3"); process.exit(0); }
let stdin = ""; try { stdin = fs.readFileSync(0, "utf8"); } catch {}
fs.appendFileSync(path.join(__dirname, "calls.jsonl"), JSON.stringify({ args, stdin }) + "\\n");
const out = (o) => console.log(JSON.stringify(o));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const resumed = args.includes("resume");
const threadId = resumed ? args[args.indexOf("resume") + 1] : "thread-abc-123";
(async () => {
  console.log("WARN codex_mcp_startup: MCP server unavailable");
  out({ type: "thread.started", thread_id: threadId });
  out({ type: "turn.started" });
  out({ type: "item.completed", item: { id: "i0", type: "agent_message", text: "First part." } });
  await sleep(400);
  out({ type: "item.started", item: { id: "i1", type: "command_execution", command: "TOOLCMD-SECRET", status: "in_progress" } });
  out({ type: "item.completed", item: { id: "i1", type: "command_execution", command: "TOOLCMD-SECRET", aggregated_output: "TOOLOUTPUT-SECRET", exit_code: 0, status: "completed" } });
  await sleep(400);
  out({ type: "item.completed", item: { id: "i2", type: "agent_message", text: "Second part." } });
  ${opts.fail ? `out({ type: "turn.failed", error: { message: "kaput" } }); process.exit(1);` : `out({ type: "turn.completed", usage: { input_tokens: 21, output_tokens: 5 } });`}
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
const req = (over: Partial<StepRequest> = {}): StepRequest => ({
  role: "planner", prompt: "plan this", system: "You are the planner.", cwd: realpathSync(mkdtempSync(join(tmpdir(), "ws-"))),
  model: "gpt-x", privilege: "plan-write", ...over,
});
const adapter = (bin: string) => new CodexAdapter({ bin, parentEnv: PARENT, home: "/nonexistent" });
const sent = (c: Call, text: string) => c.stdin.includes(text) || c.args.includes(text);

describe("Codex chatTurn", () => {
  it("scenario: planning-chat-inside-the-factory-cli/first-turn-starts-the-conversation, planning-chat-inside-the-factory-cli/codex-conversation — first turn is a non-interactive exec with JSON output", async () => {
    const stub = codexChatStub();
    const chunks: string[] = [];
    const r = await adapter(stub.bin).chatTurn!(req(), (t) => chunks.push(t));
    expect(r.ok).toBe(true);
    const c = stub.calls()[0]!;
    expect(c.args[0]).toBe("exec");
    expect(c.args).not.toContain("resume");
    expect(c.args).toContain("--json");
    expect(c.args).toContain("--sandbox");
    expect(c.args[c.args.indexOf("-m") + 1]).toBe("gpt-x");
    expect(sent(c, "plan this")).toBe(true);
    expect(sent(c, "You are the planner.")).toBe(true);
    expect(r.sessionRef?.sessionId).toBe("thread-abc-123");
  });

  it("scenario: planning-chat-inside-the-factory-cli/codex-conversation — a reply resumes the thread id the first turn reported", async () => {
    const stub = codexChatStub();
    const first = await adapter(stub.bin).chatTurn!(req(), () => {});
    const thread = first.sessionRef!.sessionId;
    const r = await adapter(stub.bin).chatTurn!(req({ resumeSessionId: thread, prompt: "my reply" }), () => {});
    const c = stub.calls()[1]!;
    expect(c.args.slice(0, 2)).toEqual(["exec", "resume"]);
    expect(c.args[c.args.indexOf("resume") + 1]).toBe(thread);
    expect(c.args).toContain("--json");
    expect(sent(c, "my reply")).toBe(true);
    expect(r.ok).toBe(true);
    expect(r.sessionRef?.sessionId).toBe(thread);
  });

  it("scenario: planning-chat-inside-the-factory-cli/reply-streamed-as-it-arrives — each completed agent message is emitted before the turn finishes", async () => {
    const stub = codexChatStub();
    const times: number[] = [];
    const chunks: string[] = [];
    await adapter(stub.bin).chatTurn!(req(), (t) => { chunks.push(t); times.push(Date.now()); });
    const done = Date.now();
    expect(chunks).toHaveLength(2);
    expect(chunks[0]).toContain("First part.");
    expect(chunks[1]).toContain("Second part.");
    expect(done - times[0]!).toBeGreaterThanOrEqual(500);
  });

  it("scenario: planning-chat-shows-messages-and-turn-metadata-only/tool-activity-hidden — command items never reach onText", async () => {
    const stub = codexChatStub();
    const chunks: string[] = [];
    await adapter(stub.bin).chatTurn!(req(), (t) => chunks.push(t));
    const all = chunks.join("");
    expect(all).not.toContain("TOOLCMD-SECRET");
    expect(all).not.toContain("TOOLOUTPUT-SECRET");
    expect(all).toContain("First part.");
    expect(all).toContain("Second part.");
  });

  it("scenario: planning-chat-shows-messages-and-turn-metadata-only/metadata-line-without-cost — tokens are returned and cost is null", async () => {
    const stub = codexChatStub();
    const r = await adapter(stub.bin).chatTurn!(req(), () => {});
    expect(r.costUsd).toBeNull();
    expect(r.tokens).toEqual({ input: 21, output: 5 });
    expect(r.durationMs).toBeGreaterThan(0);
  });

  it("scenario: planning-chat-failures-and-interruption/harness-turn-fails — a failing turn reports not ok with an error", async () => {
    const stub = codexChatStub({ fail: true });
    const r = await adapter(stub.bin).chatTurn!(req(), () => {});
    expect(r.ok).toBe(false);
    expect(r.exitCode).toBe(1);
    expect(r.error).toBeTruthy();
  });
});
