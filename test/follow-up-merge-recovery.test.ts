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

import { join } from "node:path";
import { expect, it } from "vitest";
import { main } from "../src/cli.js";
import type { StepRequest } from "../src/harness/types.js";
import { startFollowUp } from "../src/run/follow-up.js";
import { RunStore } from "../src/run/store.js";
import { EventLog } from "../src/trace/log.js";
import { runFiles } from "../src/trace/paths.js";
import { factoryDir } from "../src/workspace/git.js";
import { world } from "./support/e2e.js";
import { put, sh } from "./support/git.js";

const NOTES = "notes.md";
const PLAN = "openspec/changes/add-slugify/design.md";

async function fixture(path: string, otherBaseFiles: Record<string, string> = {}) {
  const w = await world();
  await sh(w.repo, ["push", "-q", "origin", "main"]);
  expect(await main(["run", "add slugify"], w.env())).toBe(0);
  const store = new RunStore(join(await factoryDir(w.repo), "runs"));
  const id = store.list().at(-1)!;
  const { path: worktree } = store.load(id).workspace!;
  if (path !== PLAN) {
    put(worktree, path, "Branch notes\n");
    await sh(worktree, ["add", "--", path]);
    await sh(worktree, ["commit", "-qm", "Write branch notes"]);
  }
  const start = await sh(worktree, ["rev-parse", "HEAD"]);

  const moveBase = async (files: Record<string, string>) => {
    for (const [file, content] of Object.entries(files)) put(w.repo, file, content);
    await sh(w.repo, ["add", "--", ...Object.keys(files)]);
    await sh(w.repo, ["commit", "-qm", "Update base"]);
    await sh(w.repo, ["push", "-q", "origin", "main"]);
    return sh(w.repo, ["rev-parse", "HEAD"]);
  };
  const base = await moveBase({ [path]: "Base notes\n", ...otherBaseFiles });
  const log = new EventLog(runFiles(store, id).events, id, { factory: "0.0.0" });
  startFollowUp(store, id, { maxRounds: 3, log });

  const reviews: string[] = [];
  const drive = async (command: "resume" | "approve", code: (req: StepRequest) => Promise<void> = async () => {
    throw new Error("unexpected coder call");
  }) => {
    const env = w.env();
    const adapters = {
      claude: {
        ...env.adapters!.claude,
        run: async (req: StepRequest) => {
          reviews.push(req.prompt);
          return {
            ok: true, output: JSON.stringify({ approve: true, comments: "", concerns: [] }),
            exitCode: 0, timedOut: false, durationMs: 1, harnessVersion: "stub", sessionRef: null, costUsd: 0,
          };
        },
      },
      codex: {
        ...env.adapters!.codex,
        run: async (req: StepRequest) => {
          await code(req);
          return {
            ok: true, output: "resolved", exitCode: 0, timedOut: false,
            durationMs: 1, harnessVersion: "stub", sessionRef: null, costUsd: 0,
          };
        },
      },
    };
    w.clearOutput();
    expect(await main([command, id], w.env({
      adapters,
      prClient: {
        ...env.prClient!,
        facts: async () => ({ state: "open", mergeable: "conflicting", threads: [], reviews: [], comments: [] }),
      },
    })), w.stderr()).toBe(0);
    return store.load(id);
  };

  return { w, worktree, start, base, drive, reviews };
}

it("scenario: base-conflicts-are-resolved-by-a-merge/plan-conflict - approval fetches the corrected base", async () => {
  const d = await fixture(PLAN);
  expect(await d.drive("resume")).toMatchObject({ state: "awaiting_human", reason: expect.stringMatching(/plan/) });
  await sh(d.w.repo, ["revert", "--no-edit", d.base]);
  await sh(d.w.repo, ["push", "-q", "origin", "main"]);
  const correctedBase = await sh(d.w.repo, ["rev-parse", "HEAD"]);

  expect(await d.drive("approve")).toMatchObject({ state: "done", workspace: { baseCommit: correctedBase } });
  expect(await sh(d.worktree, ["show", "-s", "--format=%P", "HEAD"])).toBe(`${d.start} ${correctedBase}`);
});

