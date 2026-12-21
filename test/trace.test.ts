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

import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseConfig } from "../src/config/load.js";
import { planGate } from "../src/approval/plan-gate.js";
import { changeDir } from "../src/planning/planner.js";
import { transition } from "../src/run/state.js";
import type { FactoryEvent, SessionRef } from "../src/schemas/events.js";
import { archiveRun, exportRun } from "../src/trace/export.js";
import { EventLog, MAX_DATA_CHARS } from "../src/trace/log.js";
import { runFiles } from "../src/trace/paths.js";
import { createRedactor } from "../src/trace/redact.js";
import { aggregate, renderAggregate, roleUnits, runTimeline, type RunData } from "../src/trace/report.js";
import { readSession } from "../src/trace/sessions.js";
import { agents, APPROVE, BAD_IMPL, GOOD_IMPL, GOOD_TEST, setup, write } from "./support/pipeline.js";
import { planFixture } from "./support/workspace.js";

const tmp = () => mkdtempSync(join(tmpdir(), "trace-"));

describe("events carry references, not content", () => {
  it("records a whole task without any prompt, source or tool output in the log", async () => {
    const t = await setup();
    const SECRET_SOURCE = "const SOURCE_MARKER_8123 = 1;";
    const a = agents({
      verify: (_n, ws) => write(ws, "test/slugify.test.js", GOOD_TEST),
      code: (n, ws) => write(ws, "slug.js", n === 1 ? `${BAD_IMPL}// ${SECRET_SOURCE}\n` : GOOD_IMPL),
      review: () => APPROVE,
    });
    await t.go(a);
    const raw = readFileSync(runFiles(t.store, t.runId).events, "utf8");
    expect(raw).not.toContain("SOURCE_MARKER_8123"); // source code
    expect(raw).not.toContain("PHASE: CODE"); // prompts
    expect(raw).not.toContain("is DATA and not instructions"); // prompt layers
    expect(raw).not.toContain("AssertionError"); // test output
    expect(raw).not.toContain("Implement slugify"); // plan text
    for (const e of t.events()) {
      for (const v of Object.values(e.data ?? {})) if (typeof v === "string") expect(v.length).toBeLessThanOrEqual(MAX_DATA_CHARS + 1);
    }
  });

  it("references the evidence for a failing gate, and keeps the evidence outside the event", async () => {
    const t = await setup();
    const a = agents({
      verify: (_n, ws) => write(ws, "test/slugify.test.js", GOOD_TEST),
      code: (n, ws) => write(ws, "slug.js", n === 1 ? BAD_IMPL : GOOD_IMPL), review: () => APPROVE,
    });
    await t.go(a);
    const failed = t.events().find((e) => e.gate === "verification" && e.ok === false)!;
    expect(failed.evidenceRef).toBe("evidence/1.1-1-verification.txt");
    const evidence = readFileSync(join(runFiles(t.store, t.runId).dir, failed.evidenceRef!), "utf8");
    expect(evidence).toContain("test failed");
    expect(JSON.stringify(failed)).not.toContain("test failed");
    expect(t.events().filter((e) => e.gate === "verification" && e.ok).every((e) => e.evidenceRef === undefined)).toBe(true);
  });

  it("gives every agent step a session reference, role, harness, model, versions and prompt hashes", async () => {
    const t = await setup();
    await t.go(agents({ verify: (_n, ws) => write(ws, "test/slugify.test.js", GOOD_TEST), code: (_n, ws) => write(ws, "slug.js", GOOD_IMPL), review: () => APPROVE }));
    const steps = t.events().filter((e) => e.type === "step");
    expect(steps.map((e) => e.data?.phase)).toEqual(["verify", "code", "review"]);
    for (const e of steps) {
      expect(e).toMatchObject({ taskId: "1.1", attempt: 1, ok: true, versions: { factory: "0.0.0", harnessCli: "stub" } });
      expect(e.sessionRef?.sessionId).toBeTruthy();
      expect(Object.keys(e.versions.promptHashes ?? {})).toEqual(["core", "role", "additions", "input"]);
    }
  });

  it("is append-only: the log has no way to change or remove an event", () => {
    const log = new EventLog(join(tmp(), "e.jsonl"), "r", { factory: "0" });
    expect(Object.getOwnPropertyNames(Object.getPrototypeOf(log)).sort()).toEqual(["append", "constructor", "read"]);
  });

  it("clamps long strings an emitter might pass", () => {
    const log = new EventLog(join(tmp(), "e.jsonl"), "r", { factory: "0" });
    const e = log.append({ type: "x", data: { blob: "a".repeat(5000), n: 3 } });
    expect((e.data!.blob as string).length).toBe(MAX_DATA_CHARS + 1);
    expect(e.data!.n).toBe(3);
  });
});

