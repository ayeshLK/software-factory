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

import { isTestFile, type PathRules } from "../roles/privilege.js";
import type { CommandResult } from "./commands.js";

export interface Evaluation {
  ok: boolean;
  problems: string[];
}

/**
 * A verification pass needs both a zero exit status from every pinned command and evidence that tests ran:
 * the change adds or modifies test files. An exit of zero with no tests is not a pass. This rule has no
 * knowledge of any language or test framework.
 */
export function evaluateVerification(results: readonly CommandResult[], changedPaths: readonly string[], rules: PathRules): Evaluation {
  const problems: string[] = [];
  for (const r of results) {
    if (!r.ok) problems.push(`${r.name} failed (${r.timedOut ? "timed out" : `exit ${r.exitCode}`}): ${r.command}`);
  }
  if (!changedPaths.some((p) => isTestFile(p, rules))) {
    problems.push("no test files were added or modified, so a zero exit proves nothing; the change must come with tests");
  }
  return { ok: problems.length === 0, problems };
}

export function failureFeedback(results: readonly CommandResult[]): string {
  return results
    .filter((r) => !r.ok)
    .map((r) => `$ ${r.command}  (${r.name}, ${r.timedOut ? "timed out" : `exit ${r.exitCode}`})\n${r.output}`)
    .join("\n\n");
}
