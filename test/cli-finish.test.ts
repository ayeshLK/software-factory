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

import { cpSync, existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import { main, type CliEnv } from "../src/cli.js";
import { RunStore } from "../src/run/store.js";
import { factoryDir } from "../src/workspace/git.js";
import { world } from "./support/e2e.js";
import { planFixture } from "./support/workspace.js";

async function doneRun() {
  const f = await planFixture();
  f.store.save({ ...f.run(), state: "done" });
  // The command reads the repository's own run store.
  const runs = join(await factoryDir(f.ws.repo), "runs");
  cpSync(f.store.dir(f.runId), new RunStore(runs).dir(f.runId), { recursive: true });
  const run = () => new RunStore(runs).load(f.runId);
  let out = "";
  let err = "";
  const env = (extra: Partial<CliEnv> = {}): CliEnv => ({
    cwd: f.ws.repo, stdout: { write: (s) => (out += s) }, stderr: { write: (s) => (err += s) }, stdin: Readable.from([]),
    parentEnv: { SOFTWARE_FACTORY_HOME: mkdtempSync(join(tmpdir(), "home-")) }, ...extra,
  });
  // The fixture leaves its plan uncommitted, so finishing it takes --discard.
  return { ...f, run, env, stdout: () => out, stderr: () => err };
}

describe("finish", () => {
  // scenario: finish-command/no-terminal-and-no-flag, finish-command/declined
  it("changes nothing without a yes", async () => {
    const f = await doneRun();
    expect(await main(["finish", f.runId, "--discard"], f.env())).toBe(1);
    expect(f.stderr()).toContain("--yes");
    expect(await main(["finish", f.runId, "--discard"], f.env({ terminal: true, stdin: Readable.from(["no\n"]) }))).toBe(0);
    expect(existsSync(f.ws.path)).toBe(true);
    expect(f.run().finished).toBeUndefined();
  });

  // scenario: finish-command/confirmed, an-interrupted-finish-can-be-completed/already-finished
  // scenario: history-still-readable-after-finishing/status-of-a-finished-run, history-still-readable-after-finishing/status-list
  it("finishes on y and shows the run as finished", async () => {
    const f = await doneRun();
    expect(await main(["finish", f.runId, "--discard"], f.env({ terminal: true, stdin: Readable.from(["y\n"]) }))).toBe(0);
    const [beforeTheQuestion, afterTheQuestion] = f.stdout().split("[y/N]");
    expect(afterTheQuestion).toBeDefined();
    expect(beforeTheQuestion).toContain(f.ws.path);
    expect(beforeTheQuestion).toContain(`branch factory/${f.runId}`);
    expect(existsSync(f.ws.path)).toBe(false);
    expect(await main(["finish", f.runId], f.env())).toBe(0);
    expect(f.stdout()).toContain("already finished");
    expect(await main(["status", f.runId], f.env())).toBe(0);
    expect(f.stdout()).toContain(`refs/factory/finished/${f.runId}`);
    expect(await main(["status"], f.env())).toBe(0);
    expect(f.stdout()).toContain("tasks  finished  ");
  });

  // scenario: history-still-readable-after-finishing/report-and-export
  it("keeps report, export and archive-plan working", async () => {
    const w = await world();
    expect(await main(["run", "add a slugify helper"], w.env())).toBe(0);
    w.prState = () => ({ state: "merged" });
    const runs = new RunStore(join(await factoryDir(w.repo), "runs"));
    const id = runs.list()[0]!;
    expect(await main(["finish", id, "--yes"], w.env())).toBe(0);
    expect(await main(["report", id], w.env())).toBe(0);
    const bundle = mkdtempSync(join(tmpdir(), "bundle-"));
    expect(await main(["export", id, "--out", bundle], w.env())).toBe(0);
    expect(readFileSync(join(bundle, "run.json"), "utf8")).toContain("completedAt");
    expect(await main(["archive-plan", id], w.env())).toBe(0);
  });
});
