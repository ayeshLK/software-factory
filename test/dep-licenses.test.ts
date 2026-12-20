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

import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkLicenses, isAllowed } from "../scripts/check-dep-licenses.js";

function fixture(pkgs: Record<string, unknown>): string {
  const nm = join(mkdtempSync(join(tmpdir(), "dep-")), "node_modules");
  for (const [name, license] of Object.entries(pkgs)) {
    const dir = join(nm, name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name, license }));
  }
  return nm;
}

describe("dependency license check", () => {
  it("passes compatible licenses", () => {
    expect(checkLicenses(fixture({ a: "MIT", b: "Apache-2.0", c: "(MIT OR GPL-3.0)" }))).toEqual([]);
  });

  it("fails a fixture dependency with an incompatible license", () => {
    const bad = checkLicenses(fixture({ ok: "MIT", gpl: "GPL-3.0-only", none: undefined }));
    expect(bad.map((v) => v.name).sort()).toEqual(["gpl", "none"]);
  });

  it("allows MPL-2.0 only for dev tooling", () => {
    const nm = fixture({ tool: "MPL-2.0" });
    expect(checkLicenses(nm, new Set())).toEqual([]);
    expect(checkLicenses(nm, new Set(["tool"])).map((v) => v.name)).toEqual(["tool"]);
  });

  it("evaluates AND and OR expressions", () => {
    expect(isAllowed("MIT AND GPL-3.0")).toBe(false);
    expect(isAllowed("GPL-3.0 OR ISC")).toBe(true);
  });
});
