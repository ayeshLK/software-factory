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

function section(): string {
  const doc = readFileSync("docs/control-plane.md", "utf8");
  const start = doc.indexOf("## What the dashboard shows");
  expect(start).toBeGreaterThanOrEqual(0);
  const rest = doc.slice(start + 3);
  const next = rest.search(/\n## /);
  return next < 0 ? rest : rest.slice(0, next);
}

describe("docs/control-plane.md: What the dashboard shows", () => {
  it("names the seven board columns in lifecycle order // scenario: board-columns-by-run-state/columns-in-lifecycle-order", () => {
    const text = section();
    let at = -1;
    for (const name of ["Planning", "Plan approval", "Building", "Needs you", "Shipping", "Done", "Failed"]) {
      const i = text.indexOf(name, at + 1);
      expect(i, `column ${name} in order`).toBeGreaterThan(at);
      at = i;
    }
  });

  it("describes cards, filter, summary strip, detail panel and copy buttons // scenario: board-columns-by-run-state/columns-in-lifecycle-order", () => {
    const text = section();
    expect(text).toMatch(/card/i);
    expect(text).toMatch(/filter/i);
    expect(text).toMatch(/summary/i);
    expect(text).toMatch(/panel/i);
    expect(text).toMatch(/copy/i);
    expect(text).toContain("/api/report");
  });

  it("keeps the read-only note and the CLI decision commands // scenario: read-only-control-plane/dashboard-points-to-the-cli-for-decisions", () => {
    const doc = readFileSync("docs/control-plane.md", "utf8");
    expect(doc).toMatch(/read-only/i);
    expect(doc).toContain("software-factory approve");
    expect(doc).toContain("software-factory reject");
    expect(section()).toMatch(/Needs you/);
  });
});
