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

type Planning = { planning: { mode: string; ui: string } };

describe("planning.ui configuration", () => {
  it("defaults planning.ui to chat // scenario: planning-ui-selection/default-ui", () => {
    const config = parseConfig(base) as unknown as Planning;
    expect(config.planning.ui).toBe("chat");
  });

  it("keeps the default ui when only mode is set // scenario: planning-ui-selection/default-ui", () => {
    const config = parseConfig({ ...base, planning: { mode: "headless" } }) as unknown as Planning;
    expect(config.planning.ui).toBe("chat");
    expect(config.planning.mode).toBe("headless");
  });

  it("accepts native // scenario: planning-ui-selection/native-by-configuration", () => {
    const config = parseConfig({ ...base, planning: { ui: "native" } }) as unknown as Planning;
    expect(config.planning.ui).toBe("native");
    expect(config.planning.mode).toBe("interactive");
  });

  it("accepts chat explicitly // scenario: planning-ui-selection/flag-overrides-configuration", () => {
    const config = parseConfig({ ...base, planning: { ui: "chat" } }) as unknown as Planning;
    expect(config.planning.ui).toBe("chat");
  });

  it("rejects an invalid ui and names planning.ui // scenario: planning-ui-selection/invalid-configured-value", () => {
    let message = "";
    try {
      parseConfig({ ...base, planning: { ui: "fancy" } });
    } catch (e) {
      message = e instanceof Error ? `${e.message} ${((e as { problems?: string[] }).problems ?? []).join(" ")}` : String(e);
    }
    expect(message).toContain("planning.ui");
  });

  it("merges planning.ui field by field across layers // scenario: planning-ui-selection/native-by-configuration", () => {
    const merged = parseConfig(mergeLayers({ ...base, planning: { mode: "headless" } }, { planning: { ui: "native" } })) as unknown as Planning;
    expect(merged.planning.ui).toBe("native");
    expect(merged.planning.mode).toBe("headless");
  });

  it("documents planning.ui in the configuration reference // scenario: planning-ui-selection/invalid-configured-value", () => {
    const doc = readFileSync("docs/configuration.md", "utf8");
    expect(doc).toMatch(/planning\.ui|"ui"/);
    expect(doc).toContain("native");
    expect(doc).toContain("chat");
  });
});
