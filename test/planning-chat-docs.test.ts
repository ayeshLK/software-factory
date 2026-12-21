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

describe("planning chat documentation", () => {
  const readme = readFileSync("README.md", "utf8");
  const firstRun = readFileSync("docs/first-run.md", "utf8");

  it("README describes the in-CLI chat, /done, Ctrl-D and --planning-ui // scenario: planning-ui-selection/default-ui, planning-ui-selection/flag-overrides-configuration, ending-the-planning-chat/done-with-a-valid-plan, ending-the-planning-chat/end-of-input-treated-as-done", () => {
    expect(readme).toContain("/done");
    expect(readme).toContain("--planning-ui");
    expect(readme).toContain("planning.ui");
    expect(readme).toMatch(/--planning-ui chat\|native|--planning-ui native/);
    expect(readme).toMatch(/Ctrl-D/i);
  });

  it("README command table row for run lists --planning-ui // scenario: planning-ui-selection/flag-overrides-configuration", () => {
    const row = readme.split("\n").find((l) => l.startsWith("|") && l.includes("`run "));
    expect(row).toBeDefined();
    expect(row).toContain("--planning-ui");
  });

  it("docs/first-run.md describes the chat, /done and the native alternative // scenario: planning-ui-selection/native-by-configuration, ending-the-planning-chat/done-with-a-valid-plan", () => {
    expect(firstRun).toContain("/done");
    expect(firstRun).toContain("--planning-ui native");
    expect(firstRun).toMatch(/chat/i);
  });
});