it("scenario: base-conflicts-are-resolved-by-a-merge/source-file-conflict - approval keeps a person's merge commit", async () => {
  const d = await fixture(NOTES);
  expect(await d.drive("resume", async ({ cwd }) => {
    put(cwd, NOTES, "<<<<<<< HEAD\n=======\n>>>>>>> base\n");
  })).toMatchObject({ state: "awaiting_human" });

  await expect(sh(d.worktree, ["merge", "--no-ff", d.base])).rejects.toThrow();
  put(d.worktree, NOTES, "Branch notes\nBase notes\n");
  await sh(d.worktree, ["add", "--", NOTES]);
  await sh(d.worktree, ["commit", "-qm", "Resolve notes conflict by hand"]);
  const humanMerge = await sh(d.worktree, ["rev-parse", "HEAD"]);

  expect(await d.drive("approve")).toMatchObject({ state: "done", workspace: { baseCommit: d.base } });
  expect(await sh(d.worktree, ["rev-parse", "HEAD"])).toBe(humanMerge);
});

it("scenario: base-conflicts-are-resolved-by-a-merge/conflict-markers-left-behind, base-conflicts-are-resolved-by-a-merge/source-file-conflict - preserves a setext heading and reviews both parents before bulk changes", async () => {
  const d = await fixture(NOTES, { "bulk.txt": "x".repeat(70_000) + "\n" });
  const after = await d.drive("resume", async ({ cwd }) => {
    put(cwd, NOTES, "Merged notes\n============\nBranch notes\nBase notes\n");
  });
  expect(after.state).toBe("done");
  expect(d.reviews).toHaveLength(1);
  const prompt = d.reviews[0]!;
  const fullDiff = prompt.indexOf("FULL MERGE DIFF");
  expect(fullDiff).toBeGreaterThan(0);
  const resolutions = prompt.slice(0, fullDiff);
  expect(resolutions).toContain(`RESOLUTIONS AGAINST THE RUN BRANCH (${d.start})`);
  expect(resolutions).toContain(`RESOLUTIONS AGAINST THE BASE (${d.base})`);
  expect(resolutions.match(/\+Merged notes/g)).toHaveLength(2);
  expect(resolutions.match(/\+============/g)).toHaveLength(2);
});

it("scenario: base-conflicts-are-resolved-by-a-merge/source-file-conflict - oversized resolutions wait before review", async () => {
  const d = await fixture(NOTES);
  expect(await d.drive("resume", async ({ cwd }) => {
    put(cwd, NOTES, "x".repeat(70_000) + "\n");
  })).toMatchObject({ state: "awaiting_human", reason: expect.stringMatching(/too large/) });
  expect(d.reviews).toEqual([]);
  expect(await sh(d.worktree, ["rev-parse", "HEAD"])).toBe(d.start);
  expect(await sh(d.worktree, ["status", "--porcelain"])).toBe("");
});

it("scenario: base-conflicts-are-resolved-by-a-merge/source-file-conflict - discards a premature commit and retries from the original head", async () => {
  const d = await fixture(NOTES);
  const heads: string[] = [];
  const after = await d.drive("resume", async ({ cwd }) => {
    heads.push(await sh(cwd, ["rev-parse", "HEAD"]));
    put(cwd, NOTES, "Branch notes\nBase notes\n");
    if (heads.length === 1) {
      await sh(cwd, ["add", "--", NOTES]);
      await sh(cwd, ["commit", "-qm", "Premature merge"]);
    }
  });
  expect(after.state).toBe("done");
  expect(heads).toEqual([d.start, d.start]);
  expect(d.reviews).toHaveLength(1);
  expect(await sh(d.worktree, ["log", "-1", "--format=%s"])).toBe("Merge base branch main");
});