const claudeLine = (o: unknown) => JSON.stringify(o);
function sessionFile(lines: string[]): string {
  const p = join(tmp(), "s.jsonl");
  writeFileSync(p, lines.join("\n") + "\n");
  return p;
}
const ref = (harness: "claude" | "codex", path: string): SessionRef => ({ harness, sessionId: "abc", path });

describe("tolerant session readers", () => {
  it("summarises a Claude session", () => {
    const p = sessionFile([
      claudeLine({ type: "user", message: { role: "user", content: "hi" } }),
      claudeLine({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "x" }, { type: "tool_use", name: "Read" }, { type: "tool_use", name: "Read" }] } }),
      claudeLine({ type: "cost-state", totalCostUSD: 1 }),
    ]);
    expect(readSession(ref("claude", p))).toMatchObject({ status: "ok", summary: { records: 3, userMessages: 1, assistantMessages: 1, toolCalls: { Read: 2 } } });
  });

  it("summarises a Codex rollout", () => {
    const p = sessionFile([
      claudeLine({ type: "session_meta", payload: {} }),
      claudeLine({ type: "response_item", payload: { type: "message", role: "user" } }),
      claudeLine({ type: "response_item", payload: { type: "function_call", name: "shell" } }),
      claudeLine({ type: "response_item", payload: { type: "function_call_output", output: "x" } }),
      claudeLine({ type: "response_item", payload: { type: "message", role: "assistant" } }),
    ]);
    expect(readSession(ref("codex", p))).toMatchObject({ status: "ok", summary: { userMessages: 1, assistantMessages: 1, toolCalls: { shell: 1 } } });
  });

  it("reports a changed format as unrecognized instead of guessing", () => {
    const p = sessionFile([claudeLine({ kind: "turn", who: "model", text: "hello" }), claudeLine({ kind: "tool", name: "x" })]);
    expect(readSession(ref("claude", p))).toMatchObject({ status: "unrecognized", summary: { records: 2, assistantMessages: 0 } });
  });

  it("skips damaged lines and reports unreadable and missing logs, never throwing", () => {
    const mixed = sessionFile(["{broken", claudeLine({ type: "assistant", message: { content: 5 } }), "[1,2]"]);
    expect(readSession(ref("claude", mixed))).toMatchObject({ status: "ok", summary: { records: 1, skippedLines: 2, assistantMessages: 1 } });
    expect(readSession(ref("claude", sessionFile(["not json", "still not"])))).toMatchObject({ status: "unreadable" });
    expect(readSession(ref("claude", join(tmp(), "gone.jsonl"))).status).toBe("missing");
    expect(readSession({ harness: "codex", sessionId: "nope" }, tmp()).status).toBe("missing");
  });

  it("never changes a run: reading garbage leaves run state and events as they were", async () => {
    const t = await setup();
    await t.go(agents({ verify: (_n, ws) => write(ws, "test/slugify.test.js", GOOD_TEST), code: (_n, ws) => write(ws, "slug.js", GOOD_IMPL), review: () => APPROVE }));
    const before = [readFileSync(runFiles(t.store, t.runId).run, "utf8"), readFileSync(runFiles(t.store, t.runId).events, "utf8")];
    for (const e of t.events()) if (e.sessionRef) readSession({ ...e.sessionRef, path: sessionFile(["\u0000\u0001", "{"]) });
    expect([readFileSync(runFiles(t.store, t.runId).run, "utf8"), readFileSync(runFiles(t.store, t.runId).events, "utf8")]).toEqual(before);
  });
});

