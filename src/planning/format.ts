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

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { PlanSchema, type Plan } from "../schemas/plan.js";
import { parseTasks } from "./tasks.js";
import { usableTitle } from "./title.js";
import { TEST_FILES } from "../verify/red-check.js";

export function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

export interface ParsedPlan {
  plan?: Plan;
  /** Everything wrong with the plan, each naming the requirement, scenario or part it is about. */
  problems: string[];
}

export function section(markdown: string, heading: string): string | undefined {
  const re = new RegExp(`^## ${heading}\\s*$`, "im");
  const m = re.exec(markdown);
  if (!m) return undefined;
  const rest = markdown.slice(m.index + m[0].length);
  const next = /^## /m.exec(rest);
  return (next ? rest.slice(0, next.index) : rest).trim();
}

function specFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    return e.isDirectory() ? specFiles(p) : e.name === "spec.md" ? [p] : [];
  });
}

interface RawScenario { name: string; when: string; then: string }
interface RawRequirement { name: string; text: string; scenarios: RawScenario[]; file: string }

function parseSpec(file: string, label: string, problems: string[]): RawRequirement[] {
  const lines = readFileSync(file, "utf8").split("\n");
  const reqs: RawRequirement[] = [];
  let inRequirements = true;
  let req: RawRequirement | undefined;
  let sc: RawScenario | undefined;
  let textLines: string[] = [];
  const closeText = () => {
    if (req && req.scenarios.length === 0 && !req.text) req.text = textLines.join("\n").trim();
    textLines = [];
  };
  for (const line of lines) {
    const h2 = /^## (.*)$/.exec(line);
    if (h2) {
      closeText();
      const title = h2[1]!.trim();
      // Purpose, REMOVED and RENAMED sections carry no requirements with scenarios.
      inRequirements = !/^(purpose|removed|renamed)/i.test(title);
      req = undefined;
      sc = undefined;
      continue;
    }
    if (!inRequirements) continue;
    const r = /^### Requirement:\s*(.+)$/.exec(line);
    if (r) {
      closeText();
      req = { name: r[1]!.trim(), text: "", scenarios: [], file: label };
      reqs.push(req);
      sc = undefined;
      continue;
    }
    const s = /^#### Scenario:\s*(.+)$/.exec(line);
    if (s && req) {
      if (!req.text) req.text = textLines.join("\n").trim();
      textLines = [];
      sc = { name: s[1]!.trim(), when: "", then: "" };
      req.scenarios.push(sc);
      continue;
    }
    if (sc) {
      const step = /^[-*]\s+\*\*(WHEN|GIVEN|THEN|AND)\*\*\s*(.*)$/.exec(line);
      if (step) {
        const kind = step[1]!;
        const body = step[2]!.trim();
        if (kind === "WHEN" || kind === "GIVEN") sc.when = sc.when ? `${sc.when}; ${body}` : body;
        else if (kind === "THEN") sc.then = sc.then ? `${sc.then}; ${body}` : body;
        else if (sc.then) sc.then += `; ${body}`;
        else sc.when += `; ${body}`;
      }
    } else if (req) textLines.push(line);
  }
  closeText();
  if (reqs.length === 0) problems.push(`${label}: no requirements found`);
  return reqs;
}

/** The requirements a spec delta removes: each `### Requirement:` under `## REMOVED Requirements`, with its `**Reason**:` text. */
function parseRemoved(file: string): { name: string; reason: string }[] {
  const out: { name: string; reason: string }[] = [];
  let removing = false;
  let current: { name: string; reason: string } | undefined;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const h2 = /^## (.*)$/.exec(line);
    if (h2) { removing = /^removed/i.test(h2[1]!.trim()); current = undefined; continue; }
    if (!removing) continue;
    const r = /^### Requirement:\s*(.+)$/.exec(line);
    if (r) { current = { name: r[1]!.trim(), reason: "" }; out.push(current); continue; }
    const reason = /^\*\*Reason\*\*:\s*(.*)$/.exec(line);
    if (current && reason) current.reason = reason[1]!.trim();
  }
  return out;
}

