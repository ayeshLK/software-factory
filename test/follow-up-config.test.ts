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

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { main } from "../src/cli.js";
import { RunStore } from "../src/run/store.js";
import { runFiles } from "../src/trace/paths.js";
import { factoryDir } from "../src/workspace/git.js";
import { CONFIG, world } from "./support/e2e.js";

describe("follow-up settings at the plan gate", () => {
  it("lists a loosened follow-up setting and records it in the trace // scenario: follow-up-settings-are-configurable/project-loosens-a-follow-up-setting", async () => {
    const w = await world({ config: { followUp: { comments: "everyone" } } });
    writeFileSync(join(w.home, "config.json"), JSON.stringify({ ...CONFIG, followUp: { comments: "trusted" } }));
    expect(await main(["run", "add a slugify helper"], w.env())).toBe(0);
    const plan = w.asked[0]!;
    expect(plan.kind).toBe("plan");
    expect(plan.summary).toContain("This project's configuration is less strict than yours:");
    expect(plan.summary).toContain("followUp.comments");

    const store = new RunStore(join(await factoryDir(w.repo), "runs"));
    const events = readFileSync(runFiles(store, store.list().at(-1)!).events, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l) as { type: string; data?: Record<string, unknown> });
    const recorded = events.find((e) => e.type === "config.loosened");
    expect(String(recorded?.data?.settings)).toContain("followUp.comments");
  });
});
