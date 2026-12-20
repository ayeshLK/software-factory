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

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCommand } from "../src/platform/index.js";

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? sourceFiles(p) : p.endsWith(".ts") ? [p] : [];
  });
}

describe("platform.runCommand", () => {
  it("captures stdout, stderr and exit code", async () => {
    const r = await runCommand(process.execPath, ["-e", "console.log('out'); console.error('err'); process.exit(3)"]);
    expect(r.stdout.trim()).toBe("out");
    expect(r.stderr.trim()).toBe("err");
    expect(r.code).toBe(3);
    expect(r.timedOut).toBe(false);
  });

  it("passes input on stdin", async () => {
    const r = await runCommand(process.execPath, ["-e", "process.stdin.pipe(process.stdout)"], { input: "hello" });
    expect(r.stdout).toBe("hello");
  });

  it("kills a command that exceeds the timeout", async () => {
    const r = await runCommand(process.execPath, ["-e", "setTimeout(() => {}, 10000)"], { timeoutMs: 200 });
    expect(r.timedOut).toBe(true);
  });
});

describe("platform.runCommand timeouts", () => {
  it("returns promptly and kills the whole process tree, not just the shell", async () => {
    const started = Date.now();
    const r = await runCommand("sh", ["-c", "sleep 30 & sleep 30"], { timeoutMs: 300 });
    expect(r.timedOut).toBe(true);
    expect(Date.now() - started).toBeLessThan(5000);
  });
});

describe("runtime API isolation", () => {
  it("only src/platform imports child_process or uses file watching", () => {
    const offenders = sourceFiles("src")
      .filter((f) => !f.startsWith(join("src", "platform")))
      .filter((f) => /child_process|\bwatchFile\b|\bfs\.watch\b|from "node:fs"[^\n]*\bwatch\b/.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });
});
