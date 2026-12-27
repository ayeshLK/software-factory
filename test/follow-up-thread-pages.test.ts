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

// scenario: whose-comments-a-round-considers/everyone-when-configured
it("reads later comment pages from the thread they belong to", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "gh-thread-pages-"));
  try {
    const stub = `
const { readFileSync } = require("node:fs");
const { query, variables } = JSON.parse(readFileSync(0, "utf8"));
const page = (nodes, cursor = null) => ({ nodes, pageInfo: { hasNextPage: cursor !== null, endCursor: cursor } });
const comment = (id) => ({
  id, author: { login: "reviewer", __typename: "User" }, body: id,
  createdAt: "2026-01-01T00:00:00Z", url: "https://github.com/owner/repo/pull/1#" + id,
});
let data;
if (query.includes("node(id:")) {
  if (variables.id !== "thread-1" || variables.cursor !== "next-reply") process.exit(2);
  data = { node: { comments: page([comment("reply-2")]) } };
} else {
  data = { repository: { pullRequest: {
    state: "OPEN", mergeable: "UNKNOWN",
    reviewThreads: page([
      { id: "thread-1", isResolved: false, comments: page([comment("reply-1")], "next-reply") },
      { id: "thread-2", isResolved: true, comments: page([comment("reply-3")]) },
    ]),
    reviews: page([]), comments: page([]),
  } } };
}
console.log(JSON.stringify({ data }));
`;
    writeFileSync(join(cwd, "gh"), `#!${process.execPath}\n${stub}`, { mode: 0o755 });
    vi.stubEnv("PATH", `${cwd}:${process.env.PATH}`);
    const facts = await new GhPullRequestClient().facts("https://github.com/owner/repo/pull/1", cwd);
    expect(facts).toMatchObject({
      state: "open",
      threads: [
        { id: "thread-1", comments: [{ id: "reply-1" }, { id: "reply-2" }] },
        { id: "thread-2", comments: [{ id: "reply-3" }] },
      ],
    });
  } finally {
    vi.unstubAllEnvs();
    rmSync(cwd, { recursive: true, force: true });
  }
});
