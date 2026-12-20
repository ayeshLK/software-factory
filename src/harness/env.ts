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

import type { Harness } from "../schemas/config.js";

const ALLOWED = new Set([
  "PATH", "HOME", "USER", "LOGNAME", "SHELL", "LANG", "LANGUAGE", "TERM", "TMPDIR", "TZ", "COLORTERM", "NO_COLOR",
  "SSL_CERT_FILE", "SSL_CERT_DIR", "NODE_EXTRA_CA_CERTS",
  "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "no_proxy",
  "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME", "XDG_STATE_HOME",
]);

const PREFIXES = ["LC_"];

/** Variables that carry a harness's own credentials and settings go to that harness only. */
const HARNESS_PREFIXES: Record<Harness, string[]> = {
  claude: ["ANTHROPIC_", "CLAUDE_", "CLAUDECODE"],
  codex: ["OPENAI_", "CODEX_"],
};

/**
 * Build the environment an agent process receives: an allow-list, never the whole parent environment.
 * `extra` adds exact variable names the user opted in to.
 */
export function buildEnv(parent: NodeJS.ProcessEnv, harness: Harness | undefined, extra: readonly string[] = []): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(parent)) {
    if (v === undefined) continue;
    const ok =
      ALLOWED.has(k) ||
      extra.includes(k) ||
      PREFIXES.some((p) => k.startsWith(p)) ||
      (harness !== undefined && HARNESS_PREFIXES[harness].some((p) => k.startsWith(p)));
    if (ok) out[k] = v;
  }
  return out;
}
