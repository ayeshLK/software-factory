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

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { main } from "../src/cli.js";
import { coreLayer } from "../src/prompts/core.js";
import { startFollowUp } from "../src/run/follow-up.js";
import { RunStore } from "../src/run/store.js";
import { EventLog } from "../src/trace/log.js";
import { runFiles } from "../src/trace/paths.js";
import { factoryDir } from "../src/workspace/git.js";
import { CONFIG, world } from "./support/e2e.js";
import { breakableTest } from "./support/flag.js";
import { put, sh } from "./support/git.js";

async function waitingRound(makeFix: boolean) {
  const w = await world({ config: CONFIG });
  const flag = breakableTest();
  onTestFinished(flag.cleanup);
  await sh(w.repo, ["push", "-q", "origin", "main"]);
  expect(await main(["run", "add a slugify helper"], w.env()), w.stderr()).toBe(0);
  const store = new RunStore(join(await factoryDir(w.repo), "runs"));
  const id = store.list().at(-1)!;
  const { branch, path } = store.load(id).workspace!;

  // Make a human commit outside the run worktree and push it to the pull request branch.
  await sh(w.repo, ["switch", "-qc", "human-update", branch]);
  put(w.repo, "human.txt", "a person's change\n");
  put(w.repo, "test/zz-flag.test.js", flag.source); // passes until the round's review breaks it
  await sh(w.repo, ["add", "human.txt", "test/zz-flag.test.js"]);
  await sh(w.repo, ["commit", "-qm", "Human update"]);
  const pushed = await sh(w.repo, ["rev-parse", "HEAD"]);
  await sh(w.repo, ["push", "-q", "origin", `HEAD:refs/heads/${branch}`]);
  if (!makeFix) put(w.repo, ".software-factory/config.json", JSON.stringify({ ...CONFIG, budgets: { ...CONFIG.budgets, maxCalls: 1 } }));

  const env = w.env();
  const { claude, codex } = env.adapters!;
  const comment = {
    id: "IC_fix", body: "Please tidy up.", url: "https://example.test/pr/1#comment",
    createdAt: "2026-01-01T00:00:00Z", author: { login: "someone", bot: false },
  };
  const log = new EventLog(runFiles(store, id).events, id, { factory: "0.0.0" });
  startFollowUp(store, id, { maxRounds: 3, log });
  expect(await main(["resume", id], {
    ...env,
    prClient: {
      ...env.prClient!,
      facts: async () => ({ state: "open", mergeable: "mergeable", threads: [], reviews: [], comments: [comment] }),
    },
    adapters: {
      claude: {
        ...claude,
        run: async (request) => {
          const result = await claude.run(request);
          if (!request.system?.includes(coreLayer("reviewer.triage"))) {
            // The round's own checks pass until its review is done; then the final checks fail and the round waits for a person.
            if (request.privilege === "read-only") flag.breakIt();
            return result;
          }
          return {
            ...result,
            output: JSON.stringify({ comments: makeFix ? [{ id: comment.id, decision: "fix", kind: "other", request: "Tidy up." }] : [] }),
          };
        },
      },
      codex: {
        ...codex,
        run: async (request) => {
          const result = await codex.run(request);
          put(request.cwd, "round.js", "// round changes\n");
          return result;
        },
      },
    },
  }), w.stderr()).toBe(0);
  expect(store.load(id)).toMatchObject({ state: "awaiting_human", followUp: { active: { remoteHead: pushed } } });
  w.clearOutput();
  return { w, id, path, pushed };
}

it.each([true, false])("scenario: a-person-can-end-a-waiting-round/round-rejected - retains the pushed human commit (round wrote a commit: %s)", async (makeFix) => {
  const { w, id, path, pushed } = await waitingRound(makeFix);
  const head = await sh(path, ["rev-parse", "HEAD"]);
  expect(head === pushed).toBe(!makeFix);

  expect(await main(["reject", id], w.env()), w.stderr()).toBe(0);

  expect(await sh(path, ["rev-parse", "HEAD"])).toBe(pushed);
  const refs = await sh(path, ["for-each-ref", "--format=%(objectname)", `refs/factory/${id}/`]);
  expect(refs).toBe(makeFix ? head : "");
  expect(w.stdout().includes("Unpushed commits are saved at")).toBe(makeFix);
});

it("scenario: a-person-can-end-a-waiting-round/round-rejected - preserves a partial merge resolution", async () => {
  const { w, id, path, pushed } = await waitingRound(true);
  put(w.repo, "round.js", "// base changes\n");
  await sh(w.repo, ["add", "round.js"]);
  await sh(w.repo, ["commit", "-qm", "Conflicting change"]);
  await expect(sh(path, ["merge", "--no-commit", "human-update"])).rejects.toThrow();
  expect(await sh(path, ["ls-files", "--unmerged"])).toContain("round.js");
  put(path, "round.js", "// partial resolution\n");

  expect(await main(["reject", id], w.env()), w.stderr()).toBe(0);

  expect(w.stdout()).toContain("git stash list");
  expect(await sh(path, ["rev-parse", "HEAD"])).toBe(pushed);
  expect(await sh(path, ["status", "--porcelain"])).toBe("");
  await expect(sh(path, ["rev-parse", "--verify", "MERGE_HEAD"])).rejects.toThrow();
  expect(await sh(path, ["show", "stash@{0}:round.js"])).toBe("// partial resolution");
});

it("scenario: a-person-can-end-a-waiting-round/round-rejected - stashes tracked and untracked work", async () => {
  const { w, id, path, pushed } = await waitingRound(true);
  put(path, "human.txt", "tracked work in progress\n");
  put(path, "draft.txt", "untracked work in progress\n");

  expect(await main(["reject", id], w.env()), w.stderr()).toBe(0);

  expect(w.stdout()).toContain("git stash list");
  expect(await sh(path, ["rev-parse", "HEAD"])).toBe(pushed);
  expect(await sh(path, ["status", "--porcelain"])).toBe("");
  await sh(path, ["stash", "apply"]);
  expect(readFileSync(join(path, "human.txt"), "utf8")).toBe("tracked work in progress\n");
  expect(readFileSync(join(path, "draft.txt"), "utf8")).toBe("untracked work in progress\n");
});
