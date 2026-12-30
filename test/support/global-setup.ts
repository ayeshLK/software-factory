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

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

let root: string | undefined;
let previous: [string, string | undefined][] = [];

/** Gives the run one temp folder, holding the tests' temporary files and their throwaway home and user data directories. */
export function setup(): void {
  previous = ["TMPDIR", "XDG_DATA_HOME", "XDG_CONFIG_HOME", "HOME"].map((key) => [key, process.env[key]]);
  root = mkdtempSync(join(tmpdir(), "software-factory-tests-"));
  // Workers, and the processes they start, inherit these.
  process.env.TMPDIR = root;
  process.env.XDG_DATA_HOME = mkdtempSync(join(root, "factory-data-"));
  // No test reads the real home: a developer's Git or factory settings must not change a result.
  process.env.HOME = mkdtempSync(join(root, "home-"));
  process.env.XDG_CONFIG_HOME = join(process.env.HOME, ".config");
}

export function teardown(): void {
  if (!root) return;
  // Put the environment back: watch mode runs setup again, and must not start inside a removed folder.
  for (const [key, value] of previous) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  if (process.env.SOFTWARE_FACTORY_KEEP_TEST_TMP === "1") {
    process.stdout.write(`Kept the test temp folder: ${root}\n`);
    return;
  }
  try {
    // A process that a test started may still be writing.
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  } catch (error) {
    process.stderr.write(`Warning: could not remove the test temp folder ${root}: ${String(error)}\n`);
  }
}
