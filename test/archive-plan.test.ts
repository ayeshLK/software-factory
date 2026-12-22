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

import { existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkTitle } from "../scripts/check-pr-title.js";
import { describe, expect, it } from "vitest";
import { COMMANDS, main } from "../src/cli.js";
import { openspecAvailable } from "../src/planning/select.js";
import { RunStore } from "../src/run/store.js";
import { runFiles } from "../src/trace/paths.js";
import { factoryDir } from "../src/workspace/git.js";
import { CONFIG, world, type World } from "./support/e2e.js";
import { sh } from "./support/git.js";

const HAS_OPENSPEC = await openspecAvailable();
const storeOf = async (w: World) => new RunStore(join(await factoryDir(w.repo), "runs"));
const lastRun = async (w: World) => (await storeOf(w)).list().at(-1)!;
const events = async (w: World, id: string) =>
  readFileSync(runFiles(await storeOf(w), id).events, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as { type: string; data?: Record<string, unknown> });

/** The host squash-merges a pull request's branch into main, which the user's local main has not pulled. */
async function squashMerge(w: World, branch: string, message: string): Promise<void> {
  const clone = mkdtempSync(join(tmpdir(), "host-"));
  await sh(clone, ["init", "-q", "-b", "main"]);
  await sh(clone, ["config", "user.email", "host@example.com"]);
  await sh(clone, ["config", "user.name", "Host"]);
  await sh(clone, ["remote", "add", "origin", w.bare]);
  await sh(clone, ["fetch", "-q", "origin"]);
  await sh(clone, ["reset", "-q", "--hard", "origin/main"]);
  await sh(clone, ["merge", "--squash", `origin/${branch}`]);
  await sh(clone, ["commit", "-qm", message]);
  await sh(clone, ["push", "-q", "origin", "main"]);
}

/** A repository whose main is on the host, and a finished OpenSpec run whose pull request is open. */
async function shippedRun(options: Parameters<typeof world>[0] = {}): Promise<{ w: World; id: string }> {
  const w = await world(options);
  await sh(w.repo, ["push", "-q", "origin", "main"]);
  expect(await main(["run", "add a slugify helper", "--planner", "openspec"], w.env())).toBe(0);
  return { w, id: await lastRun(w) };
}

