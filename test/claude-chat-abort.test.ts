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

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { ClaudeAdapter } from "../src/harness/claude.js";

// scenario: planning-chat-failures-and-interruption/interrupt-during-a-turn, planning-chat-inside-the-factory-cli/reply-streamed-as-it-arrives
it("preserves a split UTF-8 text delta and aborts the running Claude turn", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "claude-chat-abort-"));
  try {
    const bin = join(cwd, "claude");
    writeFileSync(bin, `#!${process.execPath}
const { writeSync } = require("node:fs");
if (process.argv[2] === "--version") {
  writeSync(1, "stub\\n");
} else {
  const line = Buffer.from(JSON.stringify({
    type: "stream_event",
    event: { type: "content_block_delta", delta: { type: "text_delta", text: "café" } }
  }) + "\\n");
  const split = line.indexOf(0xc3) + 1;
  writeSync(1, line.subarray(0, split));
  setTimeout(() => writeSync(1, line.subarray(split)), 50);
  setTimeout(() => {}, 30_000);
}
`, { mode: 0o755 });
    const adapter = new ClaudeAdapter({ bin, parentEnv: { HOME: cwd }, home: cwd });
    const controller = new AbortController();
    const chunks: string[] = [];
    const result = await adapter.chatTurn({
      role: "planner", prompt: "Plan", system: "Planner", cwd, model: "stub",
      privilege: "plan-write", signal: controller.signal, timeoutMs: 3_000,
    }, (chunk) => {
      chunks.push(chunk);
      controller.abort();
    });
    expect(chunks).toEqual(["café"]);
    expect(result).toMatchObject({ ok: false, timedOut: false, error: "claude aborted" });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
