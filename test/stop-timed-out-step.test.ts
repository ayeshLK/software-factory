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

import { chmodSync, existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ClaudeAdapter } from "../src/harness/claude.js";
import { CodexAdapter } from "../src/harness/codex.js";
import type { StepRequest } from "../src/harness/types.js";
import { runCommand } from "../src/platform/index.js";

const PARENT = { PATH: process.env.PATH, HOME: "/home/x" };
const scratch = (): string => realpathSync(mkdtempSync(join(tmpdir(), "stop-step-")));
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const quote = (text: string): string => JSON.stringify(text);

/** Whether a process is still running. `ps -o stat=` works on Linux and macOS alike; a zombie has already exited. */
async function isRunning(pid: number): Promise<boolean> {
  const r = await runCommand("ps", ["-o", "stat=", "-p", String(pid)]);
  const stat = r.stdout.trim();
  return stat !== "" && !stat.startsWith("Z");
}

/**
 * An agent stub that cleans up when a step gets SIGTERM: 200 ms later it writes the marker, prints what a successful
 * step prints and exits 0, so only the time limit makes the step fail. It answers `--version` at once, as the
 * harness probes it first. It does not read its input.
 */
function cleanupStub(name: string, marker: string): string {
  const file = join(scratch(), name);
  const success = JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "done" });
  writeFileSync(file, `#!${process.execPath}
if (process.argv.includes("--version")) { console.log("1.0.0"); process.exit(0); }
process.on("SIGTERM", () => {
  setTimeout(() => {
    require("fs").writeFileSync(${quote(marker)}, "cleaned up");
    process.stdout.write(${quote(success)}, () => process.exit(0));
  }, 200);
});
setInterval(() => {}, 1000);
`);
  chmodSync(file, 0o755);
  return file;
}

/** A step request with a 1.5 second limit, long enough for the stub to install its SIGTERM handler first. */
const step = (over: Partial<StepRequest> = {}): StepRequest => ({
  role: "coder", prompt: "do the thing", system: "You are the coder.", cwd: scratch(), model: "m1", privilege: "workspace-write", timeoutMs: 1500, ...over,
});

