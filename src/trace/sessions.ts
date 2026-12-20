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

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { findCodexRollout } from "../harness/session.js";
import type { SessionRef } from "../schemas/events.js";

export interface SessionSummary {
  /** Lines that were valid JSON. */
  records: number;
  /** Lines that were not. */
  skippedLines: number;
  userMessages: number;
  assistantMessages: number;
  toolCalls: Record<string, number>;
}

export type SessionReading =
  | { status: "ok"; path: string; summary: SessionSummary }
  /** The file is there and is JSON lines, but nothing in it is a shape this reader knows. */
  | { status: "unrecognized"; path: string; summary: SessionSummary }
  | { status: "unreadable"; path: string; reason: string }
  | { status: "missing"; reason: string };

interface Counters {
  user: number;
  assistant: number;
  tools: Record<string, number>;
}

const bump = (tools: Record<string, number>, name: unknown) => {
  const n = typeof name === "string" && name ? name : "unknown";
  tools[n] = (tools[n] ?? 0) + 1;
};

const obj = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);

/** Claude Code: `user` and `assistant` records whose message content may hold `tool_use` blocks. Other record types are ignored. */
function readClaude(rec: Record<string, unknown>, c: Counters): boolean {
  if (rec.type !== "user" && rec.type !== "assistant") return false;
  if (rec.type === "user") c.user++;
  else c.assistant++;
  const content = obj(rec.message)?.content;
  if (Array.isArray(content)) for (const b of content) if (obj(b)?.type === "tool_use") bump(c.tools, obj(b)?.name);
  return true;
}

/** Codex: `response_item` records with a message or a function/tool call payload. */
function readCodex(rec: Record<string, unknown>, c: Counters): boolean {
  if (rec.type !== "response_item") return false;
  const payload = obj(rec.payload);
  const t = payload?.type;
  if (t === "message") {
    if (payload?.role === "assistant") c.assistant++;
    else if (payload?.role === "user") c.user++;
    return true;
  }
  if (typeof t === "string" && /call$/.test(t) && !/output$/.test(t)) {
    bump(c.tools, payload?.name ?? payload?.type);
    return true;
  }
  return false;
}

/**
 * Read a harness session log for analysis. Tolerant by design: it never throws, skips lines it cannot parse, and
 * reports what it could not understand. Nothing here is used to decide a run's state or a gate.
 */
export function readSession(ref: SessionRef, home: string = homedir()): SessionReading {
  const path = ref.path ?? (ref.harness === "codex" ? findCodexRollout(ref.sessionId, home) : undefined);
  if (!path) return { status: "missing", reason: "no path is known for this session" };
  if (!existsSync(path)) return { status: "missing", reason: `${path} does not exist` };
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (e) {
    return { status: "unreadable", path, reason: (e as Error).message };
  }
  const counters: Counters = { user: 0, assistant: 0, tools: {} };
  let records = 0;
  let skipped = 0;
  let recognized = 0;
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let rec: unknown;
    try {
      rec = JSON.parse(line);
    } catch {
      skipped++;
      continue;
    }
    const r = obj(rec);
    if (!r) {
      skipped++;
      continue;
    }
    records++;
    try {
      if ((ref.harness === "claude" ? readClaude : readCodex)(r, counters)) recognized++;
    } catch {
      skipped++; // a shape that surprised the reader is reported, never raised
    }
  }
  if (records === 0) return { status: "unreadable", path, reason: "no line is JSON" };
  const summary: SessionSummary = { records, skippedLines: skipped, userMessages: counters.user, assistantMessages: counters.assistant, toolCalls: counters.tools };
  return { status: recognized > 0 ? "ok" : "unrecognized", path, summary };
}
