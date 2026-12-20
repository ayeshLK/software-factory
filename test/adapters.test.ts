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

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { ClaudeAdapter } from "../src/harness/claude.js";
import { CodexAdapter } from "../src/harness/codex.js";
import { buildEnv } from "../src/harness/env.js";
import { preflight, type AdapterSet } from "../src/harness/preflight.js";
import { recordSessionExistence, sessionExists } from "../src/harness/session.js";
import type { StepRequest } from "../src/harness/types.js";
import { parseConfig, ConfigError } from "../src/config/load.js";
import { EventLog } from "../src/trace/log.js";
import { claudeStub, codexStub } from "./support/stubs.js";

const cwd = () => realpathSync(mkdtempSync(join(tmpdir(), "ws-")));
const req = (over: Partial<StepRequest> = {}): StepRequest => ({
  role: "coder", prompt: "do the thing", system: "You are the coder.", cwd: cwd(), model: "m1", privilege: "workspace-write", ...over,
});
const PARENT = { PATH: process.env.PATH, HOME: "/home/x", AWS_SECRET_ACCESS_KEY: "s3cret", GITHUB_TOKEN: "ghp", ANTHROPIC_API_KEY: "ak", OPENAI_API_KEY: "ok" };

describe("environment allow-list", () => {
  it("drops variables that are not on the allow-list", () => {
    const env = buildEnv(PARENT, "claude");
    expect(env.PATH).toBeDefined();
    expect(env.AWS_SECRET_ACCESS_KEY).toBeUndefined();
    expect(env.GITHUB_TOKEN).toBeUndefined();
  });

  it("gives each harness only its own credentials, plus explicit opt-ins", () => {
    expect(buildEnv(PARENT, "claude").ANTHROPIC_API_KEY).toBe("ak");
    expect(buildEnv(PARENT, "claude").OPENAI_API_KEY).toBeUndefined();
    expect(buildEnv(PARENT, "codex").OPENAI_API_KEY).toBe("ok");
    expect(buildEnv(PARENT, "codex", ["GITHUB_TOKEN"]).GITHUB_TOKEN).toBe("ghp");
  });

  it("is what the child process actually receives", async () => {
    const stub = claudeStub();
    await new ClaudeAdapter({ bin: stub.bin, parentEnv: PARENT, home: "/nonexistent" }).run(req());
    const env = stub.calls()[0]!.env;
    expect(env.AWS_SECRET_ACCESS_KEY).toBeUndefined();
    expect(env.GITHUB_TOKEN).toBeUndefined();
    expect(env.ANTHROPIC_API_KEY).toBe("ak");
  });
});

