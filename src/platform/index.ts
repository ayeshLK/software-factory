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

import { spawn } from "node:child_process";
import { closeSync, openSync, watch, type FSWatcher } from "node:fs";

export interface RunOptions {
  cwd?: string;
  env?: Record<string, string | undefined>;
  input?: string;
  timeoutMs?: number;
  /** On a timeout, send SIGTERM first and SIGKILL when the command closes or after this long. Unset kills at once. */
  stopGraceMs?: number;
  signal?: AbortSignal;
  /** Called for each complete stdout line as it arrives. */
  onStdoutLine?: (line: string) => void;
}

export interface RunResult {
  code: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  aborted: boolean;
}

/** Run a command to completion. */
export function runCommand(command: string, args: string[], options: RunOptions = {}): Promise<RunResult> {
  const abortSignal = options.signal;
  if (abortSignal?.aborted) {
    return Promise.resolve({ code: null, signal: null, stdout: "", stderr: "", timedOut: false, aborted: true });
  }
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env as NodeJS.ProcessEnv | undefined,
      stdio: ["pipe", "pipe", "pipe"],
      // Own process group, so a timeout or abort can kill the command and everything it spawned (a killed shell alone
      // would leave its children holding the output pipes open).
      detached: process.platform !== "win32",
    });
    let stdout = "";
    let stderr = "";
    let stoppedBy: "timeout" | "abort" | undefined;
    let graceTimer: NodeJS.Timeout | undefined;
    const kill = (signal: NodeJS.Signals) => killTree(child.pid, () => child.kill(signal), signal);
    // Ends a pending grace period with one SIGKILL to the group. It never signals the group a second time,
    // because the group id can be reused once the group is gone.
    const endGrace = () => {
      if (!graceTimer) return;
      clearTimeout(graceTimer);
      graceTimer = undefined;
      kill("SIGKILL");
    };
    const stop = (reason: "timeout" | "abort") => {
      if (stoppedBy) {
        if (reason === "abort") endGrace(); // cuts a grace period short
        return;
      }
      stoppedBy = reason;
      if (reason === "timeout" && options.stopGraceMs) {
        kill("SIGTERM");
        graceTimer = setTimeout(endGrace, options.stopGraceMs);
      } else kill("SIGKILL");
    };
    const timer = options.timeoutMs
      ? setTimeout(() => stop("timeout"), options.timeoutMs)
      : undefined;
    const onAbort = () => stop("abort");
    abortSignal?.addEventListener("abort", onAbort, { once: true });
    const cleanup = () => {
      if (timer) clearTimeout(timer);
      abortSignal?.removeEventListener("abort", onAbort);
    };
    let pending = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (text: string) => {
      stdout += text;
      if (options.onStdoutLine) {
        pending += text;
        let i: number;
        while ((i = pending.indexOf("\n")) !== -1) {
          options.onStdoutLine(pending.slice(0, i));
          pending = pending.slice(i + 1);
        }
      }
    });
    child.stderr.on("data", (d: Buffer) => (stderr += d.toString()));
    child.on("error", (err) => {
      cleanup();
      reject(err);
    });
    child.on("close", (code, signal) => {
      cleanup();
      // A child that ignored SIGTERM and holds no output pipe is still in the group.
      endGrace();
      if (pending && options.onStdoutLine) options.onStdoutLine(pending);
      resolve({ code, signal, stdout, stderr, timedOut: stoppedBy === "timeout", aborted: stoppedBy === "abort" });
    });
    child.stdin.on("error", () => undefined);
    child.stdin.end(options.input ?? "");
  });
}

export interface InteractiveResult {
  code: number | null;
  signal: NodeJS.Signals | null;
}

/** Run a command attached to the user's terminal (stdin, stdout and stderr inherited) until it exits. */
export function runInteractive(command: string, args: string[], options: { cwd?: string; env?: Record<string, string | undefined> } = {}): Promise<InteractiveResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: options.cwd, env: options.env as NodeJS.ProcessEnv | undefined, stdio: "inherit" });
    child.on("error", reject);
    child.on("close", (code, signal) => resolve({ code, signal }));
  });
}

export interface BackgroundProcess {
  pid: number | undefined;
  exited: Promise<InteractiveResult>;
  stop(): void;
}

/** Start a command in its own process group with both output streams appended to a log. */
export function startBackground(
  command: string,
  args: string[],
  options: { cwd?: string; env?: Record<string, string | undefined>; logFile: string },
): BackgroundProcess {
  const log = openSync(options.logFile, "a", 0o600);
  let child;
  try {
    child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env,
      stdio: ["ignore", log, log],
      detached: process.platform !== "win32",
    });
  } finally {
    closeSync(log);
  }

  const exited = new Promise<InteractiveResult>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code, signal) => resolve({ code, signal }));
  });
  return {
    pid: child.pid,
    exited,
    stop() {
      if (child.exitCode === null && child.signalCode === null) {
        killTree(child.pid, () => child.kill("SIGKILL"));
      }
    },
  };
}

function killTree(pid: number | undefined, fallback: () => void, signal: NodeJS.Signals = "SIGKILL"): void {
  if (pid !== undefined && process.platform !== "win32") {
    try {
      process.kill(-pid, signal);
      return;
    } catch {
      // the group is already gone
    }
  }
  fallback();
}

export interface Watcher {
  close(): void;
}

/** Watch a path for changes. The only place in the codebase that uses file watching. */
export function watchPath(path: string, onChange: (event: string, filename: string | null) => void): Watcher {
  const w: FSWatcher = watch(path, { recursive: false }, (event, filename) => onChange(event, filename));
  return { close: () => w.close() };
}
