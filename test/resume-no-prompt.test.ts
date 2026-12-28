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

import { existsSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { CliChannel } from "../src/approval/channel.js";
import * as channelModule from "../src/approval/channel.js";
import { helpText, main } from "../src/cli.js";
import { approveRun } from "../src/orchestrator/drive.js";
import { RunStore } from "../src/run/store.js";
import { readEvents } from "../src/trace/events.js";
import { runFiles } from "../src/trace/paths.js";
import { factoryDir } from "../src/workspace/git.js";
import { CONFIG, world, type World } from "./support/e2e.js";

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

describe("resume --no-prompt and the coder's kept text", () => {
  const MARK = "CODER-WORDS-4471";

  /** A run stopped at the retry limit, whose coder replied with, or failed with, the marker. */
  async function stopped(failed: boolean) {
    const w = await world({ config: { ...CONFIG, budgets: { maxCalls: 60, maxRetriesPerTask: 0 } } });
    w.script.badCode = () => true;
    const base = w.env().adapters!;
    const env = () => w.env({
      adapters: {
        ...base,
        codex: {
          ...base.codex,
          run: async (req) => {
            const result = await base.codex.run(req);
            return failed ? { ...result, ok: false, error: MARK } : { ...result, output: MARK };
          },
        },
      },
    });
    await main(["run", "add a slugify helper"], env()).catch(() => 1);
    const id = (await storeOf(w)).list().at(-1)!;
    const printed = async (...args: string[]) => {
      w.clearOutput();
      await main(args, env());
      return w.stdout() + w.stderr();
    };
    /** What the dashboard does: approve, then leave the run to a resume that cannot prompt. */
    const approve = async () => void (await approveRun({ store: await storeOf(w) }, id, { by: "ayesh", via: "dashboard" }));
    return { id, printed, approve };
  }

  // scenario: a-resume-that-cannot-prompt-does-not-print-the-coder-s-text/reply, a-resume-that-cannot-prompt-does-not-print-the-coder-s-text/error-of-a-failed-step
  it.each([false, true])("names the file and the status command instead of the text (failed step: %s)", async (failed) => {
    const r = await stopped(failed);
    await r.approve();
    const output = await r.printed("resume", r.id, "--no-prompt");
    expect(output).toContain("evidence/1.1-coder-last.txt");
    expect(output).toContain(`software-factory status ${r.id}`);
    expect(output).not.toContain(MARK);
  });

  // scenario: a-resume-that-cannot-prompt-does-not-print-the-coder-s-text/other-commands
  it("still shows the text to status and to a resume that can prompt", async () => {
    const r = await stopped(false);
    expect(await r.printed("status", r.id)).toContain(MARK);
    await r.approve();
    expect(await r.printed("resume", r.id)).toContain(MARK);
  });
});
