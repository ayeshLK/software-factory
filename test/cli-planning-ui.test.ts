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
import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import { main } from "../src/cli.js";
import { RunStore } from "../src/run/store.js";
import { factoryDir } from "../src/workspace/git.js";
import { CONFIG, world, type World } from "./support/e2e.js";

const storeOf = async (w: World) => new RunStore(join(await factoryDir(w.repo), "runs"));
const lastRun = async (w: World) => (await storeOf(w)).list().at(-1)!;
const planningConfig = (planning: Record<string, unknown>) => ({ ...CONFIG, planning });

/** Claude that can plan three ways; records which one was used. The chat reads "/done" from stdin. */
function harness(w: World) {
  const modes: string[] = [];
  const base = w.env();
  const claude = base.adapters!.claude;
  type Req = Parameters<typeof claude.run>[0];
  const adapters = {
    ...base.adapters!,
    claude: {
      ...claude,
      run: async (req: Req) => {
        if (req.role === "planner") modes.push("headless");
        return claude.run(req);
      },
      runInteractive: async (req: Req) => {
        modes.push("native");
        return claude.run(req);
      },
      chatTurn: async (req: Req, onText: (t: string) => void) => {
        modes.push("chat");
        onText("Plan is ready.");
        return claude.run(req);
      },
    },
  };
  return {
    modes,
    env: () => ({ ...w.env({ adapters }), terminal: true, stdin: Readable.from(["/done\n"]) }),
  };
}

describe("planning UI selection in the CLI", () => {
  it("scenario: planning-ui-selection/default-ui", async () => {
    const w = await world();
    const h = harness(w);
    expect(await main(["run", "add a slugify helper"], h.env())).toBe(0);
    expect(h.modes).toEqual(["chat"]);
  });

  it("scenario: planning-ui-selection/native-by-configuration", async () => {
    const w = await world({ config: planningConfig({ ui: "native" }) });
    const h = harness(w);
    expect(await main(["run", "add a slugify helper"], h.env())).toBe(0);
    expect(h.modes).toEqual(["native"]);
  });

  it("scenario: planning-ui-selection/flag-overrides-configuration", async () => {
    const w = await world({ config: planningConfig({ ui: "native" }) });
    const h = harness(w);
    expect(await main(["run", "add a slugify helper", "--planning-ui", "chat"], h.env())).toBe(0);
    expect(h.modes).toEqual(["chat"]);
  });

  it("scenario: planning-ui-selection/flag-overrides-configuration (native flag over chat config)", async () => {
    const w = await world({ config: planningConfig({ ui: "chat" }) });
    const h = harness(w);
    expect(await main(["run", "add a slugify helper", "--planning-ui", "native"], h.env())).toBe(0);
    expect(h.modes).toEqual(["native"]);
  });

  it("scenario: planning-ui-selection/invalid-flag-value", async () => {
    const w = await world();
    const h = harness(w);
    expect(await main(["run", "add a slugify helper", "--planning-ui", "fancy"], h.env())).toBe(2);
    expect(w.stderr()).toContain("--planning-ui");
    expect(h.modes).toEqual([]);
    expect((await storeOf(w)).list()).toEqual([]);
  });

  it("scenario: planning-ui-selection/headless-unaffected", async () => {
    const w = await world();
    const h = harness(w);
    expect(await main(["run", "add a slugify helper", "--headless", "--planning-ui", "chat"], h.env())).toBe(0);
    expect(h.modes).toEqual(["headless"]);
  });

  it("scenario: planning-ui-selection/flag-overrides-configuration (stored for re-planning)", async () => {
    const w = await world();
    const first = harness(w);
    w.decisions.push(() => ({ approved: false, by: "ayesh", at: "t", comment: "split it" }));
    expect(await main(["run", "add a slugify helper", "--planning-ui", "native"], first.env())).toBe(0);
    expect(first.modes).toEqual(["native"]);
    const id = await lastRun(w);
    const again = harness(w);
    expect(await main(["resume", id], again.env())).toBe(0);
    expect(again.modes).toEqual(["native"]);
  });

  it("scenario: planning-ui-selection/default-ui (help text documents the flag)", async () => {
    const w = await world();
    await main(["--help"], w.env());
    expect(w.stdout()).toContain("--planning-ui");
  });
});
