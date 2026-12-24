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

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { GhPullRequestClient } from "../src/workspace/ship.js";

// scenario: comments-settle-before-work-starts/review-still-in-progress
it("omits pending comments from every thread page and drops draft-only threads", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "gh-draft-comments-"));
  try {
    const stub = `
const { readFileSync } = require("node:fs");
const { query, variables } = JSON.parse(readFileSync(0, "utf8"));
const page = (nodes, cursor = null) => ({ nodes, pageInfo: { hasNextPage: cursor !== null, endCursor: cursor } });
const comment = (id, state) => ({
  id, state, author: { login: "reviewer", __typename: "User" }, body: id,
  createdAt: "2026-01-01T00:00:00Z", url: "https://github.com/owner/repo/pull/1#" + id,
});
const threadComments = query.split("\\n").find((line) => line.includes("comments(first:"));
const hasState = threadComments?.includes("createdAt url state");
const select = (id, state) => comment(id, hasState ? state : undefined);
let data;
if (query.includes("node(id:")) {
  if (variables.id !== "mixed" || variables.cursor !== "more") process.exit(2);
  data = { node: { comments: page([select("draft-later", "PENDING"), select("posted", "SUBMITTED")]) } };
} else {
  const conversation = query.split("\\n").find((line) => line.includes("after: $comments"));
  if (conversation?.includes("createdAt url state")) process.exit(3);
  data = { repository: { pullRequest: {
    state: "OPEN", mergeable: "UNKNOWN",
    reviewThreads: page([
      { id: "mixed", isResolved: false, comments: page([select("draft-first", "PENDING")], "more") },
      { id: "draft-only", isResolved: false, comments: page([select("draft-only-comment", "PENDING")]) },
    ]),
    reviews: page([]), comments: page([comment("conversation")]),
  } } };
}
console.log(JSON.stringify({ data }));
`;
    writeFileSync(join(cwd, "gh"), `#!${process.execPath}\n${stub}`, { mode: 0o755 });
    vi.stubEnv("PATH", `${cwd}:${process.env.PATH}`);

    const facts = await new GhPullRequestClient().facts("https://github.com/owner/repo/pull/1", cwd);

    expect(facts.state, facts.state === "unreadable" ? facts.reason : undefined).toBe("open");
    expect(facts).toMatchObject({
      threads: [{ id: "mixed", comments: [{ id: "posted" }] }],
      comments: [{ id: "conversation" }],
    });
  } finally {
    vi.unstubAllEnvs();
    rmSync(cwd, { recursive: true, force: true });
  }
});
