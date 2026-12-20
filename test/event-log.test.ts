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

import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { EventLog } from "../src/trace/log.js";

const mk = () => new EventLog(join(mkdtempSync(join(tmpdir(), "ev-")), "events.jsonl"), "r1", { factory: "0.0.0" });

describe("event log", () => {
  it("only appends: earlier bytes never change and seq increases", () => {
    const log = mk();
    log.append({ type: "gate", gate: "tests", ok: false });
    const before = readFileSync(log.path, "utf8");
    log.append({ type: "attempt", taskId: "T1", attempt: 2 });
    const after = readFileSync(log.path, "utf8");
    expect(after.startsWith(before)).toBe(true);
    expect(statSync(log.path).size).toBeGreaterThan(before.length);
    expect(log.read().map((e) => e.seq)).toEqual([1, 2]);
  });

  it("links a retry to the gate failure that caused it", () => {
    const log = mk();
    const failure = log.append({ type: "gate", taskId: "T1", attempt: 1, gate: "tests", ok: false, evidenceRef: "ev/1.txt" });
    const retry = log.append({ type: "attempt", taskId: "T1", attempt: 2, parent: failure.seq });
    expect(retry.parent).toBe(failure.seq);
  });

  it("continues numbering after a reopen and records version attribution", () => {
    const log = mk();
    log.append({ type: "step", role: "coder", harness: "codex", model: "m", versions: { harnessCli: "codex-cli 0.177.4", promptHashes: { core: "abc" } }, sessionRef: null });
    const reopened = new EventLog(log.path, "r1", { factory: "0.0.0" });
    const e = reopened.append({ type: "step" });
    expect(e.seq).toBe(2);
    const first = reopened.read()[0]!;
    expect(first.versions).toEqual({ factory: "0.0.0", harnessCli: "codex-cli 0.177.4", promptHashes: { core: "abc" } });
    expect(first.sessionRef).toBeNull();
  });

  it("rejects an invalid event instead of writing it", () => {
    const log = mk();
    expect(() => log.append({ type: "" })).toThrow();
    expect(log.read()).toEqual([]);
  });
});
