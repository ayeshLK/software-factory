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

import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fixHeaders, hasHeader, missingHeaders } from "../scripts/license-headers.js";

function project(): string {
  const dir = mkdtempSync(join(tmpdir(), "lic-"));
  mkdirSync(join(dir, "src"));
  mkdirSync(join(dir, "node_modules"));
  writeFileSync(join(dir, "src", "a.ts"), "export const a = 1;\n");
  writeFileSync(join(dir, "src", "run.sh"), "#!/bin/sh\necho hi\n");
  writeFileSync(join(dir, "ci.yml"), "name: x\n");
  writeFileSync(join(dir, "data.json"), "{}\n");
  writeFileSync(join(dir, "node_modules", "dep.js"), "x\n");
  return dir;
}

describe("license headers", () => {
  it("fails for a file missing the header and passes after the fix", () => {
    const dir = project();
    expect(missingHeaders(dir).map((f) => f.slice(dir.length + 1))).toEqual(["ci.yml", join("src", "a.ts"), join("src", "run.sh")]);
    fixHeaders(dir, 2026);
    expect(missingHeaders(dir)).toEqual([]);
    expect(readFileSync(join(dir, "src", "a.ts"), "utf8").startsWith("// Copyright 2026 Ayesh Almeida\n//\n// Licensed under")).toBe(true);
  });

  it("keeps the shebang first and exempts json and excluded directories", () => {
    const dir = project();
    fixHeaders(dir, 2026);
    expect(readFileSync(join(dir, "src", "run.sh"), "utf8").startsWith("#!/bin/sh\n# Copyright 2026")).toBe(true);
    expect(readFileSync(join(dir, "data.json"), "utf8")).toBe("{}\n");
    expect(readFileSync(join(dir, "node_modules", "dep.js"), "utf8")).toBe("x\n");
  });

  it("never rewrites an existing year", () => {
    const dir = project();
    fixHeaders(dir, 2026);
    expect(fixHeaders(dir, 2031)).toEqual([]);
    expect(readFileSync(join(dir, "src", "a.ts"), "utf8")).toContain("Copyright 2026");
  });

  it("rejects a header with the wrong holder or altered text", () => {
    expect(hasHeader("// Copyright 2026 Someone Else\n", "//")).toBe(false);
    expect(hasHeader("// Copyright 2026 Ayesh Almeida\n// Licensed under MIT\n", "//")).toBe(false);
  });
});
