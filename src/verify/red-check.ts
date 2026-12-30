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

import { existsSync } from "node:fs";
import { join } from "node:path";
import type { PinnedCommand } from "../schemas/run.js";
import { readClaims } from "./traceability.js";

/** Where a red check command takes the test file it is run for. */
export const TEST_FILES = "{testFiles}";

/**
 * A name the shell reads as one plain word wherever the placeholder sits, quoted or not. Agents choose file names, so
 * any other name is never put into a command.
 */
const PLAIN_PATH = /^[A-Za-z0-9_][A-Za-z0-9._/@+-]*$/;

/**
 * The files a red check command is run for: the given test files that exist and claim one of the task's scenarios, which
 * leaves out helpers and fixtures. Empty when there is none, or when a name is not plain, so that the caller runs the
 * full check instead.
 */
export function targetedTests(root: string, tests: readonly string[], covered: readonly string[] | undefined): string[] {
  const wanted = new Set(covered);
  const claiming = tests.filter((path) => existsSync(join(root, path))
    && [...readClaims(root, [path]).keys()].some((claim) => wanted.size === 0 || wanted.has(claim)));
  return claiming.every((path) => PLAIN_PATH.test(path)) ? claiming.sort() : [];
}

/** One command per file, because one run over several files cannot tell which of them failed. */
export function targetedCommands(command: PinnedCommand, files: readonly string[]): PinnedCommand[] {
  return files.map((file) => ({ name: `${command.name} ${file}`, command: command.command.replaceAll(TEST_FILES, () => file) }));
}
