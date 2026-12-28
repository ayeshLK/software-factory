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

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { EventSchema, type FactoryEvent, type SessionRef } from "../schemas/events.js";
import { isTerminal } from "../run/state.js";
import type { RunStore } from "../run/store.js";
import { runFiles } from "./paths.js";
import { createRedactor, type RedactionOptions } from "./redact.js";
import { runTimeline } from "./report.js";
import { readSession } from "./sessions.js";
import { findCodexRollout } from "../harness/session.js";

export interface ExportOptions {
  redaction?: RedactionOptions;
  /** Copy the referenced harness session logs, redacted. Off unless asked for. */
  includeSessions?: boolean;
  home?: string;
  clock?: () => Date;
}

export interface Manifest {
  runId: string;
  exportedAt: string;
  redactions: Record<string, number>;
  sessionsIncluded: boolean;
  sessions: { harness: string; sessionId: string; included: boolean; reason?: string }[];
  files: string[];
}

function filesUnder(dir: string, base = dir): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? filesUnder(p, base) : [p.slice(base.length + 1)];
  });
}

function sessionRefs(events: FactoryEvent[]): SessionRef[] {
  const seen = new Map<string, SessionRef>();
  for (const e of events) if (e.sessionRef) seen.set(`${e.sessionRef.harness}/${e.sessionRef.sessionId}`, e.sessionRef);
  return [...seen.values()];
}

function writeRedacted(redact: (t: string) => string, from: string, to: string): void {
  mkdirSync(dirname(to), { recursive: true });
  writeFileSync(to, redact(readFileSync(from, "utf8")));
}

/**
 * Write a self-contained, redacted copy of a run to `outDir`: its state, event log, evidence, plan draft,
 * approved plan and plan edits, a timeline, and a manifest. Session content is copied only when asked for,
 * and always passes through the same redaction. Nothing is sent anywhere: the bundle is a local directory.
 */
export function exportRun(store: RunStore, runId: string, outDir: string, options: ExportOptions = {}): Manifest {
  const src = runFiles(store, runId);
  if (!existsSync(src.run)) throw new Error(`no run ${runId} in ${store.root}`);
  const redactor = createRedactor(options.redaction);
  const redact = redactor.redact;
  mkdirSync(outDir, { recursive: true });

  const written: string[] = [];
  const copy = (rel: string) => {
    writeRedacted(redact, join(src.dir, rel), join(outDir, rel));
    written.push(rel);
  };
  // The run also holds changed test lines for the pull request. An export carries metadata, not test source.
  const { testChanges: _lines, ...state } = JSON.parse(readFileSync(src.run, "utf8")) as Record<string, unknown>;
  writeFileSync(join(outDir, "run.json"), redact(`${JSON.stringify(state, null, 2)}\n`));
  written.push("run.json");
  if (existsSync(src.events)) copy("events.jsonl");
  for (const dir of ["evidence", "plan-draft", "plan-approved"]) for (const f of filesUnder(join(src.dir, dir))) copy(join(dir, f));
  if (existsSync(src.planEdits)) copy("plan-edits.diff");

  const events: FactoryEvent[] = existsSync(src.events)
    ? readFileSync(src.events, "utf8").split("\n").filter(Boolean).map((l) => EventSchema.parse(JSON.parse(l)))
    : [];
  writeFileSync(join(outDir, "timeline.txt"), redact(runTimeline({ id: runId, events })) + "\n");
  written.push("timeline.txt");

  const sessions: Manifest["sessions"] = [];
  for (const ref of sessionRefs(events)) {
    const entry = { harness: ref.harness, sessionId: ref.sessionId, included: false } as Manifest["sessions"][number];
    if (options.includeSessions) {
      const path = ref.path ?? (ref.harness === "codex" ? findCodexRollout(ref.sessionId, options.home) : undefined);
      if (path && existsSync(path)) {
        const rel = join("sessions", `${ref.harness}-${ref.sessionId}.jsonl`);
        writeRedacted(redact, path, join(outDir, rel));
        written.push(rel);
        entry.included = true;
      } else entry.reason = "the session log no longer exists";
    } else entry.reason = "sessions are not included unless requested";
    sessions.push(entry);
  }

  const manifest: Manifest = {
    runId,
    exportedAt: (options.clock ?? (() => new Date()))().toISOString(),
    redactions: redactor.counts(),
    sessionsIncluded: !!options.includeSessions,
    sessions,
    files: [...written, "manifest.json"].sort(),
  };
  writeFileSync(join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  return manifest;
}

/**
 * Archive a finished run: the same redacted bundle as an export, placed under the archive root.
 * It never deletes the live run, and it includes session content only when asked.
 */
export function archiveRun(store: RunStore, runId: string, archiveRoot: string, options: ExportOptions = {}): { dir: string; manifest: Manifest } {
  const run = store.load(runId);
  if (!isTerminal(run.state)) throw new Error(`run ${runId} is ${run.state}; only a finished run can be archived`);
  const dir = join(archiveRoot, runId);
  if (existsSync(dir)) throw new Error(`${dir} already exists; archives are never overwritten`);
  return { dir, manifest: exportRun(store, runId, dir, options) };
}

/** Read the session references of a run and report whether each can still be read, for the run report. */
export function sessionStatus(events: FactoryEvent[], home?: string): { ref: SessionRef; status: string }[] {
  return sessionRefs(events).map((ref) => ({ ref, status: readSession(ref, home).status }));
}

