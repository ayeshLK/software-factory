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

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { mergeLayers, parseConfig } from "../src/config/load.js";

const base = {
  roles: {
    planner: { harness: "claude", model: "p" },
    coder: { harness: "codex", model: "c" },
    reviewer: { harness: "claude", model: "r" },
  },
  policy: { low: "auto", medium: "human", high: "human_plus_reviewer" },
};

describe("planning configuration section", () => {
  it("defaults planning.mode to interactive // scenario: conversational-planning-by-default/default-with-a-terminal", () => {
    const config = parseConfig(base) as unknown as { planning: { mode: string } };
    expect(config.planning.mode).toBe("interactive");
  });

  it("accepts headless // scenario: conversational-planning-by-default/headless-by-configuration", () => {
    const config = parseConfig({ ...base, planning: { mode: "headless" } }) as unknown as { planning: { mode: string } };
    expect(config.planning.mode).toBe("headless");
  });

  it("accepts interactive explicitly // scenario: conversational-planning-by-default/flag-overrides-configuration", () => {
    const config = parseConfig({ ...base, planning: { mode: "interactive" } }) as unknown as { planning: { mode: string } };
    expect(config.planning.mode).toBe("interactive");
  });

  it("rejects an invalid mode and names planning.mode // scenario: conversational-planning-by-default/invalid-configured-mode", () => {
    let message = "";
    try {
      parseConfig({ ...base, planning: { mode: "chatty" } });
    } catch (e) {
      message = e instanceof Error ? `${e.message} ${((e as { problems?: string[] }).problems ?? []).join(" ")}` : String(e);
    }
    expect(message).toContain("planning.mode");
  });

  it("merges planning by section across layers // scenario: conversational-planning-by-default/headless-by-configuration", () => {
    const merged = parseConfig(mergeLayers({ ...base, planning: { mode: "interactive" } }, { planning: { mode: "headless" } })) as unknown as {
      planning: { mode: string };
    };
    expect(merged.planning.mode).toBe("headless");
  });

  it("documents planning.mode in the configuration reference // scenario: conversational-planning-by-default/invalid-configured-mode", () => {
    const doc = readFileSync("docs/configuration.md", "utf8");
    expect(doc).toContain("planning");
    expect(doc).toMatch(/planning\.mode|"mode"/);
    expect(doc).toContain("headless");
  });
});
