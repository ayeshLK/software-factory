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

import type { ConfigLayer } from "./load.js";

type Json = Record<string, unknown>;

/** Approval actions from least to most strict. */
const ACTION_RANK: Record<string, number> = { auto: 0, human: 1, human_plus_reviewer: 2 };

/** Settings where a larger number is less strict. */
const LARGER_IS_LOOSER: { section: string; keys: string[] }[] = [
  { section: "budgets", keys: ["maxCalls", "maxRetriesPerTask", "maxElapsedMs"] },
  { section: "risk", keys: ["mediumDiffLines", "highDiffLines", "mediumRetries", "highRetries", "mediumConcerns"] },
  { section: "followUp", keys: ["maxRounds"] },
];

const obj = (v: unknown): Json | undefined => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Json) : undefined);

/**
 * Settings that the project file sets less strictly than the user file. Only settings the user file sets are compared:
 * a user who says nothing has stated no preference. With no user layer or no project layer there is nothing to compare,
 * which includes the case where both levels are one file.
 */
export function findLoosenings(layers: readonly ConfigLayer[]): string[] {
  const user = layers.find((l) => l.kind === "user")?.raw;
  const project = layers.find((l) => l.kind === "project")?.raw;
  if (!user || !project) return [];
  const found: string[] = [];

  const userPolicy = obj(user.policy);
  const projectPolicy = obj(project.policy);
  if (userPolicy && projectPolicy) {
    for (const level of ["low", "medium", "high"]) {
      const u = userPolicy[level];
      const p = projectPolicy[level];
      if (typeof u === "string" && typeof p === "string" && (ACTION_RANK[p] ?? Infinity) < (ACTION_RANK[u] ?? -Infinity)) {
        found.push(`policy.${level}: the project uses ${p}, your configuration uses ${u}`);
      }
    }
  }

  for (const { section, keys } of LARGER_IS_LOOSER) {
    const u = obj(user[section]);
    const p = obj(project[section]);
    if (!u || !p) continue;
    for (const k of keys) {
      if (typeof u[k] === "number" && typeof p[k] === "number" && p[k] > u[k]) {
        found.push(`${section}.${k}: the project allows ${p[k]}, your configuration allows ${u[k]}`);
      }
    }
  }

  const userPaths = obj(user.risk)?.sensitivePaths;
  const projectPaths = obj(project.risk)?.sensitivePaths;
  if (Array.isArray(userPaths) && Array.isArray(projectPaths)) {
    const dropped = userPaths.filter((x): x is string => typeof x === "string" && !projectPaths.includes(x));
    if (dropped.length) found.push(`risk.sensitivePaths: the project no longer treats ${dropped.join(", ")} as sensitive`);
  }

  const userFollowUp = obj(user.followUp);
  const projectFollowUp = obj(project.followUp);
  if (userFollowUp && projectFollowUp) {
    if (userFollowUp.enabled === false && projectFollowUp.enabled === true) {
      found.push("followUp.enabled: the project enables follow-up, your configuration disables it");
    }
    if (userFollowUp.comments === "trusted" && projectFollowUp.comments === "everyone") {
      found.push("followUp.comments: the project accepts everyone, your configuration accepts trusted commenters only");
    }
    for (const key of ["pollMinutes", "settleMinutes"]) {
      const u = userFollowUp[key];
      const p = projectFollowUp[key];
      if (typeof u === "number" && typeof p === "number" && p < u) {
        found.push(`followUp.${key}: the project uses ${p} minutes, your configuration uses ${u}`);
      }
    }
  }
  return found;
}
