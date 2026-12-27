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

import { readFileSync, writeFileSync } from "node:fs";

export interface InterfaceEntry {
  path: string;
  exports: string[];
}

export interface ParsedTask {
  id: string;
  description: string;
  done: boolean;
  dependsOn: string[];
  covers: string[];
  hasCoversMarker?: true;
  /** From the `(interface: ...)` marker: the files the task creates or changes and the names they export. */
  interface: InterfaceEntry[];
  /** True when the line has an `(interface: ...)` marker, even a malformed one. */
  hasInterfaceMarker?: true;
  /** Entries of the interface marker that could not be read, as written. */
  interfaceProblems: string[];
  /** Directions for the coder alone, from `- [coder] ...` lines under the task. */
  coderNotes: string[];
  /** Directions for the tester alone, from `- [tester] ...` lines under the task. */
  testerNotes: string[];
  /** Tagged lines that could not be read, each with its line number. */
  noteProblems: string[];
  /** Marked `(verify-only)`: changes nothing, and is judged by the pinned commands alone. */
  verifyOnly: boolean;
  /** 1-based line in tasks.md. */
  line: number;
}

const TASK_LINE = /^- \[( |x|X)\] (\S+) (.*)$/;
const DEPENDS = /\s*\(depends:\s*([^)]*)\)\s*$/i;
const COVERS = /\s*\(covers:\s*([^)]*)\)\s*$/i;
const INTERFACE = /\s*\(interface:\s*([^)]*)\)\s*$/i;
const VERIFY_ONLY = /\s*\(verify-only\)\s*$/i;
/** A tag is two or more letters, so `[ ]` and `[x]` checkboxes are not tags, and `[text](url)` links are not either. */
const TAGGED_LINE = /^(\s*)[-*]\s+\[([A-Za-z]{2,})\](?:\s+(.*))?$/;

/**
 * Parse tasks.md checkbox lines (`- [ ] 1.1 description`). A task depends on the one before it unless the line
 * ends with `(depends: 1.1, 1.2)` or `(depends: none)`, which is how independent tasks are declared. A trailing
 * `(verify-only)` declares a task that only needs the pinned commands to pass. A trailing `(covers: ...)` lists
 * requirement or scenario ids. A trailing `(interface: src/a.ts exports f, g; src/b.ts exports h)` lists the files a task
 * creates or changes and the names they export. Trailing markers can appear in any order.
 * Indented `- [coder] ...` and `- [tester] ...` lines under a task hold directions for that role alone.
 */
export function parseTasks(text: string): ParsedTask[] {
  const tasks: ParsedTask[] = [];
  text.split("\n").forEach((raw, i) => {
    const m = TASK_LINE.exec(raw);
    if (!m) return;
    let description = m[3]!.trim();
    let dependsOn: string[] | undefined;
    let covers: string[] = [];
    let hasCoversMarker = false;
    let verifyOnly = false;
    let interfaceEntries: InterfaceEntry[] = [];
    let interfaceProblems: string[] = [];
    let hasInterfaceMarker = false;
    for (;;) {
      const v = VERIFY_ONLY.exec(description);
      if (v) { description = description.slice(0, v.index).trim(); verifyOnly = true; continue; }
      const c = COVERS.exec(description);
      if (c) {
        hasCoversMarker = true;
        description = description.slice(0, c.index).trim();
        const list = c[1]!.trim();
        covers = /^none$/i.test(list) ? [] : list.split(/[,\s]+/).filter(Boolean);
        continue;
      }
      const f = INTERFACE.exec(description);
      if (f) {
        hasInterfaceMarker = true;
        description = description.slice(0, f.index).trim();
        ({ entries: interfaceEntries, problems: interfaceProblems } = parseInterface(f[1]!));
        continue;
      }
      const d = DEPENDS.exec(description);
      if (!d) break;
      description = description.slice(0, d.index).trim();
      const list = d[1]!.trim();
      dependsOn = /^none$/i.test(list) || list === "" ? [] : list.split(/[,\s]+/).filter(Boolean);
    }
    tasks.push({
      id: m[2]!,
      description,
      done: m[1] !== " ",
      dependsOn: dependsOn ?? (tasks.length > 0 ? [tasks[tasks.length - 1]!.id] : []),
      covers,
      ...(hasCoversMarker ? { hasCoversMarker: true } : {}),
      interface: interfaceEntries,
      ...(hasInterfaceMarker ? { hasInterfaceMarker: true } : {}),
      interfaceProblems,
      verifyOnly,
      coderNotes: [],
      testerNotes: [],
      noteProblems: [],
      line: i + 1,
    });
  });
  readNotes(text.split("\n"), tasks);
  return tasks;
}