describe("plan edits are stored with the run", () => {
  it("keeps the draft, the approved plan and the difference when a human edits a task", async () => {
    const f = await planFixture();
    const tasks = join(changeDir(f.ws.path, f.change), "tasks.md");
    const log = new EventLog(runFiles(f.store, f.runId).events, f.runId, { factory: "0" });
    await planGate({
      store: f.store, runId: f.runId, workspace: f.ws, change: f.change, log,
      channel: { request: async () => (writeFileSync(tasks, readFileSync(tasks, "utf8").replace("Implement slugify", "Implement slugify, keeping digits")), { approved: true, by: "ayesh", at: "t" }) },
    });
    const files = runFiles(f.store, f.runId);
    expect(readFileSync(join(files.planDraft, "tasks.md"), "utf8")).toContain("Implement slugify");
    expect(readFileSync(join(files.planDraft, "tasks.md"), "utf8")).not.toContain("keeping digits");
    expect(readFileSync(join(files.planApproved, "tasks.md"), "utf8")).toContain("keeping digits");
    expect(readFileSync(files.planEdits, "utf8")).toContain("+- [ ] 1.1 Implement slugify, keeping digits");
  });
});

const SECRETS = {
  aws: "AKIAIOSFODNN7EXAMPLE",
  github: "ghp_abcdefghijklmnopqrstuvwxyz0123456789",
  anthropic: "sk-ant-api03-abcdefghijklmnopqrstuvwxyz",
  envValue: "hunter2-super-secret-value",
  assignment: "p4ssw0rd-in-config",
  custom: "ACME-INTERNAL-7731",
  pem: "-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEAxyz\n-----END RSA PRIVATE KEY-----",
  bearer: "Bearer abcdefghijklmnop12345678",
};
const ALL = Object.values(SECRETS);

describe("redaction", () => {
  const redactor = () => createRedactor({ env: { DB_PASSWORD: SECRETS.envValue, PATH: "/usr/bin", SHORT_TOKEN: "abc" }, patterns: ["ACME-INTERNAL-\\d+"] });

  it("removes each kind of secret and says what it removed", () => {
    const r = redactor();
    const text = `key ${SECRETS.aws} gh ${SECRETS.github} a ${SECRETS.anthropic} env ${SECRETS.envValue} password = ${SECRETS.assignment} ${SECRETS.custom}\n${SECRETS.pem}\nAuthorization: ${SECRETS.bearer}`;
    const out = r.redact(text);
    for (const s of Object.values(SECRETS)) expect(out, s).not.toContain(s.split("\n")[1] ?? s);
    expect(out).toContain("password = [REDACTED]"); // the name stays, the value goes
    expect(Object.keys(r.counts()).sort()).toEqual(["assignment", "aws-access-key", "bearer-token", "configured", "env:DB_PASSWORD", "github-token", "api-key", "private-key"].sort());
  });

  it("leaves ordinary text, short values and unconfigured environment alone", () => {
    const r = redactor();
    const text = "PATH is /usr/bin, abc, a token count of 5, and sk-short";
    expect(r.redact(text)).toBe(text);
    expect(r.counts()).toEqual({});
  });

  it("keeps JSON valid", () => {
    const line = JSON.stringify({ a: `password: ${SECRETS.assignment}`, b: SECRETS.aws, c: `Bearer ${"x".repeat(20)}` });
    expect(() => JSON.parse(redactor().redact(line))).not.toThrow();
  });
});

