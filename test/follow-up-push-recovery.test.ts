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

import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { main } from "../src/cli.js";
import { coreLayer } from "../src/prompts/core.js";
import { startFollowUp } from "../src/run/follow-up.js";
import { RunStore } from "../src/run/store.js";
import { EventLog } from "../src/trace/log.js";
import { runFiles } from "../src/trace/paths.js";
import { factoryDir } from "../src/workspace/git.js";
import { world } from "./support/e2e.js";
import { put, sh } from "./support/git.js";

async function setup(duringCode: (clone: string) => Promise<void>) {
  const w = await world();
  await sh(w.repo, ["push", "-q", "origin", "main"]);
  expect(await main(["run", "add a slugify helper"], w.env())).toBe(0);
  const store = new RunStore(join(await factoryDir(w.repo), "runs"));
  const id = store.list().at(-1)!;
  const { path, branch } = store.load(id).workspace!;
  const log = new EventLog(runFiles(store, id).events, id, { factory: "0.0.0" });
  const clone = mkdtempSync(join(tmpdir(), "sf-push-recovery-"));
  await sh(clone, ["clone", "-q", "--branch", branch, w.bare, "."]);
  await sh(clone, ["config", "user.email", "person@example.test"]);
  await sh(clone, ["config", "user.name", "Person"]);
  const push = () => sh(clone, ["push", "-q", "origin", branch]);
  const remoteHead = () => sh(w.bare, ["rev-parse", `refs/heads/${branch}`]);

  const env = w.env();
  const adapters = env.adapters!;
  const comment = {
    id: "IC_one", body: "Please rename the helper.", url: "https://example.test/pr/1#comment-IC_one",
    createdAt: "2026-01-01T00:00:00Z", author: { login: "someone", bot: false },
  };
  const cli = (command: string) => main([command, id], w.env({
    adapters: {
      claude: {
        ...adapters.claude,
        run: async (req) => {
          const result = await adapters.claude.run(req);
          if (!req.system.includes(coreLayer("reviewer.triage"))) return result;
          return {
            ...result,
            output: JSON.stringify({
              comments: [{ id: comment.id, decision: "fix", kind: "other", request: "Rename the helper.", explanation: "asked for" }],
            }),
          };
        },
      },
      codex: {
        ...adapters.codex,
        run: async (req) => {
          const original = readFileSync(join(req.cwd, "lib.js"), "utf8");
          put(req.cwd, "lib.js", original.replace("exports.f1 = () => 1;", "const firstValue = () => 1;\nexports.f1 = firstValue;"));
          await duringCode(clone);
          await push();
          return {
            ok: true, output: "implemented", exitCode: 0, timedOut: false, durationMs: 1,
            sessionRef: { harness: "codex", sessionId: "follow-up" }, costUsd: null, harnessVersion: "stub-1",
          };
        },
      },
    },
    prClient: {
      ...env.prClient!,
      facts: async () => ({ state: "open", mergeable: "mergeable", threads: [], reviews: [], comments: [comment] }),
    },
  }));

  startFollowUp(store, id, { maxRounds: 3, log });
  expect(await cli("resume"), w.stderr()).toBe(0);
  return { clone, path, push, remoteHead, cli, log, load: () => store.load(id) };
}

it("scenario: the-final-checks-and-policy-guard-every-push/final-checks-fail - passing commands cannot replace a lost scenario claim", async () => {
  const d = await setup(async (clone) => {
    const tests = (await sh(clone, ["ls-files", "test"])).split("\n");
    for (const test of tests) {
      put(clone, test, readFileSync(join(clone, test), "utf8").replace(/^\/\/ scenario: .*\n/m, ""));
    }
    await sh(clone, ["commit", "-qam", "Remove the scenario claims"]);
  });

  expect(d.load()).toMatchObject({ state: "awaiting_human", reason: expect.stringContaining("scenarios not claimed") });
  expect(await d.remoteHead()).toBe(await sh(d.clone, ["rev-parse", "HEAD"]));
  expect(d.log.read().filter((e) => e.gate === "final-verification").at(-1)?.ok).toBe(true);
  expect(d.log.read().filter((e) => e.gate === "final-traceability").at(-1)?.ok).toBe(false);
});

it("scenario: the-branch-is-brought-up-to-date-without-rewriting-it/commit-pushed-during-the-round - approval integrates a revert of the conflicting commit", async () => {
  const d = await setup(async (clone) => {
    const original = readFileSync(join(clone, "lib.js"), "utf8");
    put(clone, "lib.js", original.replace("exports.f1 = () => 1;", "exports.f1 = function () { return 1; };"));
    await sh(clone, ["commit", "-qam", "Change the same helper"]);
  });

  expect(d.load()).toMatchObject({ state: "awaiting_human", reason: expect.stringContaining("could not merge") });
  expect(await d.remoteHead()).toBe(await sh(d.clone, ["rev-parse", "HEAD"]));
  await sh(d.clone, ["revert", "--no-edit", "HEAD"]);
  await d.push();
  const reverted = await d.remoteHead();

  expect(await d.cli("approve")).toBe(0);
  expect(d.load().state).toBe("done");
  expect(await d.remoteHead()).toBe(await sh(d.path, ["rev-parse", "HEAD"]));
  await sh(d.path, ["merge-base", "--is-ancestor", reverted, "HEAD"]);
  expect(readFileSync(join(d.path, "lib.js"), "utf8")).toContain("exports.f1 = firstValue;");
});
