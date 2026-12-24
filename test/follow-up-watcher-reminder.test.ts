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

import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { main } from "../src/cli.js";
import { world } from "./support/e2e.js";

it("scenario: runs-enrol-when-their-pull-request-opens/reminder-to-start-the-watcher - an active watcher needs no reminder", async () => {
  const w = await world();
  const watch = join(w.home, "watch");
  mkdirSync(watch);
  writeFileSync(join(watch, "watcher.lock"), JSON.stringify({ pid: process.pid, heartbeat: Date.now() }));

  expect(await main(["run", "add a slugify helper"], w.env())).toBe(0);

  expect(readdirSync(join(watch, "runs"))).toHaveLength(1);
  expect(w.stdout() + w.stderr()).not.toContain("software-factory watch");
});
