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

// The contract these tests set for the per-user watch list (design decision 1):
//
//   <factory home>/watch/runs/<any name>.json
//     One file per enrolled run, holding exactly { repo, runId }, where `repo` is the root of the run's repository.

import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { main } from "../src/cli.js";
import { RunStore } from "../src/run/store.js";
import { factoryDir } from "../src/workspace/git.js";
import { CONFIG, world, type World } from "./support/e2e.js";

/** What the watch list of a factory home holds, with repository paths resolved. */
function watchList(home: string): { repo: string; runId: string }[] {
  const dir = join(home, "watch", "runs");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .map((name) => JSON.parse(readFileSync(join(dir, name), "utf8")) as { repo: string; runId: string })
    .map((entry) => ({ ...entry, repo: realpathSync(entry.repo) }))
    .sort((a, b) => a.runId.localeCompare(b.runId));
}

/** Run a request to its opened pull request, with `home` as the user's factory directory. */
async function openPullRequest(w: World, home = w.home) {
  expect(await main(["run", "add a slugify helper"], w.env({ parentEnv: { SOFTWARE_FACTORY_HOME: home } }))).toBe(0);
  const store = new RunStore(join(await factoryDir(w.repo), "runs"));
  const runId = store.list().at(-1)!;
  expect(store.load(runId)).toMatchObject({ state: "done", pullRequestUrl: "https://example.test/pr/1" });
  return { repo: realpathSync(w.repo), runId };
}

const WATCH_COMMAND = /software-factory watch\b|`watch( --once)?`/;

describe("runs enrol when their pull request opens", () => {
  it("scenario: runs-enrol-when-their-pull-request-opens/enrolled-by-default - a configuration without a follow-up section enrols the run", async () => {
    expect(CONFIG).not.toHaveProperty("followUp");
    const w = await world();
    expect(watchList(w.home)).toEqual([]);

    const entry = await openPullRequest(w);

    expect(watchList(w.home)).toEqual([entry]);
  });

  it("scenario: runs-enrol-when-their-pull-request-opens/enrolled-by-default - runs of different repositories share one list and keep separate entries", async () => {
    const first = await world();
    const second = await world();

    const a = await openPullRequest(first);
    const b = await openPullRequest(second, first.home);

    expect(watchList(first.home)).toEqual([a, b].sort((x, y) => x.runId.localeCompare(y.runId)));
    expect(watchList(second.home)).toEqual([]);
  });

  it("scenario: runs-enrol-when-their-pull-request-opens/follow-up-disabled - a run with follow-up disabled is left out of the list", async () => {
    const enabled = await world();
    const disabled = await world({ config: { ...CONFIG, followUp: { enabled: false } } });
    const listed = await openPullRequest(enabled);
    expect(watchList(enabled.home)).toEqual([listed]); // the list works, so an absent run was left out on purpose

    await openPullRequest(disabled, enabled.home);

    expect(watchList(enabled.home)).toEqual([listed]);
    expect(disabled.stdout() + disabled.stderr()).not.toMatch(WATCH_COMMAND);
  });

  it("scenario: runs-enrol-when-their-pull-request-opens/reminder-to-start-the-watcher - with no watcher running, the output names the watch command", async () => {
    const w = await world();

    const entry = await openPullRequest(w);

    expect(watchList(w.home)).toEqual([entry]);
    expect(w.stdout() + w.stderr()).toMatch(WATCH_COMMAND);
  });
});
