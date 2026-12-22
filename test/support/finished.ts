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

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parsePlanDir } from "../../src/planning/format.js";
import { changeDir } from "../../src/planning/planner.js";
import { completeTask, startAttempt } from "../../src/run/tasks.js";
import { EventLog } from "../../src/trace/log.js";
import { approvePlan } from "../../src/verify/approval.js";
import type { PullRequestClient, PullRequestRequest } from "../../src/workspace/ship.js";
import { addBareRemote, put, sh } from "./git.js";
import { planFixture } from "./workspace.js";

// Interpolated so that this fixture's claims, which belong to the fixture's own plan, are not read as this file's.
export const TEST = `// scenario${":"} slugify-text/punctuation-and-case, slugify-text/surrounding-separators, truncate-by-words/text-longer-than-the-limit, truncate-by-words/invalid-limit
const test = require("node:test");
test("ok", () => {});
`;

/** A building run with every task done, tests on the branch, and optionally a remote. */
export async function finishedRun(opts: { remote?: boolean; files?: Record<string, string>; failing?: boolean; attempts?: number } = {}) {
  const f = await planFixture();
  await approvePlan(f.store, f.runId, f.ws, f.change, { approvedBy: "ayesh", commands: [{ name: "test", command: "node --test" }] });
  const bare = opts.remote ? await addBareRemote(f.ws.repo) : undefined;
  put(f.ws.path, "test/all.test.js", opts.failing ? TEST.replace("() => {}", "() => { throw new Error('red'); }") : TEST);
  for (const [p, c] of Object.entries(opts.files ?? {})) put(f.ws.path, p, c);
  await sh(f.ws.path, ["add", "-A"]);
  await sh(f.ws.path, ["commit", "-qm", "work"]);
  let run = f.run();
  for (const t of run.tasks) {
    for (let i = 0; i < (opts.attempts ?? 1); i++) run = startAttempt(run, t.id);
    run = completeTask(run, t.id);
  }
  f.store.save(run);
  const plan = parsePlanDir(changeDir(f.ws.path, f.change)).plan!;
  const mainBefore = bare ? await sh(bare, ["rev-parse", "main"]).catch(() => "") : "";
  const calls: PullRequestRequest[] = [];
  const client: PullRequestClient = { create: async (r) => (calls.push(r), "https://example.test/pr/1"), state: async () => ({ state: "open" }),
    facts: async () => ({ state: "open", mergeable: "mergeable", threads: [], reviews: [], comments: [] }),
    permission: async () => "write",
    reply: async () => undefined,
  };
  return { ...f, plan, bare, calls, client, mainBefore, log: new EventLog(join(mkdtempSync(join(tmpdir(), "alog-")), "e.jsonl"), f.runId, { factory: "0.0.0" }) };
}
