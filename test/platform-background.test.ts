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

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as platform from "../src/platform/index.js";

type Exit = number | null | { code: number | null };
interface Bg {
  pid?: number;
  exited: Promise<Exit>;
  stop(): void | Promise<void>;
}
const start = (platform as unknown as {
  startBackground: (command: string, args: string[], options: { logFile: string; cwd?: string }) => Bg | Promise<Bg>;
}).startBackground;

const codeOf = (e: Exit): number | null => (typeof e === "object" && e !== null ? e.code : e);
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor(cond: () => boolean, ms = 5000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (cond()) return true;
    await sleep(50);
  }
  return cond();
}

describe("platform.startBackground", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "sf-bg-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  // scenario: dashboard-started-processes-end-with-the-server/shutdown-stops-children
  it("exports startBackground", () => {
    expect(typeof start).toBe("function");
  });

  // scenario: dashboard-started-processes-end-with-the-server/shutdown-stops-children
  it("writes stdout and stderr to the log file and reports the exit code", async () => {
    const logFile = join(dir, "run.log");
    const bg = await start("sh", ["-c", "echo out; echo err >&2; exit 3"], { logFile });
    const code = codeOf(await bg.exited);
    expect(code).toBe(3);
    const log = readFileSync(logFile, "utf8");
    expect(log).toContain("out");
    expect(log).toContain("err");
  });

  // scenario: dashboard-started-processes-end-with-the-server/shutdown-stops-children
  it("appends to an existing log file", async () => {
    const logFile = join(dir, "run.log");
    writeFileSync(logFile, "earlier\n");
    const bg = await start("sh", ["-c", "echo later"], { logFile });
    await bg.exited;
    const log = readFileSync(logFile, "utf8");
    expect(log.startsWith("earlier\n")).toBe(true);
    expect(log).toContain("later");
  });

  // scenario: dashboard-started-processes-end-with-the-server/shutdown-stops-children
  it("ignores stdin so a reader sees end of input", async () => {
    const logFile = join(dir, "run.log");
    const bg = await start("sh", ["-c", "cat; echo done"], { logFile });
    expect(codeOf(await bg.exited)).toBe(0);
    expect(readFileSync(logFile, "utf8")).toContain("done");
  });

  // scenario: dashboard-started-processes-end-with-the-server/shutdown-stops-children
  it("stop() ends a long-running child and its grandchild", async () => {
    const logFile = join(dir, "run.log");
    const pidFile = join(dir, "grandchild.pid");
    const bg = await start("sh", ["-c", `sleep 60 & echo $! > "${pidFile}"; wait`], { logFile });
    expect(await waitFor(() => {
      try {
        return readFileSync(pidFile, "utf8").trim().length > 0;
      } catch {
        return false;
      }
    })).toBe(true);
    const grandchild = Number(readFileSync(pidFile, "utf8").trim());
    expect(alive(grandchild)).toBe(true);
    await bg.stop();
    await Promise.race([bg.exited, sleep(5000)]);
    expect(await waitFor(() => !alive(grandchild))).toBe(true);
    if (bg.pid) expect(await waitFor(() => !alive(bg.pid as number))).toBe(true);
  });
});
