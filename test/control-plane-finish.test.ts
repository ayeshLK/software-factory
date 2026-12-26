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

// The dashboard's finish endpoint: success, refusals and request checks, with the worktree and branch checked on disk.
// The server is given the same kind of finish function `serve` builds on finishRun.

import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { main } from "../src/cli.js";
import { handle } from "../src/control-plane/server.js";
import { finishRun } from "../src/orchestrator/finish.js";
import { acquireRunLock } from "../src/run/lock.js";
import { RunStore } from "../src/run/store.js";
import { runFiles } from "../src/trace/paths.js";
import { factoryDir } from "../src/workspace/git.js";
import type { PullRequestClient } from "../src/workspace/ship.js";
import { world } from "./support/e2e.js";
import { put, sh } from "./support/git.js";
import { planFixture } from "./support/workspace.js";

const TOKEN = "c".repeat(64);
const PORT = 43213;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const GOOD = { host: `127.0.0.1:${PORT}`, authorization: `Bearer ${TOKEN}`, origin: ORIGIN, "content-type": "application/json" };
const CLOCK = "2026-02-03T04:05:06.000Z";
const branchOf = (id: string) => `factory/${id}`;

const withoutKey = (headers: Record<string, string>, key: string): Record<string, string> =>
  Object.fromEntries(Object.entries(headers).filter(([k]) => k !== key));

async function hasBranch(repo: string, name: string): Promise<boolean> {
  return (await sh(repo, ["branch", "--list", name])) !== "";
}

/** The worktree paths git lists for a repository. */
async function worktrees(repo: string): Promise<string[]> {
  return (await sh(repo, ["worktree", "list", "--porcelain"]))
    .split("\n")
    .filter((line) => line.startsWith("worktree "))
    .map((line) => line.slice("worktree ".length));
}

/** What a refused request must leave alone: the run file, the worktree and the branch. */
async function state(store: RunStore, id: string, repo: string) {
  const ws = store.load(id).workspace;
  return {
    runJson: readFileSync(runFiles(store, id).run, "utf8"),
    worktree: ws ? existsSync(ws.path) : false,
    branch: await hasBranch(repo, branchOf(id)),
  };
}

/** A code host that must never be asked: for runs that never opened a pull request. */
const noHost: PullRequestClient = {
  create: async () => {
    throw new Error("no pull request should be opened");
  },
  state: async () => {
    throw new Error("the code host should not be asked");
  },
  facts: async () => {
    throw new Error("the code host should not be asked");
  },
  permission: async () => "write",
  reply: async () => undefined,
};

/** The finish function the dashboard is given: finishRun, as the dashboard runs it, with a fixed clock. */
function finisherFor(deps: { repo: string; home: string; store: RunStore; prClient: PullRequestClient }) {
  return (runId: string, name: string) => finishRun({ ...deps, clock: () => new Date(CLOCK) }, runId, { by: name, via: "dashboard" });
}

/** A pipeline run that reached done and opened its pull request on the stub host. */
async function doneRun(merged = true) {
  const w = await world();
  expect(await main(["run", "add a slugify helper"], w.env())).toBe(0);
  const store = new RunStore(join(await factoryDir(w.repo), "runs"));
  const id = store.list().at(-1)!;
  const run = store.load(id);
  expect(run).toMatchObject({ state: "done", pullRequestUrl: "https://example.test/pr/1" });
  if (merged) w.prState = () => ({ state: "merged" });
  const finish = finisherFor({ repo: w.repo, home: w.home, store, prClient: w.env().prClient! });
  return { w, store, id, path: run.workspace!.path, finish };
}

interface Ctx {
  store: RunStore;
  finish?: (runId: string, name: string) => Promise<unknown>;
}

/** Sends one request through the handler, as the server does, and returns its status and body text. */
async function send(ctx: Ctx, method: string, path: string, headers: Record<string, string>, body?: string): Promise<{ status: number; text: string }> {
  const r = (await handle({ method, path, headers, body } as never, { ...ctx, token: TOKEN, port: PORT } as never)) as unknown as {
    status: number;
    body: unknown;
  };
  const b = r.body;
  const text = typeof b === "string" ? b : Buffer.isBuffer(b) ? b.toString("utf8") : b === undefined ? "" : JSON.stringify(b);
  return { status: r.status, text };
}

const finishPost = (ctx: Ctx, id: string, body: string, headers: Record<string, string> = GOOD) =>
  send(ctx, "POST", `/api/runs/${id}/finish`, headers, body);

