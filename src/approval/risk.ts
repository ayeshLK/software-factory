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

import { basename } from "node:path";
import type { RiskConfig } from "../schemas/config.js";
import type { RiskLevel } from "../schemas/plan.js";

const ORDER: Record<RiskLevel, number> = { low: 0, medium: 1, high: 2 };

export function maxRisk(a: RiskLevel, b: RiskLevel): RiskLevel {
  return ORDER[a] >= ORDER[b] ? a : b;
}

/** Facts the factory knows about a finished change. None of them come from an agent's opinion. */
export interface RiskFacts {
  changedPaths: string[];
  /** Added plus removed lines. */
  diffLines: number;
  /** Retries used across all tasks. */
  retries: number;
  /** Concerns the reviewer raised, even when it approved. */
  reviewerConcerns: number;
}

export interface RiskReason {
  level: RiskLevel;
  why: string;
}

export interface ComputedRisk {
  level: RiskLevel;
  reasons: RiskReason[];
}

const DEPENDENCY_FILES = new Set([
  "package.json", "package-lock.json", "pnpm-lock.yaml", "yarn.lock", "npm-shrinkwrap.json",
  "pyproject.toml", "poetry.lock", "Pipfile", "Pipfile.lock", "setup.py", "setup.cfg",
  "go.mod", "go.sum", "Cargo.toml", "Cargo.lock", "Gemfile", "Gemfile.lock",
  "pom.xml", "build.gradle", "build.gradle.kts", "composer.json", "composer.lock",
]);

export function isDependencyFile(path: string): boolean {
  const name = basename(path);
  return DEPENDENCY_FILES.has(name) || /^requirements.*\.txt$/.test(name);
}

/** Small glob: `**` crosses directories, `*` and `?` do not. `**` + `/` also matches zero directories. */
export function globToRegExp(glob: string): RegExp {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === "*" && glob[i + 1] === "*") {
      if (glob[i + 2] === "/") {
        re += "(?:.*/)?";
        i += 2;
      } else {
        re += ".*";
        i += 1;
      }
    } else if (c === "*") re += "[^/]*";
    else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`, "i");
}

function inDir(path: string, dir: string): boolean {
  const d = dir.replace(/\/+$/, "");
  return path === d || path.startsWith(`${d}/`);
}

/**
 * Risk from facts: where the change is, how big it is, what it needed to get there. Each rule can only raise risk,
 * and every reason is reported so a human can see why a change was escalated.
 */
export function computeRisk(facts: RiskFacts, config: RiskConfig): ComputedRisk {
  const reasons: RiskReason[] = [];
  const sensitive = config.sensitivePaths.map(globToRegExp);
  const hitSensitive = facts.changedPaths.filter((p) => sensitive.some((re) => re.test(p)));
  if (hitSensitive.length > 0) reasons.push({ level: "high", why: `touches sensitive paths: ${hitSensitive.slice(0, 5).join(", ")}${hitSensitive.length > 5 ? ", ..." : ""}` });
  const prompts = facts.changedPaths.filter((p) => inDir(p, config.promptDir));
  if (prompts.length > 0) reasons.push({ level: "high", why: `changes the project prompts (${config.promptDir}/): ${prompts.slice(0, 3).join(", ")}` });
  const deps = facts.changedPaths.filter(isDependencyFile);
  if (deps.length > 0) reasons.push({ level: "medium", why: `changes dependency files: ${deps.join(", ")}` });
  if (facts.diffLines >= config.highDiffLines) reasons.push({ level: "high", why: `very large change: ${facts.diffLines} lines` });
  else if (facts.diffLines >= config.mediumDiffLines) reasons.push({ level: "medium", why: `large change: ${facts.diffLines} lines` });
  if (facts.retries >= config.highRetries) reasons.push({ level: "high", why: `${facts.retries} retries were needed` });
  else if (facts.retries >= config.mediumRetries) reasons.push({ level: "medium", why: `${facts.retries} retries were needed` });
  if (facts.reviewerConcerns >= config.mediumConcerns) reasons.push({ level: "medium", why: `the reviewer raised ${facts.reviewerConcerns} concern(s)` });
  return { level: reasons.reduce<RiskLevel>((m, r) => maxRisk(m, r.level), "low"), reasons };
}

/** The planner's declared risk can raise the effective risk but never lower what the facts show. */
export function effectiveRisk(declared: RiskLevel, computed: ComputedRisk): { level: RiskLevel; reasons: RiskReason[] } {
  const reasons = declared !== "low" && ORDER[declared] > ORDER[computed.level]
    ? [...computed.reasons, { level: declared, why: `the planner declared ${declared} risk` }]
    : computed.reasons;
  return { level: maxRisk(declared, computed.level), reasons };
}
