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
import { CONFIG, world, type World } from "./support/e2e.js";

const storeOf = async (w: World) => new RunStore(join(await factoryDir(w.repo), "runs"));
const lastRun = async (w: World) => (await storeOf(w)).list().at(-1)!;
const eventsOf = async (w: World, id: string) =>
  readFileSync(runFiles(await storeOf(w), id).events, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as { type: string; data?: Record<string, unknown> });

/** The world's harnesses, with a Claude that can also run an interactive session and records which mode planned. */
function withInteractive(w: World, terminal: boolean | undefined) {
  const modes: string[] = [];
  const base = w.env();
  const claude = base.adapters!.claude;
  const adapters = {
    ...base.adapters!,
    claude: {
      ...claude,
      run: async (req: Parameters<typeof claude.run>[0]) => {
        if (req.role === "planner") modes.push("headless");
        return claude.run(req);
      },
      runInteractive: async (req: Parameters<typeof claude.run>[0]) => {
        modes.push("interactive");
        return claude.run(req);
      },
    },
  };
  return { modes, env: () => ({ ...w.env({ adapters }), ...(terminal === undefined ? {} : { terminal }) }) };
}
const planningConfig = (mode: string) => ({ ...CONFIG, planning: { mode } });

describe("conversational planning by default", () => {
  it("scenario: conversational-planning-by-default/default-with-a-terminal", async () => {
    const w = await world();
    const h = withInteractive(w, true);
    expect(await main(["run", "add a slugify helper"], h.env())).toBe(0);
    expect(h.modes).toEqual(["interactive"]);
    expect((await storeOf(w)).load(await lastRun(w))).toMatchObject({ planningMode: "interactive" });
  });

  it("scenario: conversational-planning-by-default/headless-flag", async () => {
    const w = await world();
    const h = withInteractive(w, true);
    expect(await main(["run", "add a slugify helper", "--headless"], h.env())).toBe(0);
    expect(h.modes).toEqual(["headless"]);
    expect((await storeOf(w)).load(await lastRun(w))).toMatchObject({ planningMode: "headless" });
  });

  it("scenario: conversational-planning-by-default/headless-by-configuration", async () => {
    const w = await world({ config: planningConfig("headless") });
    const h = withInteractive(w, true);
    expect(await main(["run", "add a slugify helper"], h.env())).toBe(0);
    expect(h.modes).toEqual(["headless"]);
    expect((await storeOf(w)).load(await lastRun(w))).toMatchObject({ planningMode: "headless" });
    // Without the setting the same terminal plans conversationally: the configuration is what chose headless.
    writeFileSync(join(w.repo, ".software-factory/config.json"), JSON.stringify(CONFIG));
    h.modes.length = 0;
    expect(await main(["run", "add a slugify helper again"], h.env())).toBe(0);
    expect(h.modes).toEqual(["interactive"]);
  });

  it("scenario: conversational-planning-by-default/flag-overrides-configuration", async () => {
    const w = await world({ config: planningConfig("headless") });
    const h = withInteractive(w, true);
    expect(await main(["run", "add a slugify helper", "--interactive"], h.env())).toBe(0);
    expect(h.modes).toEqual(["interactive"]);
    expect((await storeOf(w)).load(await lastRun(w))).toMatchObject({ planningMode: "interactive" });
    // And the flag wins the other way round too.
    writeFileSync(join(w.repo, ".software-factory/config.json"), JSON.stringify(planningConfig("interactive")));
    h.modes.length = 0;
    expect(await main(["run", "add a slugify helper again", "--headless"], h.env())).toBe(0);
    expect(h.modes).toEqual(["headless"]);
  });

  it("scenario: conversational-planning-by-default/conflicting-flags", async () => {
    const w = await world();
    const h = withInteractive(w, true);
    expect(await main(["run", "add a slugify helper", "--interactive", "--headless"], h.env())).toBe(2);
    expect(h.modes).toEqual([]);
    expect((await storeOf(w)).list()).toEqual([]);
  });

  it("scenario: conversational-planning-by-default/invalid-configured-mode", async () => {
    const w = await world({ config: planningConfig("chatty") });
    const h = withInteractive(w, true);
    const code = await main(["run", "add a slugify helper"], h.env());
    expect(code).not.toBe(0);
    expect(w.stderr()).toContain("planning.mode");
    expect(h.modes).toEqual([]);
    // A valid value takes effect: interactive is the configured mode with a terminal.
    writeFileSync(join(w.repo, ".software-factory/config.json"), JSON.stringify(planningConfig("interactive")));
    expect(await main(["run", "add a slugify helper"], h.env())).toBe(0);
    expect(h.modes).toEqual(["interactive"]);
  });
});

describe("headless fallback without a terminal", () => {
  it("scenario: headless-fallback-without-a-terminal/no-terminal-default-mode", async () => {
    const w = await world();
    const h = withInteractive(w, false);
    expect(await main(["run", "add a slugify helper"], h.env())).toBe(0);
    expect(h.modes).toEqual(["headless"]);
    expect(w.stdout().toLowerCase()).toContain("no terminal");
    const id = await lastRun(w);
    expect((await storeOf(w)).load(id)).toMatchObject({ planningMode: "headless" });
    const ev = (await eventsOf(w, id)).find((e) => e.type === "plan.mode");
    expect(ev?.data).toMatchObject({ requested: "interactive", used: "headless", reason: "no-terminal" });
  });

  it("scenario: headless-fallback-without-a-terminal/no-terminal-interactive-forced", async () => {
    const w = await world();
    const h = withInteractive(w, false);
    expect(await main(["run", "add a slugify helper", "--interactive"], h.env())).toBe(2);
    expect(w.stderr()).toContain("--headless");
    expect(h.modes).toEqual([]);
    expect((await storeOf(w)).list()).toEqual([]);
  });

  it("scenario: headless-fallback-without-a-terminal/re-planning-without-a-terminal", async () => {
    const w = await world();
    const withTerminal = withInteractive(w, true);
    w.decisions.push(() => ({ approved: false, by: "ayesh", at: "t", comment: "too broad, split it" }));
    expect(await main(["run", "add a slugify helper"], withTerminal.env())).toBe(0);
    const id = await lastRun(w);
    expect((await storeOf(w)).load(id)).toMatchObject({ state: "planning", planningMode: "interactive" });
    expect(withTerminal.modes).toEqual(["interactive"]);

    w.clearOutput();
    const without = withInteractive(w, false);
    expect(await main(["resume", id], without.env())).toBe(0);
    expect(without.modes).toEqual(["headless"]);
    expect(w.stdout().toLowerCase()).toContain("no terminal");
    const ev = (await eventsOf(w, id)).filter((e) => e.type === "plan.mode").at(-1);
    expect(ev?.data).toMatchObject({ requested: "interactive", used: "headless", reason: "no-terminal" });
  });
});
