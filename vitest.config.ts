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

import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Tests start real git and node processes; the 5 second default is too tight when the whole suite runs in parallel.
// The global setup gives each run one temp folder, with a throwaway user data directory (where worktrees go) so tests
// never touch the real one. Removing the folder can take longer than the default teardown timeout.
export default defineConfig({
  test: {
    testTimeout: 60_000,
    hookTimeout: 60_000,
    teardownTimeout: 60_000,
    globalSetup: [fileURLToPath(new URL("./test/support/global-setup.ts", import.meta.url))],
  },
});
