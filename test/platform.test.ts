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

import http from "node:http";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCommand } from "../src/platform/index.js";
import { listen } from "../src/platform/http.js";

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

describe("platform.runCommand abort signal", () => {
  // scenario: planning-chat-failures-and-interruption/interrupt-during-a-turn
  it("stops a long-running sh command promptly and reports it as aborted", async () => {
    const controller = new AbortController();
    const started = Date.now();
    setTimeout(() => controller.abort(), 300);
    const r = await runCommand("sh", ["-c", "sleep 30 & sleep 30"], { signal: controller.signal });
    expect(r.aborted).toBe(true);
    expect(r.timedOut).toBe(false);
    expect(Date.now() - started).toBeLessThan(5000);
  });

  // scenario: planning-chat-failures-and-interruption/interrupt-during-a-turn
  it("does not start a command when the signal is already aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    const started = Date.now();
    const r = await runCommand("sh", ["-c", "sleep 30"], { signal: controller.signal });
    expect(r.aborted).toBe(true);
    expect(Date.now() - started).toBeLessThan(5000);
  });

  // scenario: planning-chat-failures-and-interruption/interrupt-during-a-turn
  it("reports aborted false when the signal never fires", async () => {
    const controller = new AbortController();
    const r = await runCommand("sh", ["-c", "echo ok"], { signal: controller.signal });
    expect(r.stdout.trim()).toBe("ok");
    expect(r.code).toBe(0);
    expect(r.aborted).toBe(false);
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

describe("platform.listen", () => {
  const get = (port: number): Promise<{ status: number; body: string }> =>
    new Promise((resolve, reject) => {
      http.get({ host: "127.0.0.1", port, path: "/" }, (res) => {
        let body = "";
        res.on("data", (c) => (body += c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
      }).on("error", reject);
    });

  // loopback listener behaviour
  it("binds 127.0.0.1 only and answers requests through the handler", async () => {
    const server = await listen({ port: 0, handler: (_req, res) => { res.statusCode = 200; res.end("hi"); } });
    try {
      expect(server.port).toBeGreaterThan(0);
      expect(await get(server.port)).toEqual({ status: 200, body: "hi" });
      const out = await runCommand("sh", ["-c", "(ss -ltn 2>/dev/null || netstat -ltn 2>/dev/null)"]);
      const line = out.stdout.split("\n").find((l) => l.includes(`:${server.port} `) || l.endsWith(`:${server.port}`));
      if (line) expect(line).toContain(`127.0.0.1:${server.port}`);
    } finally {
      await server.close();
    }
  });

  // loopback listener behaviour
  it("gives distinct free ports for port 0 and releases the port on close", async () => {
    const a = await listen({ port: 0, handler: (_q, r) => r.end("a") });
    const b = await listen({ port: 0, handler: (_q, r) => r.end("b") });
    expect(a.port).not.toBe(b.port);
    await a.close();
    await b.close();
    await expect(get(a.port)).rejects.toThrow();
    const again = await listen({ port: a.port, handler: (_q, r) => r.end("c") });
    expect(again.port).toBe(a.port);
    await again.close();
  });

  // loopback listener behaviour
  it("has no way to choose another host", () => {
    const text = readFileSync("src/platform/http.ts", "utf8");
    expect(text).toContain("127.0.0.1");
    expect(text).not.toMatch(/\bhost\??:/);
  });
});
