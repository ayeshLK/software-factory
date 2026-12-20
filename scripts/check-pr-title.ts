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

import { pathToFileURL } from "node:url";

/** Types allowed in a conventional pull request title; they decide how a release is versioned. */
export const TYPES = ["feat", "fix", "perf", "revert", "docs", "style", "refactor", "test", "build", "ci", "chore"] as const;

const MAX_LENGTH = 100;
const TITLE = new RegExp(`^(${TYPES.join("|")})(\\([a-z0-9][a-z0-9._/-]*\\))?!?: \\S`);

/** Returns why a pull request title is not a conventional commit title, or null when it is. */
export function checkTitle(title: string): string | null {
  if (title.length === 0 || title.trim() !== title) return "the title is empty or has leading or trailing spaces";
  if (title.includes("\n")) return "the title must be a single line";
  if (title.length > MAX_LENGTH) return `the title is ${title.length} characters; keep it to ${MAX_LENGTH} or fewer`;
  if (!TITLE.test(title)) {
    return `expected "<type>(<optional scope>)!: <description>" with a type of ${TYPES.join(", ")} (for example "feat(cli): add resume"; "!" marks a breaking change)`;
  }
  return null;
}

// The title arrives through the environment, never through shell interpolation.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const title = process.env.PR_TITLE;
  if (title === undefined) {
    console.error("PR_TITLE is not set");
    process.exit(2);
  }
  const problem = checkTitle(title);
  if (problem) {
    console.error(`Pull request title is not a conventional commit title: ${problem}\n  title: ${JSON.stringify(title)}`);
    process.exit(1);
  }
  console.log(`ok: ${title}`);
}