describe("POST /api/runs/<run>/finish", () => {
  // scenario: finish-endpoint/finish-from-the-dashboard
  it("scenario: finish-endpoint/finish-from-the-dashboard finishes a merged run with a 200 summary, names Ada and the dashboard, and removes its worktree and branch", async () => {
    const { w, store, id, path, finish } = await doneRun();
    const r = await finishPost({ store, finish }, id, JSON.stringify({ name: "Ada" }));
    expect(r.status).toBe(200);
    const summary = JSON.parse(r.text) as Record<string, unknown>;
    expect(summary).toMatchObject({ id, state: "done" });
    expect(store.load(id).finished).toMatchObject({ by: "Ada", via: "dashboard" });
    expect(typeof summary.finishedAt).toBe("string");
    expect(summary.finishedAt).toBe(store.load(id).finished!.completedAt);
    expect(existsSync(path)).toBe(false);
    expect(await worktrees(w.repo)).not.toContain(path);
    expect(await hasBranch(w.repo, branchOf(id))).toBe(false);
  });

  // scenario: finish-endpoint/finish-with-a-blank-name
  it("scenario: finish-endpoint/finish-with-a-blank-name answers 400 for a blank or over-long name and changes nothing", async () => {
    const { w, store, id, path, finish } = await doneRun();
    const before = await state(store, id, w.repo);
    for (const name of ["  ", "", "x".repeat(101)]) {
      const r = await finishPost({ store, finish }, id, JSON.stringify({ name }));
      expect(r.status).toBe(400);
    }
    expect(await state(store, id, w.repo)).toEqual(before);
    expect(existsSync(path)).toBe(true);
  });

  // scenario: finish-endpoint/finish-an-unknown-run
  it("scenario: finish-endpoint/finish-an-unknown-run answers 404 for a run that does not exist", async () => {
    const store = new RunStore(join(mkdtempSync(join(tmpdir(), "sf-finish-")), "runs"));
    const r = await finishPost({ store, finish: async () => { throw new Error("finish must not run for an unknown run"); } }, "does-not-exist", JSON.stringify({ name: "Ada" }));
    expect(r.status).toBe(404);
  });
});

describe("finish refusals from the dashboard", () => {
  // scenario: finish-refusals/refused-by-the-server
  it("scenario: finish-refusals/refused-by-the-server answers 409 with the reason for a run that is still building, and changes nothing", async () => {
    const f = await planFixture();
    f.store.move(f.runId, "building");
    const before = await state(f.store, f.runId, f.ws.repo);
    const finish = finisherFor({ repo: f.ws.repo, home: mkdtempSync(join(tmpdir(), "finish-home-")), store: f.store, prClient: noHost });
    const r = await finishPost({ store: f.store, finish }, f.runId, JSON.stringify({ name: "Ada" }));
    expect(r.status).toBe(409);
    expect(r.text).toContain("building");
    expect(await state(f.store, f.runId, f.ws.repo)).toEqual(before);
  });

  // scenario: finish-refusals/refused-by-the-server
  it("scenario: finish-refusals/refused-by-the-server answers 409 with the pull request address for a done run whose pull request is open, and changes nothing", async () => {
    const { w, store, id, finish } = await doneRun(false);
    const before = await state(store, id, w.repo);
    const r = await finishPost({ store, finish }, id, JSON.stringify({ name: "Ada" }));
    expect(r.status).toBe(409);
    expect(r.text).toContain("https://example.test/pr/1");
    expect(await state(store, id, w.repo)).toEqual(before);
  });

  // scenario: finish-refusals/refused-by-the-server
  it("scenario: finish-refusals/refused-by-the-server answers 409 saying the run is already running when a live process holds its driver lock, and changes nothing", async () => {
    const { w, store, id, finish } = await doneRun();
    const before = await state(store, id, w.repo);
    const release = acquireRunLock(store, id, "cli");
    try {
      const r = await finishPost({ store, finish }, id, JSON.stringify({ name: "Ada" }));
      expect(r.status).toBe(409);
      expect(r.text).toMatch(/already running/);
      expect(await state(store, id, w.repo)).toEqual(before);
    } finally {
      release();
    }
  });

  // scenario: finish-refusals/uncommitted-changes-stay-in-the-terminal
  it("scenario: finish-refusals/uncommitted-changes-stay-in-the-terminal answers 409 naming --discard even when the body asks to discard, and keeps the changes", async () => {
    const f = await planFixture();
    await sh(f.ws.path, ["add", "-A"]);
    await sh(f.ws.path, ["commit", "-qm", "the approved plan"]);
    f.store.save({ ...f.run(), state: "failed", reason: "stopped by a person" });
    put(f.ws.path, "notes/unsaved.txt", "not yet committed\n");
    const finish = finisherFor({ repo: f.ws.repo, home: mkdtempSync(join(tmpdir(), "finish-home-")), store: f.store, prClient: noHost });
    const r = await finishPost({ store: f.store, finish }, f.runId, JSON.stringify({ name: "Ada", discard: true }));
    expect(r.status).toBe(409);
    expect(r.text).toContain("--discard");
    expect(readFileSync(join(f.ws.path, "notes/unsaved.txt"), "utf8")).toBe("not yet committed\n");
    expect(f.store.load(f.runId).state).toBe("failed");
    expect(existsSync(f.ws.path)).toBe(true);
  });
});

describe("request checks on the finish path", () => {
  // scenario: decision-request-checks/finish-request-checks
  it("scenario: decision-request-checks/finish-request-checks answers 401, 403 and 415 for a missing token, a foreign or missing origin, and a text body, and changes nothing", async () => {
    const { w, store, id, path, finish } = await doneRun();
    const before = await state(store, id, w.repo);
    const ctx = { store, finish };
    const body = JSON.stringify({ name: "Ada" });
    expect((await finishPost(ctx, id, body, withoutKey(GOOD, "authorization"))).status).toBe(401);
    expect((await finishPost(ctx, id, body, { ...GOOD, origin: "http://attacker.example" })).status).toBe(403);
    expect((await finishPost(ctx, id, body, withoutKey(GOOD, "origin"))).status).toBe(403);
    expect((await finishPost(ctx, id, body, { ...GOOD, "content-type": "text/plain" })).status).toBe(415);
    expect(await state(store, id, w.repo)).toEqual(before);
    expect(existsSync(path)).toBe(true);
  });
});