describe("a timed-out agent step is asked to stop first", () => {
  // scenario: a-timed-out-agent-step-is-asked-to-stop-first/step-exits-on-request
  it("lets a command that handles SIGTERM finish its cleanup, and reports it timed out", async () => {
    const marker = join(scratch(), "cleaned");
    const r = await runCommand(process.execPath, ["-e", `
      process.on("SIGTERM", () => setTimeout(() => { require("fs").writeFileSync(${quote(marker)}, "cleaned up"); process.exit(0); }, 300));
      setInterval(() => {}, 1000);
    `], { timeoutMs: 1500, stopGraceMs: 5000 });
    expect(r.timedOut).toBe(true);
    expect(r.code).toBe(0); // it exited by itself after its cleanup
    expect(existsSync(marker)).toBe(true);
  }, 30_000);

  // scenario: a-timed-out-agent-step-is-asked-to-stop-first/step-exits-on-request
  it("stops a Claude step with SIGTERM, lets its cleanup finish, and reports the step failed and timed out", async () => {
    const marker = join(scratch(), "cleaned");
    const r = await new ClaudeAdapter({ bin: cleanupStub("claude", marker), parentEnv: PARENT, home: "/nonexistent" }).run(step());
    expect(r.ok).toBe(false);
    expect(r.timedOut).toBe(true);
    expect(r.exitCode).toBe(0);
    expect(existsSync(marker)).toBe(true);
  }, 30_000);

  // scenario: a-timed-out-agent-step-is-asked-to-stop-first/step-exits-on-request
  it("stops a Codex step with SIGTERM, lets its cleanup finish, and reports the step failed and timed out", async () => {
    const marker = join(scratch(), "cleaned");
    const r = await new CodexAdapter({ bin: cleanupStub("codex", marker), parentEnv: PARENT, home: "/nonexistent" }).run(step());
    expect(r.ok).toBe(false);
    expect(r.timedOut).toBe(true);
    expect(r.exitCode).toBe(0);
    expect(existsSync(marker)).toBe(true);
  }, 30_000);

  // scenario: a-timed-out-agent-step-is-asked-to-stop-first/step-ignores-the-request
  it("keeps a command that ignores SIGTERM running until its grace period ends, then kills it and reports it timed out", async () => {
    const marker = join(scratch(), "term");
    const started = Date.now();
    const r = await runCommand(process.execPath, ["-e", `
      process.on("SIGTERM", () => require("fs").writeFileSync(${quote(marker)}, "term"));
      setInterval(() => {}, 1000);
    `], { timeoutMs: 500, stopGraceMs: 1500 });
    const elapsed = Date.now() - started;
    expect(existsSync(marker)).toBe(true); // it was asked to stop
    expect(r.timedOut).toBe(true);
    expect(elapsed).toBeGreaterThanOrEqual(1800); // 500 ms limit plus 1500 ms grace, less timer slack
    expect(r.signal).toBe("SIGKILL"); // not an exit of its own
    expect(elapsed).toBeLessThan(3500); // and not long after the grace period ended
  }, 30_000);

  // scenario: a-timed-out-agent-step-is-asked-to-stop-first/child-process-outlives-the-step
  it("kills a child that ignores SIGTERM and outlives a command that exited on SIGTERM", async () => {
    const dir = scratch();
    const pidFile = join(dir, "child.pid");
    const term = join(dir, "term");
    const childTerm = join(dir, "child.term");
    const ready = join(dir, "child.ready");
    // The child ignores SIGTERM and holds none of the command's output, so only the group kill can stop it.
    const script = [
      // The command exits only once the child has recorded its own SIGTERM, however long a loaded machine takes. If
      // the child is never asked, the command stays until the grace period ends.
      `trap 'touch "$TERM_FILE"; while [ ! -e "$CHILD_TERM_FILE" ]; do sleep 0.1; done; exit 0' TERM`,
      `(trap 'touch "$CHILD_TERM_FILE"' TERM; touch "$READY_FILE"; while :; do sleep 1; done) </dev/null >/dev/null 2>&1 &`,
      `echo $! > "$PID_FILE"`,
      `wait`,
    ].join("\n");
    const env = { PATH: process.env.PATH, TERM_FILE: term, CHILD_TERM_FILE: childTerm, PID_FILE: pidFile, READY_FILE: ready };
    const started = Date.now();
    // The limit leaves time to set both traps, and the grace period is long enough that it never decides the result.
    const r = await runCommand("sh", ["-c", script], { env, timeoutMs: 3000, stopGraceMs: 20_000 });
    const pid = existsSync(pidFile) ? Number(readFileSync(pidFile, "utf8").trim()) : 0;
    try {
      expect(existsSync(ready)).toBe(true); // the child ignored SIGTERM before the limit
      expect(existsSync(term)).toBe(true); // the command exited on SIGTERM
      expect(existsSync(childTerm)).toBe(true); // the whole group was asked, not only the command
      expect(Date.now() - started).toBeLessThan(20_000); // it ended before the grace period could have
      expect(r.timedOut).toBe(true);
      expect(pid).toBeGreaterThan(0);
      let running = true;
      for (let i = 0; i < 20 && running; i++) {
        running = await isRunning(pid);
        if (running) await sleep(100);
      }
      expect(running).toBe(false);
    } finally {
      if (pid > 0) {
        try {
          process.kill(pid, "SIGKILL");
        } catch {
          // already gone
        }
      }
    }
  }, 60_000);

  // scenario: a-timed-out-agent-step-is-asked-to-stop-first/command-without-a-grace-period
  it("kills a command without a grace period at once, so its SIGTERM handler never runs", async () => {
    const dir = scratch();
    const ready = join(dir, "ready");
    const term = join(dir, "term");
    const started = Date.now();
    const r = await runCommand(process.execPath, ["-e", `
      process.on("SIGTERM", () => { require("fs").writeFileSync(${quote(term)}, "term"); process.exit(0); });
      require("fs").writeFileSync(${quote(ready)}, "ready");
      setInterval(() => {}, 1000);
    `], { timeoutMs: 1500 });
    expect(existsSync(ready)).toBe(true); // the handler was installed before the limit
    expect(r.timedOut).toBe(true);
    expect(existsSync(term)).toBe(false);
    expect(Date.now() - started).toBeLessThan(4000);
  }, 30_000);

  // scenario: a-timed-out-agent-step-is-asked-to-stop-first/aborted-command
  it("kills a command with a grace period at once when it is aborted before its limit", async () => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 500);
    const started = Date.now();
    const r = await runCommand(process.execPath, ["-e", "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000);"], {
      timeoutMs: 10_000, stopGraceMs: 5000, signal: controller.signal,
    });
    expect(r.aborted).toBe(true);
    expect(r.timedOut).toBe(false);
    expect(Date.now() - started).toBeLessThan(3000);
  }, 30_000);

  // scenario: a-timed-out-agent-step-is-asked-to-stop-first/aborted-command
  it("kills a command at once when it is aborted during its grace period", async () => {
    const term = join(scratch(), "term");
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 1000);
    const started = Date.now();
    const r = await runCommand(process.execPath, ["-e", `
      process.on("SIGTERM", () => require("fs").writeFileSync(${quote(term)}, "term"));
      setInterval(() => {}, 1000);
    `], { timeoutMs: 300, stopGraceMs: 5000, signal: controller.signal });
    const elapsed = Date.now() - started;
    expect(existsSync(term)).toBe(true); // the limit sent SIGTERM and the grace period began
    expect(r.timedOut).toBe(true);
    expect(elapsed).toBeGreaterThanOrEqual(900); // still running at the abort, not stopped at the limit
    expect(elapsed).toBeLessThan(4000); // not held until the end of the 5 second grace period
  }, 30_000);
});
