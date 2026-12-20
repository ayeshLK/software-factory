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

import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ClaudeAdapter } from "../../src/harness/claude.js";
import { CodexAdapter } from "../../src/harness/codex.js";
import { preflight } from "../../src/harness/preflight.js";
import { sessionExists } from "../../src/harness/session.js";
import { parseConfig } from "../../src/config/load.js";

// Manual check of the real adapters (tasks 4.1 and 4.2). Makes real, tiny calls.
const cwd = realpathSync(mkdtempSync(join(tmpdir(), "smoke-")));
const claude = new ClaudeAdapter();
const codex = new CodexAdapter();
const base = { role: "reviewer" as const, prompt: "Reply with exactly PONG.", system: "You are a smoke test.", cwd, privilege: "read-only" as const, timeoutMs: 120_000 };

const c = await claude.run({ ...base, model: process.env.SMOKE_CLAUDE_MODEL ?? "haiku", maxBudgetUsd: 0.25 });
console.log("claude:", { ok: c.ok, output: c.output.trim(), cost: c.costUsd, tokens: c.tokens, version: c.harnessVersion, session: c.sessionRef?.sessionId, logFound: sessionExists(c.sessionRef) });

const x = await codex.run({ ...base, model: process.env.SMOKE_CODEX_MODEL ?? "gpt-6.2-sol" });
console.log("codex:", { ok: x.ok, output: x.output.trim(), cost: x.costUsd, tokens: x.tokens, version: x.harnessVersion, session: x.sessionRef?.sessionId, logFound: sessionExists(x.sessionRef), error: x.error });

const config = parseConfig({
  roles: {
    planner: { harness: "claude", model: "haiku" },
    coder: { harness: "codex", model: process.env.SMOKE_CODEX_MODEL ?? "gpt-6.2-sol" },
    reviewer: { harness: "claude", model: "haiku" },
  },
  policy: { low: "auto", medium: "human", high: "human_plus_reviewer" },
});
console.log("preflight problems:", await preflight(config, { probe: true, cwd }));
process.exitCode = c.ok && x.ok ? 0 : 1;
