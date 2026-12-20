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

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Built-in assets (prompt files) ship next to the code. All reads go through here so a single-binary build can
// swap this module for one that reads embedded copies.
const ASSET_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "assets");

export function readAsset(rel: string): string {
  return readFileSync(join(ASSET_ROOT, rel), "utf8");
}

export function listAssets(dir: string): string[] {
  return readdirSync(join(ASSET_ROOT, dir)).sort();
}