describe("Claude adapter", () => {
  it("records the session id before the step starts and maps privilege, model and system prompt to flags", async () => {
    const stub = claudeStub();
    const seen: { id: string; callsSoFar: number }[] = [];
    const r = await new ClaudeAdapter({ bin: stub.bin, parentEnv: PARENT, home: "/h" }).run(
      req({ privilege: "read-only", sessionId: "11111111-1111-1111-1111-111111111111",
        onSession: (ref) => seen.push({ id: ref.sessionId, callsSoFar: stub.calls().length }) }),
    );
    expect(seen[0]).toEqual({ id: "11111111-1111-1111-1111-111111111111", callsSoFar: 0 }); // before the process ran
    const a = stub.calls()[0]!.args;
    expect(a[a.indexOf("--allowedTools") + 1]).toBe("Read,Glob,Grep");
    expect(a[a.indexOf("--model") + 1]).toBe("m1");
    expect(a[a.indexOf("--append-system-prompt") + 1]).toBe("You are the coder.");
    expect(stub.calls()[0]!.stdin).toBe("do the thing");
    expect(r).toMatchObject({ ok: true, costUsd: 0.01, tokens: { input: 5, output: 2 }, harnessVersion: "stub 1.2.3" });
    expect(r.sessionRef?.sessionId).toBe("11111111-1111-1111-1111-111111111111");
  });

  it("gives the coder write tools and the planner only plan-writing tools", async () => {
    const stub = claudeStub();
    const adapter = new ClaudeAdapter({ bin: stub.bin, parentEnv: PARENT });
    await adapter.run(req({ privilege: "workspace-write" }));
    await adapter.run(req({ privilege: "plan-write" }));
    const tools = stub.calls().map((c) => c.args[c.args.indexOf("--allowedTools") + 1]);
    expect(tools[0]).toContain("Bash");
    expect(tools[1]).toContain("Bash(openspec:*)");
    expect(tools[1]).not.toMatch(/Bash(?!\(openspec)/);
  });

  it("resumes a session with --resume and not --session-id", async () => {
    const stub = claudeStub();
    const r = await new ClaudeAdapter({ bin: stub.bin, parentEnv: PARENT }).run(req({ resumeSessionId: "abc" }));
    const a = stub.calls()[0]!.args;
    expect(a).toContain("--resume");
    expect(a).not.toContain("--session-id");
    expect(r.sessionRef?.sessionId).toBe("abc");
  });

  it("reports a failed step with its error, and never treats its output as a success", async () => {
    const stub = claudeStub();
    const r = await new ClaudeAdapter({ bin: stub.bin, parentEnv: PARENT }).run(req({ prompt: "FAIL" }));
    expect(r.ok).toBe(false);
    expect(r.error).toContain("claude reported an error");
  });
});

describe("Codex adapter", () => {
  it("maps privilege to a sandbox, passes the model, and ignores non-JSON warning lines", async () => {
    const stub = codexStub();
    const adapter = new CodexAdapter({ bin: stub.bin, parentEnv: PARENT, home: "/nonexistent" });
    const ro = await adapter.run(req({ role: "reviewer", privilege: "read-only", model: "gpt-x" }));
    await adapter.run(req());
    const calls = stub.calls();
    expect(calls[0]!.args[calls[0]!.args.indexOf("--sandbox") + 1]).toBe("read-only");
    expect(calls[1]!.args[calls[1]!.args.indexOf("--sandbox") + 1]).toBe("workspace-write");
    expect(calls[0]!.args[calls[0]!.args.indexOf("-m") + 1]).toBe("gpt-x");
    expect(calls[0]!.stdin).toBe("You are the coder.\n\n---\n\ndo the thing");
    expect(ro).toMatchObject({ ok: true, costUsd: null, tokens: { input: 7, output: 3 }, harnessVersion: "stub 1.2.3" });
    expect(ro.output).toMatch(/^CODEX-STUB:/);
  });

  it("captures the thread id as soon as it appears and resumes by id", async () => {
    const stub = codexStub();
    const seen: string[] = [];
    const adapter = new CodexAdapter({ bin: stub.bin, parentEnv: PARENT });
    const r = await adapter.run(req({ onSession: (ref) => seen.push(ref.sessionId) }));
    expect(seen).toEqual([r.sessionRef!.sessionId]);
    await adapter.run(req({ resumeSessionId: "thread-9" }));
    expect(stub.calls()[1]!.args.slice(0, 3)).toEqual(["exec", "resume", "thread-9"]);
  });

  it("surfaces an unsupported-model failure as a failed step, keeping the session reference", async () => {
    const stub = codexStub();
    const r = await new CodexAdapter({ bin: stub.bin, parentEnv: PARENT }).run(req({ prompt: "FAIL" }));
    expect(r.ok).toBe(false);
    expect(r.error).toBe("model not supported");
    expect(r.sessionRef).not.toBeNull();
  });
});

describe("configuration and preflight", () => {
  const base = () => ({
    roles: {
      planner: { harness: "claude", model: "opus" },
      coder: { harness: "codex", model: "gpt-6.2-sol" },
      reviewer: { harness: "claude", model: "sonnet" },
    },
    policy: { low: "auto", medium: "human", high: "human_plus_reviewer" },
  });

  it("rejects an unknown harness before any run, naming the setting", () => {
    const c = base();
    (c.roles.coder as { harness: string }).harness = "gemini";
    expect(() => parseConfig(c)).toThrow(ConfigError);
    try { parseConfig(c); } catch (e) { expect((e as ConfigError).problems.join()).toContain("roles.coder.harness"); }
  });

  it("reports which role and harness are unavailable when a CLI is not installed", async () => {
    const adapters: AdapterSet = {
      claude: new ClaudeAdapter({ bin: claudeStub().bin, parentEnv: PARENT }),
      codex: new CodexAdapter({ bin: "/nonexistent/codex", parentEnv: PARENT }),
    };
    const problems = await preflight(parseConfig(base()), { adapters });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ role: "coder", harness: "codex", model: "gpt-6.2-sol" });
    expect(problems[0]!.reason).toContain("not installed");
  });

  it("with probe, reports a model the harness rejects", async () => {
    const adapters: AdapterSet = {
      claude: new ClaudeAdapter({ bin: claudeStub().bin, parentEnv: PARENT }),
      codex: new CodexAdapter({ bin: codexStub().bin, parentEnv: PARENT }),
    };
    const ok = await preflight(parseConfig(base()), { adapters, probe: true });
    expect(ok).toEqual([]);
    const failing: AdapterSet = { ...adapters, codex: { name: "codex", version: async () => "x", run: async () => ({ ok: false, error: "model not supported", output: "", exitCode: 1, timedOut: false, sessionRef: null, costUsd: null, durationMs: 1, harnessVersion: "x" }) } };
    const bad = await preflight(parseConfig(base()), { adapters: failing, probe: true });
    expect(bad.map((p) => p.role)).toEqual(["coder"]);
    expect(bad[0]!.reason).toContain("model not supported");
  });
});

describe("session references", () => {
  it("records a null reference when the harness keeps no session and skips it in existence checks", () => {
    const dir = mkdtempSync(join(tmpdir(), "ev-"));
    const log = new EventLog(join(dir, "e.jsonl"), "r1", { factory: "0" });
    log.append({ type: "step", sessionRef: null });
    recordSessionExistence(log, [{ ref: null }]);
    expect(log.read().map((e) => e.type)).toEqual(["step"]);
  });

  it("marks a reference as missing after the session file is deleted", () => {
    const dir = mkdtempSync(join(tmpdir(), "ev-"));
    const file = join(dir, "s.jsonl");
    writeFileSync(file, "{}\n");
    const ref = { harness: "claude" as const, sessionId: "s", path: file };
    const log = new EventLog(join(dir, "e.jsonl"), "r1", { factory: "0" });
    recordSessionExistence(log, [{ taskId: "T1", ref }]);
    rmSync(file);
    recordSessionExistence(log, [{ taskId: "T1", ref }]);
    expect(log.read().map((e) => e.ok)).toEqual([true, false]);
    expect(sessionExists(ref)).toBe(false);
    mkdirSync(dirname(file), { recursive: true });
  });
});
