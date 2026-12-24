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

import { join } from "node:path";
import { expect, it } from "vitest";
import { RunStore } from "../src/run/store.js";
import { enrolRun } from "../src/watch/registry.js";
import { watchRuns } from "../src/watch/watcher.js";
import { factoryDir } from "../src/workspace/git.js";
import { CONFIG, world } from "./support/e2e.js";

it("scenario: one-watcher-follows-runs-in-every-repository/runs-in-two-repositories, checking-a-pull-request-uses-no-agent/mergeability-not-known-yet", async () => {
  const fast = await world({ config: { ...CONFIG, followUp: { pollMinutes: 1 } } });
  const slow = await world({ config: { ...CONFIG, followUp: { pollMinutes: 2 } } });
  const start = Date.parse("2026-01-01T00:00:00Z");
  let minute = 0;
  const clock = () => new Date(start + minute * 60_000);
  for (const { repo } of [fast, slow]) {
    const store = new RunStore(join(await factoryDir(repo), "runs"), clock);
    const run = store.create("enrolled", []);
    store.save({ ...run, state: "done", pullRequestUrl: "https://example.test/pull/1" });
    enrolRun(fast.home, repo, run.id);
  }

  const stop = new AbortController();
  const checks = new Map<string, number[]>();
  const { adapters, channel, prClient } = fast.env();
  const errors: string[] = [];
  await watchRuns({
    home: fast.home, env: { SOFTWARE_FACTORY_HOME: fast.home }, once: false, signal: stop.signal, clock,
    out: () => {}, report: (message) => errors.push(message),
    waitForTick: async () => { if (++minute === 3) stop.abort(); },
    deps: {
      adapters: adapters!, channel: channel!,
      prClient: {
        ...prClient!,
        facts: async (_url, repo) => {
          checks.set(repo, [...(checks.get(repo) ?? []), minute]);
          return { state: "open", mergeable: "unknown", threads: [], reviews: [], comments: [] };
        },
      },
    },
  });

  expect(errors).toEqual([]);
  expect(checks.get(fast.repo)).toEqual([0, 1, 2]);
  expect(checks.get(slow.repo)).toEqual([0, 2]);
  expect(fast.calls).toMatchObject({ planner: [], verify: 0, code: 0, review: 0, publish: 0 });
});
