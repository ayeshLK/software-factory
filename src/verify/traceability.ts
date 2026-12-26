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

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runCommand } from "../platform/index.js";
import { isTestFile, type PathRules } from "../roles/privilege.js";
import type { Plan } from "../schemas/plan.js";

/** `<requirement slug>/<scenario slug>`. Derived from the names in the plan, so it is stable and human-readable. */
export const SCENARIO_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*\/[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * A test claims a scenario with `scenario: <id>` in a comment or in the test's name, in any language, e.g.
 *   // scenario: slugify-text/punctuation-and-case
 *   def test_trim():  # scenario: slugify-text/surrounding-separators, slugify-text/empty
 * One occurrence may list several ids separated by commas.
 */
const ID = "[a-z0-9]+(?:-[a-z0-9]+)*\\/[a-z0-9]+(?:-[a-z0-9]+)*";
const CLAIM = new RegExp(`scenario:[ \\t]*(${ID}(?:[ \\t]*,[ \\t]*${ID})*)`, "gi");

export function parseClaims(content: string): string[] {
  const ids: string[] = [];
  for (const m of content.matchAll(CLAIM)) {
    for (const id of m[1]!.split(",").map((s) => s.trim().toLowerCase())) if (id) ids.push(id);
  }
  return ids;
}

/** Claimed scenario id -> test files that claim it. */
export function readClaims(cwd: string, testFiles: readonly string[]): Map<string, string[]> {
  const claims = new Map<string, string[]>();
  for (const f of testFiles) {
    let content: string;
    try {
      content = readFileSync(join(cwd, f), "utf8");
    } catch {
      continue; // deleted file
    }
    for (const id of new Set(parseClaims(content))) claims.set(id, [...(claims.get(id) ?? []), f]);
  }
  return claims;
}

export interface Traceability {
  ok: boolean;
  /** Required scenarios that no test claims. */
  unclaimed: string[];
  /** Claimed ids that are not in the plan (typos, or invented scenarios). */
  unknown: string[];
  /** Unknown id -> the test files that claim it. */
  unknownFiles: Record<string, string[]>;
  /** Required scenarios claimed only by files outside the set judged for unknown claims (existing tests the run relied on). */
  existingOnly: string[];
  /** Claimed scenarios that cannot be called verified because the test run failed. */
  unverified: string[];
  problems: string[];
}

export function planScenarioIds(plan: Plan): string[] {
  return plan.requirements.flatMap((r) => r.scenarios.map((s) => s.id));
}

/**
 * Deterministic traceability check.
 * - `required`: scenario ids that must be claimed. Omit for a per-task check, which requires at least one valid
 *   claim; pass every plan scenario id for the final check before shipping.
 * - `verification`: result of the pinned commands. When they failed, claimed scenarios that appear in the failing
 *   output are reported unverified; if none can be attributed, every claimed scenario is, since the suite is red.
 *   (Attributing a failure to a specific test would need per-framework output parsing; the factory stays
 *   language-agnostic and errs towards "unverified".)
 */
export function checkTraceability(
  plan: Plan,
  claims: ReadonlyMap<string, string[]>,
  options: { required?: readonly string[]; verification?: { ok: boolean; output: string }; judgeUnknown?: ReadonlyMap<string, string[]> } = {},
): Traceability {
  const known = new Set(planScenarioIds(plan));
  const claimed = [...claims.keys()];
  // Unknown ids are judged where given (the files a run wrote); coverage always uses every claim.
  const judged = options.judgeUnknown ?? claims;
  const unknown = [...judged.keys()].filter((id) => !known.has(id)).sort();
  const valid = claimed.filter((id) => known.has(id));
  const unclaimed = options.required ? options.required.filter((id) => !claims.has(id)).sort() : [];
  let unverified: string[] = [];
  if (options.verification && !options.verification.ok) {
    const attributed = valid.filter((id) => options.verification!.output.includes(id));
    unverified = (attributed.length > 0 ? attributed : valid).sort();
  }
  const unknownFiles = Object.fromEntries(unknown.map((id) => [id, judged.get(id) ?? []]));
  const existingOnly = options.judgeUnknown && options.required ? options.required.filter((id) => claims.has(id) && !options.judgeUnknown!.has(id)).sort() : [];
  const problems: string[] = [];
  if (!options.required && valid.length === 0) problems.push("no test claims any scenario; mark tests with `scenario: <id>` using ids from the plan");
  if (unclaimed.length > 0) problems.push(`scenarios not claimed by any test: ${unclaimed.join(", ")}`);
  if (unknown.length > 0) problems.push(`tests claim scenario ids that are not in the plan: ${unknown.map((id) => `${id} (${unknownFiles[id]!.join(", ")})`).join(", ")}`);
  if (unverified.length > 0) problems.push(`scenarios unverified because the test run failed: ${unverified.join(", ")}`);
  return { ok: problems.length === 0, unclaimed, unknown, unknownFiles, existingOnly, unverified, problems };
}

/**
 * Test files this run touched. With `baseCommit`: files that differ from it (committed or not) plus new files that are
 * not ignored. Test files the project already had, with claims from earlier work or `scenario:` text in fixtures, are
 * not this run's to judge. Without it: every test file in the working tree.
 */
export async function listTestFiles(cwd: string, rules: PathRules, baseCommit?: string): Promise<string[]> {
  const paths = new Set<string>();
  const lists = baseCommit
    ? [["diff", "--name-only", baseCommit], ["ls-files", "--others", "--exclude-standard"]]
    : [["ls-files", "--cached", "--others", "--exclude-standard"]];
  for (const args of lists) {
    const r = await runCommand("git", args, { cwd });
    for (const p of r.stdout.split("\n")) if (p) paths.add(p);
  }
  return [...paths].filter((p) => isTestFile(p, rules)).sort();
}

/**
 * The claims to judge for unknown ids: those of the plan's scenarios, and every other one except where the same file
 * already made it at one of `commits`. Such a claim belongs to earlier work. Copying it into another file adds it.
 */
export async function withoutExistingClaims(
  cwd: string, claims: ReadonlyMap<string, string[]>, known: ReadonlySet<string>, commits: readonly string[],
): Promise<Map<string, string[]>> {
  const existing = new Map<string, Set<string>>();
  const judged = new Map<string, string[]>();
  for (const [id, files] of claims) {
    if (known.has(id)) {
      judged.set(id, files);
      continue;
    }
    const added: string[] = [];
    for (const file of files) {
      let before = existing.get(file);
      if (!before) {
        before = new Set();
        for (const commit of commits) {
          const prior = await runCommand("git", ["show", `${commit}:${file}`], { cwd });
          if (prior.code === 0) for (const claim of parseClaims(prior.stdout)) before.add(claim);
        }
        existing.set(file, before);
      }
      if (!before.has(id)) added.push(file);
    }
    if (added.length) judged.set(id, added);
  }
  return judged;
}

/**
 * The check before shipping. Every plan scenario must be claimed by some test anywhere in the working tree (a scenario a plan
 * carries forward may already be tested), and the suite must be green. Claims of ids that are not in the plan are judged only
 * where the run added them: in test files it changed or added, and not already made by that file when the run started.
 * A follow-up also passes `existingClaimsAt`, so claims already on the pull request are preserved too.
 */
export async function checkFinalTraceability(
  plan: Plan, cwd: string, rules: PathRules, verification: { ok: boolean; output: string },
  baseCommit?: string, existingClaimsAt?: string,
): Promise<Traceability> {
  const claims = readClaims(cwd, await listTestFiles(cwd, rules));
  const required = planScenarioIds(plan);
  const judgeUnknown = baseCommit
    ? await withoutExistingClaims(
      cwd, readClaims(cwd, await listTestFiles(cwd, rules, baseCommit)), new Set(required),
      existingClaimsAt ? [baseCommit, existingClaimsAt] : [baseCommit],
    )
    : undefined;
  return checkTraceability(plan, claims, { required, verification, judgeUnknown });
}