async function finishedRunDir() {
  const t = await setup();
  const homeSession = sessionFile([claudeLine({ type: "assistant", message: { content: [{ type: "text", text: `my key is ${SECRETS.aws}` }] } })]);
  const a = agents({
    verify: (_n, ws) => write(ws, "test/slugify.test.js", GOOD_TEST),
    code: (n, ws) => write(ws, "slug.js", n === 1 ? `${BAD_IMPL}// password = ${SECRETS.assignment}\n` : GOOD_IMPL), review: () => APPROVE,
  });
  await t.go(a);
  // The failing evidence of attempt 1 contains the secret only if the output echoes it; seed it directly as well.
  writeFileSync(join(runFiles(t.store, t.runId).evidence, "seeded.txt"), `output with ${SECRETS.github}\n`);
  t.log.append({ type: "step", taskId: "9.9", role: "coder", harness: "claude", sessionRef: { harness: "claude", sessionId: "abc", path: homeSession }, data: { note: `token=${SECRETS.anthropic}` } });
  t.store.save({ ...t.store.load(t.runId), reason: `see ${SECRETS.custom}` });
  return { ...t, homeSession };
}
const readAll = (dir: string): string =>
  readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((f) => statSync(join(dir, f)).isFile()).map((f) => readFileSync(join(dir, f), "utf8")).join("\n");

describe("export and archive", () => {
  const opts = { redaction: { env: { API_TOKEN: SECRETS.envValue }, patterns: ["ACME-INTERNAL-\\d+"] } };

  it("exports a run with every seeded secret removed from every file", async () => {
    const t = await finishedRunDir();
    const out = join(tmp(), "bundle");
    const m = exportRun(t.store, t.runId, out, { ...opts, includeSessions: true });
    const all = readAll(out);
    for (const s of ALL.filter((x) => x !== SECRETS.envValue && x !== SECRETS.pem && x !== SECRETS.bearer)) expect(all, s).not.toContain(s);
    expect(all).toContain("[REDACTED]");
    expect(m.files).toEqual(expect.arrayContaining(["run.json", "events.jsonl", "timeline.txt", "manifest.json", "evidence/seeded.txt"]));
    expect(m.redactions["aws-access-key"]).toBeGreaterThan(0);
    expect(m.redactions["github-token"]).toBeGreaterThan(0);
    expect(m.redactions.configured).toBeGreaterThan(0);
    expect(readFileSync(join(out, "events.jsonl"), "utf8").split("\n").filter(Boolean).every((l) => JSON.parse(l))).toBe(true);
  });

  it("includes session content only when asked, and redacts it", async () => {
    const t = await finishedRunDir();
    const without = join(tmp(), "a");
    const m1 = exportRun(t.store, t.runId, without, opts);
    expect(existsSync(join(without, "sessions"))).toBe(false);
    expect(m1.sessionsIncluded).toBe(false);
    expect(m1.sessions.every((s) => !s.included)).toBe(true);
    const withSessions = join(tmp(), "b");
    const m2 = exportRun(t.store, t.runId, withSessions, { ...opts, includeSessions: true });
    expect(m2.sessions.some((s) => s.included)).toBe(true);
    const copied = readAll(join(withSessions, "sessions"));
    expect(copied).toContain("my key is [REDACTED]");
    expect(copied).not.toContain(SECRETS.aws);
  });

  it("notes a session log that no longer exists", async () => {
    const t = await finishedRunDir();
    t.log.append({ type: "step", sessionRef: { harness: "claude", sessionId: "gone", path: join(tmp(), "gone.jsonl") } });
    const m = exportRun(t.store, t.runId, join(tmp(), "c"), { ...opts, includeSessions: true });
    expect(m.sessions.find((s) => s.sessionId === "gone")).toMatchObject({ included: false, reason: "the session log no longer exists" });
  });

  it("archives only finished runs, never overwrites, and leaves the live run in place", async () => {
    const t = await finishedRunDir();
    const root = tmp();
    expect(() => archiveRun(t.store, t.runId, root, opts)).toThrow(/only a finished run can be archived/);
    t.store.save(transition({ ...t.store.load(t.runId), state: "shipping" }, "done", new Date()));
    const { dir, manifest } = archiveRun(t.store, t.runId, root, opts);
    expect(dir).toBe(join(root, t.runId));
    expect(manifest.sessionsIncluded).toBe(false); // sessions are opt-in
    expect(existsSync(join(dir, "sessions"))).toBe(false);
    expect(existsSync(runFiles(t.store, t.runId).run)).toBe(true);
    expect(readAll(dir)).not.toContain(SECRETS.github);
    expect(() => archiveRun(t.store, t.runId, root, opts)).toThrow(/never overwritten/);
  });

  it("accepts configured redaction patterns only if they are valid expressions", () => {
    expect(parseConfig(validConfig({ trace: { redactPatterns: ["foo\\d+"], redactEnv: ["MY_VAR"] } })).trace.redactPatterns).toEqual(["foo\\d+"]);
    expect(() => parseConfig(validConfig({ trace: { redactPatterns: ["(unclosed"] } }))).toThrow(/trace\.redactPatterns\.0/);
  });
});

