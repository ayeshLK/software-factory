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
import { main } from "../src/cli.js";
import { RunStore } from "../src/run/store.js";
import { readEvents } from "../src/trace/events.js";
import { runFiles } from "../src/trace/paths.js";
import { factoryDir } from "../src/workspace/git.js";
import { CONFIG, world } from "./support/e2e.js";

it("scenario: resume-without-a-prompt/ship-approval-reached-without-a-prompt — reaches the ship gate from shipping", async () => {
  const w = await world({ config: { ...CONFIG, policy: { low: "human", medium: "human", high: "human" } } });
  w.decisions.push(
    () => ({ approved: true, by: "Ada", at: "2026-01-01T00:00:00Z" }),
    () => { throw new Error("terminal disconnected"); },
  );
  expect(await main(["run", "add a slugify helper"], w.env())).toBe(1);
  const store = new RunStore(join(await factoryDir(w.repo), "runs"));
  const id = store.list()[0]!;
  expect(store.load(id)).toMatchObject({ state: "awaiting_human", resumeTo: "shipping" });
  store.resolveHuman(id);
  expect(store.load(id).state).toBe("shipping");

  const approvals = () => readEvents(runFiles(store, id).events).filter((event) => event.type === "approval");
  const before = approvals();
  w.clearOutput();
  expect(await main(["resume", id, "--no-prompt"], w.env({ terminal: true }))).toBe(0);
  expect(store.load(id)).toMatchObject({ state: "awaiting_human", resumeTo: "shipping" });
  expect(w.asked.map((request) => request.kind)).toEqual(["plan", "ship"]);
  expect(approvals()).toEqual(before);
  expect(w.prs).toHaveLength(0);
  expect(w.stdout()).toContain(`software-factory approve ${id}`);
});
