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

import { chmodSync, mkdtempSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface Call {
  args: string[];
  stdin: string;
  env: Record<string, string | undefined>;
  cwd: string;
}

function write(dir: string, name: string, body: string): string {
  const file = join(dir, name);
  writeFileSync(file, `#!${process.execPath}\n${body}`);
  chmodSync(file, 0o755);
  return file;
}

const COMMON = `
const fs = require("fs"), path = require("path");
const args = process.argv.slice(2);
const log = path.join(__dirname, "calls.jsonl");
if (args[0] === "--version") { console.log("stub 1.2.3"); process.exit(0); }
let stdin = ""; try { stdin = fs.readFileSync(0, "utf8"); } catch {}
fs.appendFileSync(log, JSON.stringify({ args, stdin, env: process.env, cwd: process.cwd() }) + "\\n");
const arg = (n) => { const i = args.indexOf(n); return i === -1 ? undefined : args[i + 1]; };
`;

/** A fake `claude` that answers like `claude -p --output-format json`. A prompt containing FAIL makes it report an error. */
export function claudeStub(): { bin: string; calls: () => Call[] } {
  const dir = mkdtempSync(join(tmpdir(), "claude-stub-"));
  const bin = write(dir, "claude", `${COMMON}
const id = arg("--session-id") || arg("--resume");
const fail = stdin.includes("FAIL");
console.log(JSON.stringify({ type: "result", result: fail ? "boom" : "STUB:" + stdin.slice(0, 20), session_id: id,
  total_cost_usd: 0.01, usage: { input_tokens: 5, output_tokens: 2 }, is_error: fail, subtype: fail ? "error" : "success" }));
process.exit(0);
`);
  return { bin, calls: () => readCalls(dir) };
}

/** A fake `codex exec` that prints a warning line, then JSONL events, and writes the -o file. */
export function codexStub(): { bin: string; calls: () => Call[] } {
  const dir = mkdtempSync(join(tmpdir(), "codex-stub-"));
  const bin = write(dir, "codex", `${COMMON}
console.log("WARN codex_mcp_startup: MCP server unavailable");
const threadId = "thread-" + Date.now();
console.log(JSON.stringify({ type: "thread.started", thread_id: threadId }));
const fail = stdin.includes("FAIL");
if (fail) {
  console.log(JSON.stringify({ type: "turn.failed", error: { message: "model not supported" } }));
  process.exit(1);
}
const out = "CODEX-STUB:" + stdin.length;
fs.writeFileSync(arg("-o"), out);
console.log(JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: out } }));
console.log(JSON.stringify({ type: "turn.completed", usage: { input_tokens: 7, output_tokens: 3 } }));
`);
  return { bin, calls: () => readCalls(dir) };
}

function readCalls(dir: string): Call[] {
  const f = join(dir, "calls.jsonl");
  return existsSync(f) ? readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Call) : [];
}