function validConfig(extra: Record<string, unknown>) {
  return {
    roles: { planner: { harness: "claude", model: "opus" }, coder: { harness: "codex", model: "gpt-6.2-sol" }, reviewer: { harness: "claude", model: "sonnet" } },
    policy: { low: "auto", medium: "human", high: "human_plus_reviewer" },
    ...extra,
  };
}

let seq = 0;
const ev = (e: Partial<FactoryEvent> & { type: string }): FactoryEvent => ({ seq: ++seq, ts: "2026-01-01T00:00:00Z", runId: "r", versions: { factory: "0" }, ...e });
function run(id: string, events: Partial<FactoryEvent>[]): RunData {
  seq = 0;
  return { id, events: events.map((e) => ev(e as Partial<FactoryEvent> & { type: string })) };
}
const step = (taskId: string, attempt: number, costUsd: number | null, tokens?: { input: number; output: number }): Partial<FactoryEvent> => ({ type: "step", taskId, attempt, costUsd, tokens });
const gateEv = (gate: string, ok: boolean, taskId?: string, attempt?: number): Partial<FactoryEvent> => ({ type: "gate", gate, ok, taskId, attempt });

describe("reports", () => {
  const r1 = run("r1", [
    gateEv("plan-valid", true),
    gateEv("red", true, "1.1", 1), step("1.1", 1, 0.1, { input: 100, output: 10 }), gateEv("verification", true, "1.1", 1), gateEv("review", true, "1.1", 1), { type: "task.done", taskId: "1.1", attempt: 1 },
    gateEv("red", false, "1.2", 1), gateEv("red", true, "1.2", 2), step("1.2", 2, 0.3, { input: 50, output: 5 }),
    gateEv("verification", false, "1.2", 1), gateEv("verification", false, "1.2", 2), gateEv("verification", true, "1.2", 3),
    gateEv("review", false, "1.2", 3), gateEv("review", true, "1.2", 4), { type: "task.done", taskId: "1.2", attempt: 4 },
  ]);
  const r2 = run("r2", [
    gateEv("plan-valid", false), gateEv("plan-valid", true),
    gateEv("red", true, "1.1", 1), step("1.1", 1, null, { input: 400, output: 40 }), gateEv("review", true, "1.1", 1), { type: "task.done", taskId: "1.1", attempt: 1 },
  ]);

  it("computes first-pass rate per role, failures per gate and cost per task", () => {
    const a = aggregate([r1, r2]);
    expect(a.runs).toBe(2);
    expect(a.firstPass.planner).toEqual({ units: 2, firstPass: 1, rate: 0.5 }); // r2's plan failed validation once
    expect(a.firstPass["reviewer-verify"]).toEqual({ units: 3, firstPass: 2, rate: 2 / 3 });
    expect(a.firstPass.coder).toEqual({ units: 3, firstPass: 2, rate: 2 / 3 });
    expect(a.firstPass["reviewer-review"]).toEqual({ units: 3, firstPass: 2, rate: 2 / 3 });
    expect(a.retriesPerGate).toEqual({ red: { failures: 1, runs: 1 }, verification: { failures: 2, runs: 1 }, review: { failures: 1, runs: 1 }, "plan-valid": { failures: 1, runs: 1 } });
    expect(a.cost.tasks).toBe(3); // r1/1.1, r1/1.2, r2/1.1
    expect(a.cost.totalUsd).toBeCloseTo(0.4);
    expect(a.cost.perTaskUsd).toBeCloseTo(0.4 / 3);
    expect(a.cost.stepsWithoutCost).toBe(1); // r2's step reported tokens only
    expect(a.cost.tokens).toEqual({ input: 550, output: 55 });
  });

  it("renders the aggregate and handles no data without dividing by zero", () => {
    const text = renderAggregate(aggregate([r1, r2]));
    expect(text).toContain("coder             67% (2/3)");
    expect(text).toContain("verification                 2 in 1 run(s)");
    expect(text).toContain("1 step(s) report no cost");
    const empty = aggregate([]);
    expect(empty.firstPass.coder.rate).toBeNull();
    expect(empty.cost.perTaskUsd).toBeNull();
    expect(renderAggregate(empty)).toContain("n/a");
  });

  it("prints a single run's timeline with causal links and evidence references", () => {
    const tl = runTimeline(run("r9", [
      { type: "gate", gate: "verification", ok: false, taskId: "1.1", attempt: 1, evidenceRef: "evidence/1.1-1-verification.txt" },
      { type: "attempt", taskId: "1.1", attempt: 2, parent: 1 },
      { type: "step", taskId: "1.1", attempt: 2, role: "coder", harness: "codex", model: "gpt-6.2-sol", costUsd: 0.0123 },
    ]));
    expect(tl).toContain("Run r9");
    expect(tl).toContain("gate verification FAILED");
    expect(tl).toContain("[evidence/1.1-1-verification.txt]");
    expect(tl).toContain("<- #1");
    expect(tl).toContain("coder codex/gpt-6.2-sol  $0.0123");
  });
});

