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
import { describe, expect, it } from "vitest";
import { checkTitle } from "../scripts/check-pr-title.js";
import type { HarnessAdapter, StepRequest, StepResult } from "../src/harness/types.js";
import { BudgetsSchema } from "../src/schemas/config.js";
import { draftPullRequestText, fallbackTitle, parseDraft, validatePullRequestText } from "../src/workspace/pr-text.js";
import { setup, write } from "./support/pipeline.js";

const good = { title: "feat(pipeline): give superseded tests an owner", description: "The reviewer now owns tests a plan makes obsolete." };
const reply = (d: unknown) => JSON.stringify(d);

/** A publisher that answers each call with the next scripted reply (a function may also touch the workspace). */
function publisher(replies: ((req: StepRequest) => string)[], opts: { fail?: boolean; throws?: boolean } = {}) {
  const prompts: string[] = [];
  const adapter: HarnessAdapter = {
    name: "claude",
    version: async () => "stub",
    run: async (req): Promise<StepResult> => {
      prompts.push(req.prompt);
      if (opts.throws) throw new Error("cannot start");
      const out = replies[Math.min(prompts.length - 1, replies.length - 1)]!(req);
      return { ok: !opts.fail, output: out, exitCode: opts.fail ? 1 : 0, timedOut: false, error: opts.fail ? "agent crashed" : undefined, sessionRef: { harness: "claude", sessionId: `p${prompts.length}` }, costUsd: 0.01, durationMs: 1, harnessVersion: "stub" };
    },
  };
  return { agent: { adapter, model: "sonnet" }, prompts };
}

async function draft(replies: ((req: StepRequest) => string)[], opts: { fail?: boolean; throws?: boolean; titlePattern?: string; maxCalls?: number } = {}) {
  const t = await setup();
  const p = publisher(replies, opts);
  const outcome = await draftPullRequestText({
    store: t.store, runId: t.runId, workspace: t.ws, plan: t.plan, publisher: p.agent, log: t.log,
    budgets: { ...BudgetsSchema.parse({}), maxCalls: opts.maxCalls ?? 60 }, titlePattern: opts.titlePattern,
  });
  return { t, p, outcome };
}

describe("validating pull request text", () => {
  it("accepts a conventional title and a short description, and works on plain strings", () => {
    expect(validatePullRequestText(good)).toEqual({ ok: true, problems: [] });
    expect(checkTitle(good.title)).toBeNull(); // the repository's own title check agrees
  });

  it.each([
    [{ ...good, title: "" }, "the title is empty"],
    [{ ...good, title: " feat: x" }, "leading or trailing spaces"],
    [{ ...good, title: "feat: x\nsecond line" }, "single line"],
    [{ ...good, title: `feat: ${"x".repeat(100)}` }, "keep it to 100"],
    [{ ...good, description: "y".repeat(4001) }, "keep it to 4000"],
  ])("rejects a malformed draft: %#", (d, problem) => {
    const r = validatePullRequestText(d);
    expect(r.ok).toBe(false);
    expect(r.problems.join(" ")).toContain(problem);
  });

  // scenario: workspace-shipping/breaking-change-marker
  it("rejects a breaking-change marker in the title or the description, which only a person may declare", () => {
    expect(validatePullRequestText({ ...good, title: "feat(cli)!: drop a flag" }).problems.join(" ")).toContain("breaking change");
    expect(validatePullRequestText({ ...good, description: "BREAKING CHANGE: the flag is gone" }).ok).toBe(false);
    expect(validatePullRequestText({ ...good, description: "BREAKING-CHANGE: the flag is gone" }).ok).toBe(false);
    expect(validatePullRequestText({ ...good, title: "feat: say hi!" }).ok).toBe(true); // "!" after the colon is just text
  });

  // scenario: workspace-shipping/title-pattern
  it("holds the title to the project's pattern when one is set, and names the pattern", () => {
    const options = { titlePattern: "^(feat|fix)(\\(.+\\))?: " };
    expect(validatePullRequestText(good, options).ok).toBe(true);
    const r = validatePullRequestText({ ...good, title: "docs: more words" }, options);
    expect(r.ok).toBe(false);
    expect(r.problems.join(" ")).toContain(options.titlePattern);
  });

  it("parses the publisher's reply and says what is wrong with an unusable one", () => {
    expect(parseDraft(`Here you go:\n${reply(good)}`)).toEqual(good);
    expect(parseDraft("no json here")).toContain("no JSON");
    expect(parseDraft("{nope}")).toContain("could not be parsed");
    expect(parseDraft(reply({ title: "x" }))).toContain('"description"');
  });
});

