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

export interface RedactionOptions {
  /** Extra regular expressions from the configuration. */
  patterns?: readonly string[];
  /** The environment whose secret-looking values are removed. Defaults to the current one. */
  env?: NodeJS.ProcessEnv;
  /** Names of variables whose values are always removed, besides any whose name looks like a secret. */
  envNames?: readonly string[];
}

export const REDACTED = "[REDACTED]";

/** Secrets that have a recognisable shape. Each replaces the whole match. */
const SECRET_SHAPES: Record<string, RegExp> = {
  "private-key": /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  "aws-access-key": /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  "github-token": /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g,
  "api-key": /\bsk-[A-Za-z0-9_-]{20,}/g,
  "slack-token": /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  jwt: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
  "bearer-token": /\b(Bearer\s+)[A-Za-z0-9._~+/=-]{16,}/gi,
};

/** `name = value` where the name suggests a secret. Only the value is removed. */
const ASSIGNMENT = /\b([A-Za-z0-9_.-]*(?:api[_-]?key|secret|token|passw(?:or)?d|credential|private[_-]?key)[A-Za-z0-9_.-]*)(\s*["']?\s*[:=]\s*["']?)([^\s"',;&}]{4,})/gi;

const SECRET_NAME = /(KEY|TOKEN|SECRET|PASSW|CREDENTIAL|PRIVATE)/i;

export interface Redactor {
  redact(text: string): string;
  /** How many replacements were made, by kind, since this redactor was created. */
  counts(): Record<string, number>;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function createRedactor(options: RedactionOptions = {}): Redactor {
  const env = options.env ?? process.env;
  const names = new Set(options.envNames ?? []);
  const envValues = Object.entries(env)
    .filter(([k, v]) => v && v.length >= 8 && (SECRET_NAME.test(k) || names.has(k)))
    .map(([k, v]) => ({ name: k, value: v as string }))
    .sort((a, b) => b.value.length - a.value.length);
  const custom = (options.patterns ?? []).map((p) => new RegExp(p, "g"));
  const counts: Record<string, number> = {};
  const hit = (kind: string) => (counts[kind] = (counts[kind] ?? 0) + 1);

  return {
    redact(text: string): string {
      let out = text;
      for (const { name, value } of envValues) {
        out = out.replace(new RegExp(escape(value), "g"), () => (hit(`env:${name}`), `${REDACTED}`));
      }
      for (const [kind, re] of Object.entries(SECRET_SHAPES)) {
        out = out.replace(re, (m, prefix: unknown) => (hit(kind), typeof prefix === "string" && /^bearer/i.test(prefix) ? `${prefix}${REDACTED}` : REDACTED));
      }
      out = out.replace(ASSIGNMENT, (_m, name: string, sep: string, value: string) => (value === REDACTED ? _m : (hit("assignment"), `${name}${sep}${REDACTED}`)));
      for (const re of custom) out = out.replace(re, () => (hit("configured"), REDACTED));
      return out;
    },
    counts: () => ({ ...counts }),
  };
}
