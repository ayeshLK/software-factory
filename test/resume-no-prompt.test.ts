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

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { CliChannel } from "../src/approval/channel.js";
import * as channelModule from "../src/approval/channel.js";
import { helpText, main } from "../src/cli.js";
import { RunStore } from "../src/run/store.js";
import { readEvents } from "../src/trace/events.js";
import { runFiles } from "../src/trace/paths.js";
import { factoryDir } from "../src/workspace/git.js";
import { sh } from "./support/git.js";
import { world, type World } from "./support/e2e.js";

const storeOf = async (w: World) => new RunStore(join(await factoryDir(w.repo), "runs"));
const approvals = (store: RunStore, id: string) => readEvents(runFiles(store, id).events).filter((e) => e.type === "approval");

describe("resume --no-prompt", () => {
  it("scenario: resume-without-a-prompt/plan-gate-reached-without-a-prompt, missing-prompt-is-not-a-decision/no-prompt-at-the-plan-gate", async () => {
    const w = await world();
    // A rejected plan with feedback: the run resumes into planning.
    w.decisions.push(() => ({ approved: false, by: "ayesh", at: "t", comment: "split it" }));
    expect(await main(["run", "add a slugify helper"], w.env())).toBe(0);
    const store = await storeOf(w);
    const id = store.list().at(-1)!;
    expect(store.load(id).state).toBe("planning");
    const asked = w.asked.length;
    const before = approvals(store, id).length;
    w.clearOutput();

    expect(await main(["resume", id, "--no-prompt"], w.env())).toBe(0);
    expect(store.load(id).state).toBe("awaiting_plan_approval");
    expect(w.asked).toHaveLength(asked);
    expect(approvals(store, id)).toHaveLength(before);
    expect(existsSync(join(runFiles(store, id).dir, "plan-feedback.txt"))).toBe(false);
    expect(w.calls.code).toBe(0);
    expect(w.stdout()).toContain(`resume ${id}`);
  });

  it("scenario: resume-without-a-prompt/ship-approval-reached-without-a-prompt", async () => {
    const w = await world();
    w.decisions.push(
      (r) => ({ approved: true, by: "ayesh", at: "2026-01-01T00:00:00Z", comment: r.kind }),
      () => {
        throw new Error("terminal went away");
      },
    );
    const coder = w.env().adapters!.codex;
    const original = coder.run.bind(coder);
    coder.run = async (req) => {
      const r = await original(req);
      if (req.prompt.includes("task 1.1") || req.prompt.includes("TASK 1.1")) {
        mkdirSync(join(req.cwd, "src/auth"), { recursive: true });
        writeFileSync(join(req.cwd, "src/auth/login.js"), "exports.login = () => true;\n");
      }
      return r;
    };
    await main(["run", "add a slugify helper"], w.env()).catch(() => 1);
    const store = await storeOf(w);
    const id = store.list().at(-1)!;
    expect(store.load(id)).toMatchObject({ state: "awaiting_human", resumeTo: "shipping" });
    expect(w.prs).toHaveLength(0);
    const asked = w.asked.length;
    const before = approvals(store, id).length;

    expect(await main(["resume", id, "--no-prompt"], w.env())).toBe(0);
    expect(store.load(id)).toMatchObject({ state: "awaiting_human", resumeTo: "shipping" });
    expect(w.prs).toHaveLength(0);
    expect(w.asked).toHaveLength(asked);
    expect(approvals(store, id)).toHaveLength(before);
    void sh;
    void readFileSync;
  });

  it("scenario: resume-without-a-prompt/listed-in-help", () => {
    const line = helpText().split("\n").find((l) => /\bresume <run>/.test(l));
    expect(line ?? helpText()).toContain("--no-prompt");
  });

  it("scenario: missing-prompt-is-not-a-decision/closed-input-still-rejects", async () => {
    // A missing prompt is not a decision: the no-prompt channel never answers...
    const NoPromptChannel = (channelModule as Record<string, unknown>).NoPromptChannel as new () => { request(r: unknown): Promise<unknown> };
    await expect(new NoPromptChannel().request({ kind: "plan", runId: "r", title: "T", summary: "S", reviewerIndex: 0, alreadyApprovedBy: [] })).rejects.toBeDefined();
    // ...while a terminal prompt that was shown and got end of input still rejects.
    const input = new PassThrough();
    input.end("");
    const decision = await new CliChannel({ input, output: new PassThrough() }).request({ kind: "plan", runId: "r", title: "T", summary: "S", reviewerIndex: 0, alreadyApprovedBy: [] });
    expect(decision.approved).toBe(false);
  });
});