describe("drafting the pull request text", () => {
  it("uses a valid first draft and asks once", async () => {
    const { p, outcome, t } = await draft([() => reply(good)]);
    expect(outcome).toMatchObject({ drafted: true, drafts: 1, text: good });
    expect(p.prompts).toHaveLength(1);
    expect(p.prompts[0]).toContain("PHASE: PUBLISH");
    expect(p.prompts[0]).toContain(t.plan.name);
    expect(t.run().calls).toBeGreaterThanOrEqual(1);
  });

  // scenario: workspace-shipping/invalid-title-is-sent-back-once
  it("sends an invalid draft back once with the reason, and uses a valid second draft", async () => {
    const { p, outcome } = await draft([() => reply({ ...good, title: "factory: add a thing" + "x".repeat(100) }), () => reply(good)]);
    expect(outcome).toMatchObject({ drafted: true, drafts: 2, text: good });
    expect(p.prompts[1]).toContain("YOUR PREVIOUS DRAFT WAS REJECTED");
    expect(p.prompts[1]).toContain("keep it to 100");
  });

  // scenario: workspace-shipping/publisher-fails
  it("falls back to a chore title with a note when the second draft is invalid too", async () => {
    const { outcome, p, t } = await draft([() => reply({ ...good, title: "feat!: breaking" })]);
    expect(p.prompts).toHaveLength(2);
    expect(outcome).toMatchObject({ drafted: false, drafts: 2, text: { title: fallbackTitle(t.plan), description: "" } });
    expect(outcome.note).toContain("The pull request text was not drafted");
    expect(outcome.note).toContain("breaking change");
    expect(checkTitle(outcome.text.title)).toBeNull();
  });

  it("falls back, without asking again, when the step fails or cannot run, or the reply is not JSON twice", async () => {
    const failed = await draft([() => ""], { fail: true });
    expect(failed.outcome).toMatchObject({ drafted: false, drafts: 1 });
    expect(failed.outcome.note).toContain("the step failed: agent crashed");
    const thrown = await draft([() => ""], { throws: true });
    expect(thrown.outcome).toMatchObject({ drafted: false });
    expect(thrown.outcome.note).toContain("cannot start");
    const noJson = await draft([() => "I could not decide"]);
    expect(noJson.outcome).toMatchObject({ drafted: false, drafts: 2 });
  });

  it("falls back without calling the publisher when the call budget is spent", async () => {
    const { outcome, p } = await draft([() => reply(good)], { maxCalls: 0 });
    expect(p.prompts).toHaveLength(0);
    expect(outcome).toMatchObject({ drafted: false, drafts: 0 });
    expect(outcome.note).toContain("call budget");
  });

  // scenario: role-execution/publisher-cannot-write
  it("undoes a change the read-only publisher makes and counts that draft as invalid", async () => {
    const { outcome, p, t } = await draft([(req) => { write(req.cwd, "stray.txt", "x"); return reply(good); }, () => reply(good)]);
    expect(existsSync(join(t.ws.path, "stray.txt"))).toBe(false);
    expect(p.prompts[1]).toContain("You changed files (stray.txt)");
    expect(outcome).toMatchObject({ drafted: true, drafts: 2 });
  });

  // scenario: workspace-shipping/trace-holds-metadata-only
  it("records the outcome, the draft count and the title length, but never the text", async () => {
    const { t } = await draft([() => reply({ title: good.title, description: "SECRET-DESCRIPTION" })]);
    const event = t.events().find((e) => e.gate === "pr-text")!;
    expect(event).toMatchObject({ ok: true, data: { drafts: 1, fallback: false, titleLength: good.title.length } });
    const all = JSON.stringify(t.events());
    expect(all).not.toContain("SECRET-DESCRIPTION");
    expect(all).not.toContain(good.title);
    expect(t.events().find((e) => e.role === "publisher")).toMatchObject({ type: "step", data: { phase: "publish" } });
  });
});