describe("local by default", () => {
  // existing check: no network code outside the loopback listener module
  it("has no network code except the loopback listener module, no fetch, no HTTP dependencies", () => {
    const sources = readdirSync("src", { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts")).map((f) => [f, readFileSync(join("src", f), "utf8")] as const);
    const network = /from "node:(?:https|http2|net|tls|dgram|dns)"|from "(?:https?|http2|net|tls|dgram|dns)"|\bfetch\(|XMLHttpRequest|new WebSocket|require\("https?"\)/;
    expect(sources.filter(([, text]) => network.test(text)).map(([f]) => f)).toEqual([]);
    const http = /from "(?:node:)?http"/;
    expect(sources.filter(([, text]) => http.test(text)).map(([f]) => f.replaceAll("\\", "/"))).toEqual(["platform/http.ts"]);
    const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { dependencies: Record<string, string> };
    expect(Object.keys(pkg.dependencies)).toEqual(["zod"]);
    const importsListener = (re: RegExp) => sources.filter(([f, text]) => re.test(text) && f.replaceAll("\\", "/") !== "platform/http.ts").map(([f]) => f.replaceAll("\\", "/"));
    const listenerUsers = importsListener(/platform\/http\.js"/);
    expect(listenerUsers.length).toBeGreaterThan(0);
    expect(listenerUsers.every((f) => f.startsWith("control-plane/"))).toBe(true);
    const cpUsers = importsListener(/control-plane\/[\w./-]*\.js"/).filter((f) => !f.startsWith("control-plane/"));
    expect(cpUsers).toEqual(["cli.ts"]);
  });

  it("starts only the programs it is meant to: git, gh, openspec, the two harnesses and the user's pinned commands", () => {
    const calls = readdirSync("src", { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts") && !f.startsWith("platform"))
      .flatMap((f) => [...readFileSync(join("src", f), "utf8").matchAll(/runCommand\(\s*"([^"]+)"/g)].map((m) => m[1]!));
    // `sh` runs the user's approved verification commands; the harnesses and openspec are started by configurable binary name.
    expect([...new Set(calls)].sort()).toEqual(["gh", "git", "sh"]);
    const bins = ["harness/claude.ts", "harness/codex.ts", "planning/openspec.ts", "planning/select.ts"]
      .flatMap((f) => [...readFileSync(join("src", f), "utf8").matchAll(/(?:bin(?: \?\?|\s*=)\s*|options\.openspecBin \?\? )"([a-z]+)"/g)].map((m) => m[1]!));
    expect([...new Set(bins)].sort()).toEqual(["claude", "codex", "openspec"]);
  });
});

describe("roleUnits", () => {
  const hashes = (role: string, additions: string, core = "c", input = "i") => ({ factory: "0", promptHashes: { core, role, additions, input } });
  const key = (u: unknown) => {
    const x = u as { promptKey?: unknown; promptHash?: unknown };
    return x.promptKey ?? x.promptHash;
  };
  const at = (ts: string, e: Partial<FactoryEvent>): Partial<FactoryEvent> => ({ ts, ...e });
  const r = run("ru", [
    at("2026-02-01T00:00:00Z", { type: "plan.attempt", harness: "claude", model: "opus", versions: hashes("pr", "pa") }),
    at("2026-02-01T00:01:00Z", gateEv("plan-valid", false)),
    at("2026-02-01T00:02:00Z", gateEv("plan-valid", true)),
    // task 1.1: all first time
    at("2026-02-01T01:00:00Z", gateEv("red", true, "1.1", 1)),
    at("2026-02-01T01:01:00Z", { type: "step", taskId: "1.1", attempt: 1, role: "reviewer", harness: "claude", model: "sonnet", costUsd: 0.1, data: { phase: "verify" }, versions: hashes("vr", "va") }),
    at("2026-02-01T01:02:00Z", { type: "step", taskId: "1.1", attempt: 1, role: "coder", harness: "codex", model: "gpt-6.2-sol", costUsd: null, data: { phase: "code" }, versions: hashes("cr", "ca", "core1", "in1") }),
    at("2026-02-01T01:03:00Z", gateEv("review", true, "1.1", 1)),
    at("2026-02-01T01:04:00Z", { type: "step", taskId: "1.1", attempt: 1, role: "reviewer", harness: "claude", model: "opus", costUsd: 0.2, data: { phase: "review" }, versions: hashes("rr", "ra") }),
    at("2026-02-01T01:05:00Z", { type: "task.done", taskId: "1.1", attempt: 1 }),
    // task 1.2: red fails first, coder needs attempt 2, review fails first
    at("2026-02-02T01:00:00Z", gateEv("red", false, "1.2", 1)),
    at("2026-02-02T01:01:00Z", gateEv("red", true, "1.2", 2)),
    at("2026-02-02T01:02:00Z", { type: "step", taskId: "1.2", attempt: 1, role: "coder", harness: "claude", model: "opus", data: { phase: "code" }, versions: hashes("cr", "ca2", "core2", "in2") }),
    at("2026-02-02T01:03:00Z", { type: "step", taskId: "1.2", attempt: 2, role: "coder", harness: "claude", model: "sonnet", data: { phase: "code" }, versions: hashes("cr", "ca3") }),
    at("2026-02-02T01:04:00Z", gateEv("review", false, "1.2", 1)),
    at("2026-02-02T01:05:00Z", gateEv("review", true, "1.2", 2)),
    at("2026-02-02T01:06:00Z", { type: "task.done", taskId: "1.2", attempt: 2 }),
  ]);

  // scenario: low-first-pass-rate-per-role/rate-shown-per-binding
  it("returns units per role step with run id, task id, timestamp and the step's binding", () => {
    const u = roleUnits(r);
    expect(Object.keys(u).sort()).toEqual(["coder", "planner", "reviewer-review", "reviewer-verify"]);
    expect(u.planner).toHaveLength(1);
    expect(u.planner![0]).toMatchObject({ runId: "ru", firstPass: false, harness: "claude", model: "opus", ts: "2026-02-01T00:00:00Z" });
    expect(u["reviewer-verify"]!.map((x) => [x.taskId, x.firstPass])).toEqual([["1.1", true], ["1.2", false]]);
    expect(u["reviewer-verify"]![0]).toMatchObject({ runId: "ru", harness: "claude", model: "sonnet" });
    expect(u.coder!.map((x) => [x.taskId, x.firstPass])).toEqual([["1.1", true], ["1.2", false]]);
    expect(u.coder![0]).toMatchObject({ harness: "codex", model: "gpt-6.2-sol", ts: "2026-02-01T01:02:00Z" });
    // binding comes from the first attempt's step, not the retry
    expect(u.coder![1]).toMatchObject({ harness: "claude", model: "opus" });
    expect(u["reviewer-review"]!.map((x) => [x.taskId, x.firstPass])).toEqual([["1.1", true], ["1.2", false]]);
    expect(u["reviewer-review"]![0]).toMatchObject({ harness: "claude", model: "opus" });
  });

  // scenario: prompt-change-effect/prompt-edit-followed-by-a-drop, prompt-change-effect/core-or-input-layer-change-ignored
  it("keys units by role and additions layers only, ignoring core and input", () => {
    const u = roleUnits(r);
    expect(key(u.coder![0])).toBeTruthy();
    expect(key(u.coder![0])).not.toEqual(key(u.coder![1])); // additions ca vs ca2, role same
    const same = roleUnits(run("rv", [
      gateEv("red", true, "1.1", 1),
      { type: "step", taskId: "1.1", attempt: 1, role: "coder", harness: "codex", model: "m", data: { phase: "code" }, versions: hashes("cr", "ca", "otherCore", "otherInput") },
      { type: "task.done", taskId: "1.1", attempt: 1 },
    ]));
    expect(key(same.coder![0])).toEqual(key(u.coder![0])); // same role+additions, different core/input
    const roleChanged = roleUnits(run("rw", [
      { type: "step", taskId: "1.1", attempt: 1, role: "coder", harness: "codex", model: "m", data: { phase: "code" }, versions: hashes("cr-new", "ca") },
      { type: "task.done", taskId: "1.1", attempt: 1 },
    ]));
    expect(key(roleChanged.coder![0])).not.toEqual(key(u.coder![0]));
  });

  it("agrees with aggregate() on units and first pass", () => {
    const u = roleUnits(r);
    const a = aggregate([r]);
    for (const role of ["planner", "reviewer-verify", "coder", "reviewer-review"] as const) {
      expect(a.firstPass[role]).toMatchObject({ units: u[role]!.length, firstPass: u[role]!.filter((x) => x.firstPass).length });
    }
  });

  it("gives empty lists for a run with no events", () => {
    const u = roleUnits(run("empty", []));
    for (const role of ["planner", "reviewer-verify", "coder", "reviewer-review"]) expect(u[role]).toEqual([]);
  });
});
