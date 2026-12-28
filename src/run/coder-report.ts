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

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Run } from "../schemas/run.js";
import { stripControls } from "../terminal/style.js";
import { createRedactor, type RedactionOptions } from "../trace/redact.js";
import type { RunStore } from "./store.js";

const SHOWN_LIMIT = 1_500;

/** What the coder's last step said: its reply, or its error when it failed. */
export interface CoderStep {
  attempt: number;
  failed: boolean;
  text: string;
}

/** What `run.json` keeps of a coder step: where its text is and what kind it is, never the text. */
export type CoderReference = NonNullable<Run["coderReport"]>;

/** The text of a step as it may be stored: cleaned, then redacted. */
function storable(step: CoderStep, redaction?: RedactionOptions): string {
  return createRedactor(redaction).redact(stripControls(step.text));
}

/** The reference to a step of `id`, the task id, `follow-up` or `follow-up-merge`. */
export function coderReference(id: string, step: CoderStep, redaction?: RedactionOptions): CoderReference {
  const outcome = step.failed ? "error" : storable(step, redaction).trim() ? "reply" : "nothing";
  return { taskId: id, attempt: step.attempt, outcome, file: `evidence/${id}-coder-last.txt` };
}

export interface CoderReport {
  /** Says whose words follow and which file holds them. */
  label: string;
  /** Empty when the step gave no reply, or when the file is missing. */
  text: string;
  cut: boolean;
  file: string;
  missing: boolean;
}

/**
 * Keep the coder's last step for the stop the run is now in. The text goes to the evidence file only; the run keeps
 * a reference. Given the reference of an earlier stop, the file that stop wrote is referred to again.
 */
export function saveCoderReport(store: RunStore, runId: string, id: string, step: CoderStep | CoderReference, redaction?: RedactionOptions): void {
  let reference: CoderReference;
  if ("text" in step) {
    reference = coderReference(id, step, redaction);
    mkdirSync(join(store.dir(runId), "evidence"), { recursive: true });
    writeFileSync(join(store.dir(runId), reference.file), storable(step, redaction));
  } else {
    reference = step;
  }
  store.save({ ...store.load(runId), coderReport: reference });
}

/** The kept text of the stop the run is waiting on, cut for showing; undefined when there is none. */
export function readCoderReport(store: RunStore, run: Run): CoderReport | undefined {
  if (run.state !== "awaiting_human" || !run.coderReport) return undefined;
  const { file, outcome } = run.coderReport;
  if (outcome === "nothing") return { label: "the coder's last step gave no reply", text: "", cut: false, file, missing: false };
  const path = join(store.dir(run.id), file);
  const missing = !existsSync(path);
  const label = outcome === "error"
    ? `the error of the coder's last step (${file}):`
    : `the coder's own claim, not checked by the factory (${file}):`;
  // Counted in code points, so the cut never splits a character in two.
  const characters = missing ? [] : Array.from(readFileSync(path, "utf8"));
  return { label, text: characters.slice(0, SHOWN_LIMIT).join(""), cut: characters.length > SHOWN_LIMIT, file, missing };
}