/**
 * Add each task's tagged lines to it. A direction is one line: anything that would be read by a person as part of
 * it, but not by the factory, is reported instead of dropped.
 */
function readNotes(lines: string[], tasks: ParsedTask[]): void {
  // `- [docs] see this` is a link, not a tag, when the file defines `[docs]: <url>`.
  const links = new Set(lines.flatMap((line) => /^\s*\[([^\]]+)\]:/.exec(line)?.[1]?.toLowerCase() ?? []));
  lines.forEach((raw, i) => {
    const m = TAGGED_LINE.exec(raw);
    if (!m) return;
    // A heading or any other line that is not indented ends the task's own lines.
    let start = i - 1;
    while (start >= 0 && (lines[start]!.trim() === "" || /^\s/.test(lines[start]!))) start--;
    const task = tasks.find((t) => t.line === start + 1);
    // A tagged line under no task is reported on the task before it, or the first.
    const owner = task ?? tasks.filter((t) => t.line <= i).at(-1) ?? tasks[0];
    if (!owner) return;
    const indent = m[1]!.length;
    const tag = m[2]!.toLowerCase();
    const note = (m[3] ?? "").trim();
    if (tag !== "coder" && tag !== "tester" && links.has(tag)) return;
    const report = (why: string) => owner.noteProblems.push(`line ${i + 1} ${why}`);
    if (!task || indent === 0) return report("has a tagged line that is not indented under a task");
    if (tag !== "coder" && tag !== "tester") return report(`has the unknown tag [${m[2]}]; use [coder] or [tester]`);
    if (!note) return report(`has an empty [${tag}] line`);
    const next = lines.findIndex((line, at) => at > i && line.trim() !== "");
    if (next !== -1 && continues(lines[next]!, indent, next === i + 1)) {
      return report(`has a [${tag}] line that continues onto line ${next + 1}; write each direction on one line`);
    }
    (tag === "coder" ? owner.coderNotes : owner.testerNotes).push(note);
  });
}

function continues(line: string, indent: number, adjacent: boolean): boolean {
  const lead = line.length - line.trimStart().length;
  // A list item is nested only when it starts where the direction's text does; one space further in is still a sibling.
  if (/^\s*([-*+]|\d+\.)\s/.test(line)) return lead >= indent + 2;
  if (/^#/.test(line)) return false;
  return lead > 0 || adjacent;
}

/** `src/a.ts exports f, g; src/b.ts exports h`. An entry needs a path and at least one name. */
function parseInterface(list: string): { entries: InterfaceEntry[]; problems: string[] } {
  const entries: InterfaceEntry[] = [];
  const problems: string[] = [];
  const parts = list.split(";").map((part) => part.trim()).filter(Boolean);
  if (parts.length === 0) problems.push("(empty)");
  for (const part of parts) {
    const m = /^(\S+)\s+exports\s+(.+)$/i.exec(part);
    const names = m ? m[2]!.split(/[,\s]+/).filter(Boolean) : [];
    if (!m || names.length === 0) problems.push(part);
    else entries.push({ path: m[1]!, exports: names });
  }
  return { entries, problems };
}

export function readTasks(tasksFile: string): ParsedTask[] {
  return parseTasks(readFileSync(tasksFile, "utf8"));
}

/** Checkbox state by task id. */
export function taskStates(tasksFile: string): Map<string, boolean> {
  return new Map(readTasks(tasksFile).map((t) => [t.id, t.done]));
}

/**
 * Only the factory marks a task done, and only after its gates pass. Agents never mark their own homework.
 * This is the single function that ticks a checkbox.
 */
export function markTaskDone(tasksFile: string, taskId: string): void {
  const lines = readFileSync(tasksFile, "utf8").split("\n");
  const task = readTasks(tasksFile).find((t) => t.id === taskId);
  if (!task) throw new Error(`task ${taskId} not found in ${tasksFile}`);
  const i = task.line - 1;
  if (!lines[i]!.startsWith("- [ ]")) throw new Error(`task ${taskId} is not pending: ${lines[i]}`);
  lines[i] = lines[i]!.replace("- [ ]", "- [x]");
  writeFileSync(tasksFile, lines.join("\n"));
}

/** Task ids whose completion state differs between two snapshots, plus any added or removed tasks. */
export function changedTaskStates(before: Map<string, boolean>, after: Map<string, boolean>): string[] {
  const ids = new Set([...before.keys(), ...after.keys()]);
  return [...ids].filter((id) => before.get(id) !== after.get(id)).sort();
}