describe.skipIf(!HAS_OPENSPEC)("archive-plan: archive the plan once its pull request has merged", () => {
  it("archives on a fresh branch from the merged base and opens a pull request that the policy lets through", async () => {
    const { w, id } = await shippedRun();
    const store = await storeOf(w);
    expect(w.prs).toHaveLength(1);
    w.clearOutput();
    await main(["status", id], w.env());
    expect(w.stdout()).toContain(`plan not archived: once the pull request is merged, run \`software-factory archive-plan ${id}\``);

    await squashMerge(w, `factory/${id}`, "feat: slugify (#1)");
    w.prState = () => ({ state: "merged" });
    w.asked.length = 0;
    w.clearOutput();
    expect(await main(["archive-plan", id], w.env())).toBe(0);

    expect(w.stdout()).toContain("archive pull request opened (low risk, auto)");
    expect(w.prs).toHaveLength(2);
    expect(w.prs[1]).toMatchObject({ head: `factory/${id}-archive`, base: "main" });
    // scenario: workspace-shipping/archive-title
    expect(w.prs[1]!.title).toBe("docs(openspec): archive add-slugify");
    expect(checkTitle(w.prs[1]!.title)).toBeNull(); // the repository's own title check accepts it
    expect(w.calls.publish).toBe(1); // only the run's pull request had text drafted, never the archive's
    expect(w.asked).toEqual([]); // low risk is mapped to auto: nobody was asked

    // The branch holds exactly one commit on top of the merged base: no commits of the original run.
    const ws = w.prs[1]!.cwd;
    expect(await sh(ws, ["log", "--format=%s", "origin/main..HEAD"])).toBe("archive plan add-slugify");
    expect(await sh(w.bare, ["rev-parse", `factory/${id}-archive`])).toBe(await sh(ws, ["rev-parse", "HEAD"]));
    expect(existsSync(join(ws, "openspec/changes/add-slugify"))).toBe(false);
    expect(readdirSync(join(ws, "openspec/changes/archive")).some((n) => n.endsWith("-add-slugify"))).toBe(true);
    expect(existsSync(join(ws, "openspec/specs/text-utils/spec.md"))).toBe(true);
    expect(await sh(w.repo, ["rev-parse", "main"])).not.toBe(await sh(w.bare, ["rev-parse", "main"])); // the user's branch was not moved

    // The run itself is untouched, and the trace says what happened, with metadata only.
    expect(store.load(id).state).toBe("done");
    const ev = await events(w, id);
    expect(ev.find((e) => e.type === "archive.pr")?.data).toEqual({ url: "https://example.test/pr/2", change: "add-slugify" });
    expect(ev.filter((e) => e.type === "approval").at(-1)?.data).toMatchObject({ by: "policy", automated: true });
    expect(JSON.stringify(ev.filter((e) => e.type.startsWith("archive")))).not.toContain("slugify(");
    w.clearOutput();
    await main(["status", id], w.env());
    expect(w.stdout()).not.toContain("plan not archived");
  });

  it("refuses, and archives nothing, while the pull request is open, closed unmerged, or unreadable", async () => {
    const { w, id } = await shippedRun();
    const before = await sh(w.bare, ["branch", "--list"]);
    for (const [state, text] of [
      [{ state: "open" }, "still open"],
      [{ state: "closed" }, "closed without merging"],
      [{ state: "unreadable", reason: "gh: not signed in" }, "gh: not signed in"],
    ] as const) {
      w.prState = () => state;
      w.clearOutput();
      expect(await main(["archive-plan", id], w.env())).toBe(1);
      expect(w.stderr()).toContain(text);
    }
    expect(w.prs).toHaveLength(1);
    expect(await sh(w.bare, ["branch", "--list"])).toBe(before);
  });

  it("refuses a run that is not done, or that never had a pull request", async () => {
    const { w, id } = await shippedRun();
    const store = await storeOf(w);
    const run = store.load(id);
    w.prState = () => ({ state: "merged" });
    store.save({ ...run, pullRequestUrl: undefined });
    expect(await main(["archive-plan", id], w.env())).toBe(1);
    expect(w.stderr()).toContain("has no pull request");
    store.save({ ...run, state: "failed" });
    w.clearOutput();
    expect(await main(["archive-plan", id], w.env())).toBe(1);
    expect(w.stderr()).toContain("only a done run's plan can be archived");
  });

  it("can be run again once the archive has merged: it says so and changes nothing", async () => {
    const { w, id } = await shippedRun();
    w.prState = () => ({ state: "merged" });
    await squashMerge(w, `factory/${id}`, "feat: slugify (#1)");
    expect(await main(["archive-plan", id], w.env())).toBe(0);
    await squashMerge(w, `factory/${id}-archive`, "chore: archive (#2)");
    w.clearOutput();
    expect(await main(["archive-plan", id], w.env())).toBe(0);
    expect(w.stdout()).toContain("already archived");
    expect(w.prs).toHaveLength(2);
  });

  it("asks people when the policy says so for what the archive touches, and opens nothing if one says no", async () => {
    // A project that treats openspec/ as sensitive: archiving is high risk and needs two different people.
    const config = { ...CONFIG, risk: { sensitivePaths: ["openspec/**"] } };
    const { w, id } = await shippedRun({ config });
    await squashMerge(w, `factory/${id}`, "feat: slugify (#1)");
    w.prState = () => ({ state: "merged" });
    w.asked.length = 0;
    w.decisions.push((r) => ({ approved: false, by: "ayesh", at: "2026-01-01T00:00:00Z", comment: `no: ${r.title.slice(0, 8)}` }));
    w.clearOutput();
    expect(await main(["archive-plan", id], w.env())).toBe(1);
    expect(w.asked.map((r) => [r.kind, r.reviewerIndex, r.risk?.level])).toEqual([["ship", 0, "high"]]);
    expect(w.stdout()).toContain("not opened: rejected by ayesh");
    expect(w.prs).toHaveLength(1);

    w.asked.length = 0;
    expect(await sh(w.repo, ["branch", "--list", `factory/${id}-archive`])).toBe(""); // the refusal left nothing behind: a retry works
    expect(await main(["archive-plan", id], w.env())).toBe(0);
    expect(w.asked.map((r) => [r.kind, r.reviewerIndex])).toEqual([["ship", 0], ["ship", 1]]);
    expect(w.prs).toHaveLength(2);
  });

  it("says there is nothing to archive for the built-in planner, without asking the host anything", async () => {
    const w = await world();
    expect(await main(["run", "add a slugify helper", "--planner", "builtin"], w.env())).toBe(0);
    const id = await lastRun(w);
    w.prState = () => { throw new Error("the host must not be asked"); };
    w.clearOutput();
    expect(await main(["archive-plan", id], w.env())).toBe(0);
    expect(w.stdout()).toContain("nothing to archive");
    expect(w.prs).toHaveLength(1);
  });

  it("is a documented command", () => {
    expect(COMMANDS.find((c) => c.name === "archive-plan")).toMatchObject({ usage: "archive-plan <run>" });
  });
});
