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


import { randomBytes } from "node:crypto";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * A test file that passes until `breakIt()` is called, so a run's own checks stay green while it builds and the final
 * checks, which run later, fail. The name is hex, so it needs no quoting in the generated source.
 */
export function breakableTest() {
  const name = `sf-flag-${randomBytes(8).toString("hex")}`;
  const path = join(tmpdir(), name);
  const source = `require("node:test")("flag", () => { require("node:assert").ok(!require("node:fs").existsSync(require("node:path").join(require("node:os").tmpdir(), "${name}"))); });\n`;
  return { source, breakIt: () => writeFileSync(path, ""), cleanup: () => rmSync(path, { force: true }) };
}

/** A test file that counts its own runs in a file and fails every run after the first `passes` ones. */
export function countedTest(passes: number) {
  const name = `sf-count-${randomBytes(8).toString("hex")}`;
  const path = join(tmpdir(), name);
  const source = [
    `const fs = require("node:fs"), p = require("node:path").join(require("node:os").tmpdir(), "${name}");`,
    `const n = (fs.existsSync(p) ? fs.readFileSync(p, "utf8").length : 0) + 1;`,
    `fs.appendFileSync(p, "x");`,
    `require("node:test")("counted", () => { require("node:assert").ok(n <= ${passes}); });`,
    "",
  ].join("\n");
  return { source, runs: () => { try { return readFileSync(path, "utf8").length; } catch { return 0; } }, cleanup: () => rmSync(path, { force: true }) };
}
