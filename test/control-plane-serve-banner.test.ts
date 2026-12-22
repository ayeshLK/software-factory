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

import { describe, expect, it } from "vitest";
import { COMMANDS, main } from "../src/cli.js";
import { world } from "./support/e2e.js";

describe("serve banner", () => {
  it("scenario: decision-endpoints/approve-continues-the-run serve no longer claims to be read-only", async () => {
    const w = await world({ withConfig: false });
    const done = main(["serve", "--port", "0"], w.env());
    for (let i = 0; i < 200 && !/#token=/.test(w.stdout()); i++) await new Promise((r) => setTimeout(r, 25));
    process.emit("SIGINT");
    await done;
    const out = w.stdout();
    expect(out).toMatch(/#token=/);
    expect(out).not.toMatch(/read-only/i);
    expect(out).not.toContain("Use the CLI to approve or reject runs");
    expect(out).toMatch(/approve/i);
    expect(out).toMatch(/reject/i);
    expect(COMMANDS.find((c) => c.name === "serve")!.summary).not.toMatch(/read-only/i);
  });
});
