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

import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { main } from "../src/cli.js";
import { acquireRunLock, isRunDriven } from "../src/run/lock.js";
import { RunStore } from "../src/run/store.js";
import { factoryDir } from "../src/workspace/git.js";
import { world, type World } from "./support/e2e.js";

const DEAD_PID = 2147483646;

function freshStore(): RunStore {
  const store = new RunStore(mkdtempSync(join(tmpdir(), "sf-lock-")));
  store.create("r1", []);
  return store;
}
const lockFile = (store: RunStore, id: string) => join(store.dir(id), "driver.lock");
const storeOf = async (w: World) => new RunStore(join(await factoryDir(w.repo), "runs"));

describe("run driver lock: unit", () => {
  // scenario: one-driver-per-run/second-driver-refused
  it("refuses a second acquire while the first holder is alive", () => {
    const store = freshStore();
    const release = acquireRunLock(store, "r1", "cli");
    expect(isRunDriven(store, "r1")).toBe(true);
    expect(JSON.parse(readFileSync(lockFile(store, "r1"), "utf8"))).toMatchObject({ pid: process.pid, via: "cli" });
    expect(() => acquireRunLock(store, "r1", "cli")).toThrow(/already running/);
    release();
  });

  // scenario: one-driver-per-run/stale-lock-ignored
  it("takes over a lock whose process is not alive", () => {
    const store = freshStore();
    writeFileSync(lockFile(store, "r1"), JSON.stringify({ pid: DEAD_PID, startedAt: "2026-01-01T00:00:00Z", via: "cli" }));
    expect(isRunDriven(store, "r1")).toBe(false);
    const release = acquireRunLock(store, "r1", "cli");
    expect(JSON.parse(readFileSync(lockFile(store, "r1"), "utf8")).pid).toBe(process.pid);
    release();
  });

  // scenario: one-driver-per-run/lock-released-on-stop
  it("releases the lock so it can be taken again", () => {
    const store = freshStore();
    acquireRunLock(store, "r1", "cli")();
    expect(isRunDriven(store, "r1")).toBe(false);
    expect(existsSync(lockFile(store, "r1"))).toBe(false);
    acquireRunLock(store, "r1", "dashboard")();
  });

  it("reports no run driven when there is no lock", () => {
    expect(isRunDriven(freshStore(), "r1")).toBe(false);
  });
});

describe("run driver lock: CLI", () => {
  async function waitingAtPlan(w: World): Promise<{ id: string; store: RunStore }> {
    w.decisions.push(() => {
      throw new Error("terminal closed");
    });
    expect(await main(["run", "add a slugify helper"], w.env())).toBe(1);
    const store = await storeOf(w);
    const id = store.list().at(-1)!;
    w.clearOutput();
    return { id, store };
  }

  // scenario: one-driver-per-run/second-driver-refused
  it("refuses resume while a live process holds the lock, and leaves the run unchanged", async () => {
    const w = await world();
    const { id, store } = await waitingAtPlan(w);
    writeFileSync(lockFile(store, id), JSON.stringify({ pid: process.pid, startedAt: "2026-01-01T00:00:00Z", via: "dashboard" }));
    const before = readFileSync(join(store.dir(id), "run.json"), "utf8");
    expect(await main(["resume", id], w.env())).toBe(1);
    expect(w.stderr()).toMatch(/already running/);
    expect(w.stderr()).toContain(id);
    expect(readFileSync(join(store.dir(id), "run.json"), "utf8")).toBe(before);
    expect(w.calls.code).toBe(0);
  });

  // scenario: one-driver-per-run/second-driver-refused
  it("refuses approve while a live process holds the lock", async () => {
    const w = await world({ config: { ...CONFIGLIKE(), budgets: { maxCalls: 60, maxRetriesPerTask: 1 } } });
    w.script.badCode = (task) => task === 1;
    expect(await main(["run", "add a slugify helper"], w.env())).toBe(0);
    const store = await storeOf(w);
    const id = store.list().at(-1)!;
    expect(store.load(id).state).toBe("awaiting_human");
    writeFileSync(lockFile(store, id), JSON.stringify({ pid: process.pid, startedAt: "2026-01-01T00:00:00Z", via: "dashboard" }));
    const before = readFileSync(join(store.dir(id), "run.json"), "utf8");
    w.clearOutput();
    expect(await main(["approve", id], w.env())).toBe(1);
    expect(w.stderr()).toMatch(/already running/);
    expect(readFileSync(join(store.dir(id), "run.json"), "utf8")).toBe(before);
  });

  // scenario: one-driver-per-run/stale-lock-ignored, one-driver-per-run/lock-released-on-stop
  it("takes over a stale lock, continues the run, and releases the lock when done", async () => {
    const w = await world();
    const { id, store } = await waitingAtPlan(w);
    writeFileSync(lockFile(store, id), JSON.stringify({ pid: DEAD_PID, startedAt: "2026-01-01T00:00:00Z", via: "cli" }));
    expect(await main(["resume", id], w.env())).toBe(0);
    expect(store.load(id).state).toBe("done");
    expect(isRunDriven(store, id)).toBe(false);
    expect(existsSync(lockFile(store, id))).toBe(false);
  });

  // scenario: one-driver-per-run/lock-released-on-stop
  it("releases the lock after run ends waiting for a person", async () => {
    const w = await world({ config: { ...CONFIGLIKE(), budgets: { maxCalls: 60, maxRetriesPerTask: 1 } } });
    w.script.badCode = (task) => task === 1;
    expect(await main(["run", "add a slugify helper"], w.env())).toBe(0);
    const store = await storeOf(w);
    const id = store.list().at(-1)!;
    expect(store.load(id).state).toBe("awaiting_human");
    expect(existsSync(lockFile(store, id))).toBe(false);
    expect(isRunDriven(store, id)).toBe(false);
  });

  // scenario: one-driver-per-run/lock-released-on-stop
  it("releases the lock after resume fails with an error", async () => {
    const w = await world();
    const { id, store } = await waitingAtPlan(w);
    w.decisions.push(() => {
      throw new Error("terminal closed again");
    });
    expect(await main(["resume", id], w.env())).toBe(1);
    expect(w.stderr()).toContain("terminal closed again");
    expect(existsSync(lockFile(store, id))).toBe(false);
    expect(isRunDriven(store, id)).toBe(false);
  });

  // scenario: one-driver-per-run/lock-released-on-stop
  it("releases the lock after approve continues a waiting run to done", async () => {
    const w = await world({ config: { ...CONFIGLIKE(), budgets: { maxCalls: 60, maxRetriesPerTask: 1 } } });
    let broken = true;
    w.script.badCode = (task) => broken && task === 1;
    expect(await main(["run", "add a slugify helper"], w.env())).toBe(0);
    const store = await storeOf(w);
    const id = store.list().at(-1)!;
    broken = false;
    expect(await main(["approve", id], w.env())).toBe(0);
    expect(store.load(id).state).toBe("done");
    expect(existsSync(lockFile(store, id))).toBe(false);
  });
});

function CONFIGLIKE() {
  return {
    roles: { planner: { harness: "claude", model: "opus" }, coder: { harness: "codex", model: "gpt-6.2-sol" }, reviewer: { harness: "claude", model: "sonnet" } },
    policy: { low: "auto", medium: "human", high: "human_plus_reviewer" },
  };
}
