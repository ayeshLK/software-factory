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

import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Run } from "../schemas/run.js";
import { stripControls } from "../terminal/style.js";
import { createRedactor, type RedactionOptions } from "../trace/redact.js";
import type { RunStore } from "./store.js";
import { roundHasNoCoder } from "./triage.js";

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
  const coderReport = writeCoderStep(store, runId, id, step, redaction);
  store.save({ ...store.load(runId), coderReport });
}

function writeCoderStep(store: RunStore, runId: string, id: string, step: CoderStep | CoderReference, redaction?: RedactionOptions): CoderReference {
  if (!("text" in step)) return step;
  const reference = coderReference(id, step, redaction);
  mkdirSync(join(store.dir(runId), "evidence"), { recursive: true });
  writeFileSync(join(store.dir(runId), reference.file), storable(step, redaction));
  return reference;
}

/** A follow-up's work succeeded: keep its coder step with the round, in case the push phase stops for a person. */
export function retainCoderStep(store: RunStore, runId: string, id: string, step: CoderStep | CoderReference, redaction?: RedactionOptions): void {
  const coder = writeCoderStep(store, runId, id, step, redaction);
  const run = store.load(runId);
  if (!run.followUp?.active) return;
  store.save({ ...run, followUp: { ...run.followUp, active: { ...run.followUp.active, coder } } });
}

/**
 * A budget stop keeps nothing: remove the file of the step the round retained, and return the run without its
 * reference. The caller saves it. Only a follow-up's own file inside the run's evidence directory is removed.
 */
export function discardRetainedCoderStep(store: RunStore, run: Run): Run {
  const coder = run.followUp?.active?.coder;
  if (!coder) return run;
  const evidence = join(store.dir(run.id), "evidence");
  const own = ["follow-up", "follow-up-merge"].some((id) => coder.file === `evidence/${id}-coder-last.txt`);
  if (own && existsSync(evidence) && realpathSync(evidence) === join(realpathSync(store.dir(run.id)), "evidence")) {
    rmSync(join(store.dir(run.id), coder.file), { force: true });
  }
  return { ...run, followUp: { ...run.followUp!, active: { ...run.followUp!.active!, coder: undefined } } };
}

/** Say where a run stands, with the coder's kept text and, when it waits for a person, the command that answers. */
export function showRunState(store: RunStore, run: Run, out: (line: string) => void, program = "", saved = false): void {
  out(`run ${run.id} is ${run.state}${run.reason ? `: ${run.reason}` : ""}`);
  showCoderReport(store, run, out, saved);
  // A stop with every task done would otherwise name none of the run's saved work.
  const allDone = run.state === "awaiting_human" && run.tasks.every((t) => t.status === "done");
  showSavedWork(run, out, (taskId) => allDone || run.tasks.find((t) => t.id === taskId)?.status !== "done");
  if (run.state === "awaiting_human" && run.judgement) {
    const byFault = `\`${program}approve ${run.id} --fault ${roundHasNoCoder(store, run) ? "test|both" : "code|test|both"} [--note "..."]\``;
    const reject = `\`${program}reject ${run.id}\` gives up.`;
    out(run.judgement.timedOut
      ? `It is waiting for a person, because the checks ran out of time. \`${program}approve ${run.id}\` runs the checks again if the worktree is unchanged (changed work is saved aside first); ${byFault} names a fault instead; ${reject}`
      : `It is waiting for you to say who is at fault: ${byFault}. \`${program}approve ${run.id}\` starts the task again; ${reject}`);
  }
  else if (run.state === "awaiting_human") out(`It is waiting for a person. \`${program}approve ${run.id}\` lets it continue; \`${program}reject ${run.id}\` gives up. \`${program}status ${run.id}\` shows where it stands.`);
}

/** A path as one word of a shell command. */
const quoted = (path: string) => `'${path.replace(/'/g, "'\\''")}'`;

/** Say where the uncommitted work of the run's tasks is: each snapshot `wanted`, and work that could not be saved. */
export function showSavedWork(run: Run, out: (line: string) => void, wanted: (taskId: string) => boolean = () => true): void {
  const snapshots = (run.snapshots ?? []).filter((s) => wanted(s.taskId));
  for (const s of snapshots) {
    const missing = !existsSync(s.file);
    out(`saved work of task ${s.taskId}: ${s.file} (applies to commit ${s.commit})${missing ? ": the file is missing" : ""}`);
    if (missing || !run.workspace) continue;
    out(`  show it: less ${quoted(s.file)}`);
    out(`  get it back: git -c core.symlinks=true -C ${quoted(run.workspace.path)} apply --whitespace=nowarn ${quoted(s.file)}`);
  }
  // Only an unfinished plan task starts again: with all of them done, approving runs the final checks again.
  const restarts = !run.followUp?.active && run.tasks.some((t) => t.status !== "done");
  if (run.state === "awaiting_human" && restarts && !run.judgement?.timedOut && snapshots.some((s) => existsSync(s.file))) out("Approving starts the task again without the saved work.");
  const unsaved = run.unsavedWork;
  if (!unsaved) return;
  out(`the work of task ${unsaved.taskId} was not saved: ${stripControls(unsaved.reason)}`);
  out(`  its files are still in the worktree ${unsaved.worktree}`);
  if (unsaved.testsDir) out(`  accepted tests that were not merged are in ${unsaved.testsDir}`);
}

/** `saved`: the output is kept in a file, so the coder's words are named but not copied into it. */
export function showCoderReport(store: RunStore, run: Run, out: (line: string) => void, saved = false): void {
  const report = readCoderReport(store, run);
  if (!report) return;
  out(report.label);
  if (saved && !report.missing && report.text) {
    out(`  (not copied here: run \`software-factory status ${run.id}\` to read it)`);
    return;
  }
  if (report.missing) out("the file is missing");
  else if (report.text) out(report.text.replace(/^/gm, "  "));
  if (report.cut) out(`(the text was cut; ${report.file} holds the rest)`);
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
