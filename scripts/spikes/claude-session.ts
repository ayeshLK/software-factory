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
import { existsSync, mkdtempSync, readdirSync, realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { runCommand } from "../../src/platform/index.js";

// Spike 2.1: pre-assigned session id, non-interactive run, tool allow-list, system prompt, session log location.
const cwd = realpathSync(mkdtempSync(join(tmpdir(), "spike-claude-")));
const sessionId = randomUUID();
const model = process.env.SPIKE_MODEL ?? "haiku";

const r = await runCommand(
  "claude",
  [
    "-p", "Reply with exactly the word PONG and nothing else.",
    "--session-id", sessionId,
    "--output-format", "json",
    "--model", model,
    "--allowedTools", "Read",
    "--append-system-prompt", "You are a spike test agent. Obey the user literally.",
    "--max-budget-usd", "0.25",
  ],
  { cwd, timeoutMs: 120_000 },
);

console.log("exit:", r.code);
let parsed: Record<string, unknown> = {};
try { parsed = JSON.parse(r.stdout); } catch { console.log("stdout was not JSON:", r.stdout.slice(0, 300), r.stderr.slice(0, 300)); }
console.log("json keys:", Object.keys(parsed).join(", "));
console.log("session_id in output matches chosen id:", parsed.session_id === sessionId);
console.log("result:", String(parsed.result ?? "").slice(0, 80));

// Session logs live under ~/.claude/projects/<cwd with non-alphanumerics replaced by '-'>/<session-id>.jsonl
const projects = join(homedir(), ".claude", "projects");
const encoded = cwd.replace(/[^a-zA-Z0-9]/g, "-");
const log = join(projects, encoded, `${sessionId}.jsonl`);
console.log("expected log:", log, existsSync(log) ? "FOUND" : "NOT FOUND");
if (!existsSync(log)) {
  const hit = readdirSync(projects).filter((d) => existsSync(join(projects, d, `${sessionId}.jsonl`)));
  console.log("found by scanning projects dir instead:", hit);
}
process.exitCode = existsSync(log) && parsed.session_id === sessionId ? 0 : 1;