function parseVerification(text: string | undefined): { name: string; command: string }[] {
  if (!text) return [];
  const out: { name: string; command: string }[] = [];
  for (const line of text.split("\n")) {
    const m = /^[-*]\s+([^:`]+?):\s*`([^`]+)`/.exec(line.trim());
    if (m) out.push({ name: m[1]!.trim(), command: m[2]!.trim() });
  }
  return out;
}

function bullets(text: string | undefined): string[] {
  return (text ?? "").split("\n").map((l) => /^[-*]\s+(.*)$/.exec(l.trim())?.[1]?.trim()).filter((x): x is string => !!x);
}

/**
 * Read an OpenSpec-compatible change directory into the Plan contract.
 * Requirement ids are the slug of the requirement name; scenario ids are `<requirement id>/<scenario slug>`.
 * Returns the plan only when there are no problems.
 */
export function parsePlanDir(changeDir: string): ParsedPlan {
  const problems: string[] = [];
  const name = basename(changeDir);
  const read = (f: string) => (existsSync(join(changeDir, f)) ? readFileSync(join(changeDir, f), "utf8") : undefined);

  const proposal = read("proposal.md");
  const purpose = proposal ? section(proposal, "Why") : undefined;
  const brief = proposal ? section(proposal, "Requirements Brief") : undefined;
  // An unusable title is never a problem with the plan: the person is asked for one at approval.
  const title = usableTitle(proposal ? section(proposal, "Title") : undefined);
  if (!purpose) problems.push("proposal.md: missing a '## Why' section (the plan's purpose)");

  const requirements: { id: string; name: string; text: string; scenarios: { id: string; name: string; when: string; then: string }[] }[] = [];
  const specRoot = join(changeDir, "specs");
  const files = specFiles(specRoot);
  if (files.length === 0) problems.push("specs/: no spec.md files found");
  const removed: { name: string; reason: string }[] = [];
  for (const f of files) {
    const label = relative(changeDir, f);
    removed.push(...parseRemoved(f));
    for (const raw of parseSpec(f, label, problems)) {
      const id = slug(raw.name);
      if (!raw.text) problems.push(`requirement "${raw.name}" (${label}): has no description`);
      if (raw.scenarios.length === 0) problems.push(`requirement "${raw.name}" (${label}): has no scenario`);
      for (const s of raw.scenarios) {
        if (!s.when) problems.push(`scenario "${s.name}" of requirement "${raw.name}": missing WHEN/GIVEN step`);
        if (!s.then) problems.push(`scenario "${s.name}" of requirement "${raw.name}": missing THEN step`);
      }
      requirements.push({
        id, name: raw.name, text: raw.text || raw.name,
        scenarios: raw.scenarios.map((s) => ({ id: `${id}/${slug(s.name)}`, name: s.name, when: s.when || "-", then: s.then || "-" })),
      });
    }
  }

  const design = read("design.md");
  const riskText = design ? section(design, "Risk") : undefined;
  const risk = riskText ? /^(low|medium|high)\b/i.exec(riskText)?.[1]?.toLowerCase() : undefined;
  if (!risk) problems.push("design.md: missing '## Risk' section starting with low, medium or high");
  const verificationCommands = parseVerification(design ? section(design, "Verification") : undefined);
  if (verificationCommands.length === 0) {
    problems.push("design.md: missing '## Verification' section with at least one command, e.g. - test: `npm test`");
  }
  const setupCommands = parseVerification(design ? section(design, "Setup") : undefined);
  if (setupCommands.length > 1) problems.push("design.md: the '## Setup' section takes one command, e.g. - install: `npm ci`");
  const redCheckCommands = parseVerification(design ? section(design, "Red check") : undefined);
  if (redCheckCommands.length > 1) problems.push("design.md: the '## Red check' section takes one command, e.g. - test: `npx vitest run {testFiles}`");
  if (redCheckCommands.some((c) => !c.command.includes(TEST_FILES))) problems.push(`design.md: the '## Red check' command must contain ${TEST_FILES}, where the factory puts a test file`);
  const assumptions = bullets(design ? section(design, "Assumptions") : undefined);

  const tasksText = read("tasks.md");
  const tasks = tasksText ? parseTasks(tasksText) : [];
  if (tasks.length === 0) problems.push("tasks.md: no tasks found (expected '- [ ] 1.1 description' lines)");
  for (const task of tasks) {
    // The ID is used in file names, where a separator would name a folder that does not exist.
    if (/[/\\]/.test(task.id)) problems.push(`tasks.md: task ${task.id} has a "/" or "\\" in its id; number it without them, for example 1.1`);
    for (const problem of task.noteProblems) problems.push(`tasks.md: task ${task.id}: ${problem}`);
    for (const entry of task.interfaceProblems) {
      problems.push(`tasks.md: task ${task.id} has an unreadable interface entry "${entry}"; write (interface: <path> exports <name>, <name>; <path> exports <name>)`);
    }
    if (task.verifyOnly && task.coderNotes.length + task.testerNotes.length > 0) problems.push(`tasks.md: verification-only task ${task.id} must remove its [coder] and [tester] lines: no agent works on it`);
    if (task.hasInterfaceMarker && task.verifyOnly) problems.push(`tasks.md: verification-only task ${task.id} must remove its (interface: ...) marker`);
  }

  if (problems.length > 0) return { problems };
  const parsed = PlanSchema.safeParse({
    version: 1, name, purpose, requirements, removed, risk, verificationCommands, assumptions,
    ...(title.title === undefined ? { titleProblem: title.problem } : { title: title.title }),
    ...(setupCommands.length === 1 ? { setupCommand: setupCommands[0] } : {}),
    ...(redCheckCommands.length === 1 ? { redCheckCommand: redCheckCommands[0] } : {}),
    ...(brief === undefined ? {} : { brief }),
    ...(design === undefined ? {} : { design }),
    tasks: tasks.map(({ id, description, dependsOn, covers, hasCoversMarker, interface: taskInterface, coderNotes, testerNotes, verifyOnly }) => ({ id, description, dependsOn, covers, hasCoversMarker, interface: taskInterface, coderNotes, testerNotes, verifyOnly })),
  });
  if (!parsed.success) {
    return { problems: parsed.error.issues.map((i) => `${i.path.join(".") || "plan"}: ${i.message}`) };
  }
  return { plan: parsed.data, problems: [] };
}

/**
 * Hash of the plan's content. tasks.md is included with checkbox state normalized, because the factory itself
 * ticks checkboxes as tasks complete; everything else must stay byte-identical after approval.
 */
export function planContentHash(changeDir: string): string {
  const h = createHash("sha256");
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else {
        let content = readFileSync(p, "utf8");
        if (name === "tasks.md") content = content.replace(/^- \[[ xX]\]/gm, "- [ ]");
        h.update(relative(changeDir, p)).update("\0").update(content).update("\0");
      }
    }
  };
  walk(changeDir);
  return h.digest("hex");
}
