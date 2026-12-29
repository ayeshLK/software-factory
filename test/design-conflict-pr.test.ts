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

// The pull request lists the conflicts with the design that were reconsidered during the run.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { main } from "../src/cli.js";
import type { StepRequest, StepResult } from "../src/harness/types.js";
import { RunStore } from "../src/run/store.js";
import { PlanSchema } from "../src/schemas/plan.js";
import { factoryDir } from "../src/workspace/git.js";
import { buildPullRequestBody } from "../src/workspace/ship.js";
import { CONFIG, world } from "./support/e2e.js";

const HEADING = "### Conflicts with the design";

/** The body split into the text that markdown renders and the text inside code fences. */
function split(markdown: string) {
  const outside: string[] = [];
  const inside: string[] = [];
  let fence = "";
  for (const line of markdown.split("\n")) {
    const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (!fence && mark) fence = mark[1]!;
    else if (fence && mark && mark[1]![0] === fence[0] && mark[1]!.length >= fence.length && !mark[2]!.trim()) fence = "";
    else (fence ? inside : outside).push(line);
  }
  return { outside: outside.join("\n"), inside: inside.join("\n"), open: fence !== "" };
}

/** The conflicts section, from its heading to the next heading that is not inside a fence. */
function section(body: string): string {
  const lines = body.split("\n");
  const start = lines.indexOf(HEADING);
  expect(start, body).toBeGreaterThanOrEqual(0);
  let end = start + 1;
  while (end < lines.length) {
    const soFar = split(lines.slice(start, end).join("\n"));
    if (!soFar.open && (/^#{1,3} /.test(lines[end]!) || lines[end] === "_Opened by software-factory._")) break;
    end++;
  }
  return lines.slice(start, end).join("\n");
}

const plan = PlanSchema.parse({
  version: 1, name: "slug-tools", purpose: "Add slug helpers.", risk: "low", assumptions: [],
  requirements: [{ id: "R1", name: "slug", text: "SHALL slug", scenarios: [{ id: "S1", name: "a", when: "w", then: "t" }] }],
  tasks: [{ id: "7.3", description: "do it" }],
  verificationCommands: [{ name: "test", command: "npm test" }],
});
const summary = { plan, tasks: [{ id: "7.3", description: "do it", status: "done" }], verification: [{ name: "test", ok: true }], effectiveRisk: "medium" };

type Ending = "withdrawn" | "kept" | "taken" | "restarted";
const conflict = (ending: Ending, over: { taskId?: string; line?: string; request?: string } = {}) => ({
  taskId: "7.3", line: "Slugs are ASCII only.", request: "transliterate accented letters", ending, ...over,
});
const bodyWith = (...conflicts: ReturnType<typeof conflict>[]) => buildPullRequestBody({ ...summary, conflicts } as Parameters<typeof buildPullRequestBody>[0]);

const WITHDREW = /withdr[ae]w/i;
const KEPT = /\bkept\b|\bkeep(s|ing)?\b/i;
const DEPARTS = /depart/i;
const RESTARTED = /restart|start(ed|ing)?\b[^\n]*\b(again|over)/i;

describe("the pull request body lists reported conflicts", () => {
  it.each([
    // scenario: the-pull-request-lists-reported-conflicts/conflict-withdrawn
    ["withdrawn", WITHDREW],
    // scenario: the-pull-request-lists-reported-conflicts/design-kept
    ["kept", KEPT],
    // scenario: the-pull-request-lists-reported-conflicts/departure-recorded
    ["taken", DEPARTS],
    // scenario: the-pull-request-lists-reported-conflicts/task-started-again
    ["restarted", RESTARTED],
  ] as const)("shows the task, line, request and ending of a %s conflict", (ending, says) => {
    const part = section(bodyWith(conflict(ending)));
    const { outside, inside } = split(part);

    expect(outside).toContain("7.3");
    expect(inside).toContain("Slugs are ASCII only.");
    expect(inside).toContain("transliterate accented letters");
    expect(outside).not.toContain("Slugs are ASCII only.");
    expect(outside).not.toContain("transliterate accented letters");
    expect(outside).toMatch(says);
    for (const other of [WITHDREW, DEPARTS, RESTARTED].filter((o) => o !== says)) expect(outside).not.toMatch(other);
  });

  // scenario: the-pull-request-lists-reported-conflicts/departure-recorded
  it("says that a person accepted the departure, and leaves the effective risk alone", () => {
    const body = bodyWith(conflict("taken"));
    const { outside } = split(section(body));

    expect(outside).toMatch(DEPARTS);
    expect(outside).toMatch(/person/i);
    expect(outside).toMatch(/accept/i);
    const risk = (text: string) => split(text).outside.split("\n").filter((l) => /risk/i.test(l));
    expect(risk(body)).toEqual(risk(buildPullRequestBody(summary)));
  });

  // scenario: the-pull-request-lists-reported-conflicts/design-kept
  it("lists each conflict of several", () => {
    const part = section(bodyWith(
      conflict("kept", { taskId: "4.1", line: "FIRST-LINE", request: "FIRST-REQUEST" }),
      conflict("kept", { taskId: "5.2", line: "SECOND-LINE", request: "SECOND-REQUEST" }),
    ));
    for (const text of ["FIRST-LINE", "FIRST-REQUEST", "SECOND-LINE", "SECOND-REQUEST"]) expect(split(part).inside).toContain(text);
    for (const task of ["4.1", "5.2"]) expect(split(part).outside).toContain(task);
  });

  // scenario: the-pull-request-lists-reported-conflicts/design-kept
  it("lets a code fence and a mention in the line or the request take no effect outside the fence", () => {
    const line = "Use ``` or ~~~~~ fences, ask @octocat <img src=x>";
    const request = ["```", "@hubot please", "~~~", "~~~~~~~~", "## INJECTED-HEADING", "```", "@monalisa"].join("\n");
    const body = bodyWith(conflict("kept", { line, request }));
    const { outside, inside, open } = split(body);

    expect(body).toContain(HEADING);
    expect(open).toBe(false);
    for (const text of ["@octocat", "@hubot", "@monalisa", "<img", "INJECTED-HEADING"]) {
      expect(inside, text).toContain(text);
      expect(outside, text).not.toContain(text);
    }
    expect(outside).toContain("### Verification");
    expect(outside).toContain("_Opened by software-factory._");
  });

  // scenario: the-pull-request-lists-reported-conflicts/design-kept
  it("cuts the line and the request to 500 characters each", () => {
    // Letters the rest of the body does not use.
    const body = bodyWith(conflict("kept", { line: "Q".repeat(900), request: `${"Z".repeat(300)}\n${"J".repeat(900)}` }));
    const count = (letter: string) => split(section(body)).inside.split(letter).length - 1;

    expect(count("Q")).toBeGreaterThanOrEqual(490);
    expect(count("Q")).toBeLessThanOrEqual(500);
    expect(count("Z")).toBe(300);
    expect(count("J")).toBeGreaterThanOrEqual(185);
    expect(count("J")).toBeLessThanOrEqual(200);
  });

  // scenario: the-pull-request-lists-reported-conflicts/no-conflicts
  it("has a section only when there is a conflict", () => {
    expect(bodyWith(conflict("kept"))).toContain(HEADING);
    for (const body of [buildPullRequestBody(summary), bodyWith()]) {
      expect(body).not.toMatch(/conflict/i);
    }
  });

  // scenario: the-pull-request-lists-reported-conflicts/conflict-withdrawn
  it("is described in docs/configuration.md", () => {
    expect(readFileSync("docs/configuration.md", "utf8")).toContain("Conflicts with the design");
  });
});

/** A list item of the fixture's design.md, without its marker. */
const LINE = "Slugs are ASCII only.";
const REPORT = `I left the code as it is.\nCONFLICT: design.md, "${LINE}"`;
const CONTESTED = "CONTESTED-REQUEST: transliterate accented letters";
const APPROVE = JSON.stringify({ approve: true, comments: "", concerns: [] });
const REJECT = JSON.stringify({ approve: false, comments: CONTESTED, concerns: [] });
const WITHDRAWN = JSON.stringify({ approve: true, comments: "", concerns: [], conflict: "withdrawn" });
const INSISTED = JSON.stringify({ approve: false, comments: "", concerns: [], conflict: "insisted", request: CONTESTED });

/**
 * A whole run with stub agents. With `conflicting`, task 1.1 is rejected once and the coder reports a conflict.
 * With `again`, the coder reports the same line in its next step too, and the reviewer replies `again`.
 */
async function wholeRun(options: { conflicting: boolean; reconsider?: string; again?: string }) {
  const w = await world({ config: { ...CONFIG, budgets: { maxCalls: 80, maxRetriesPerTask: 3 } } });
  const base = w.env().adapters!;
  let coded = 0;
  let reviewed = 0;
  let reconsidered = 0;
  const reply = (output: string): StepResult => ({ ok: true, output, exitCode: 0, timedOut: false, sessionRef: { harness: "claude", sessionId: "s" }, costUsd: 0.01, durationMs: 1, harnessVersion: "stub-1" });
  const adapters = {
    claude: {
      ...base.claude!,
      run: async (req: StepRequest) => {
        if (req.role === "planner" || req.role === "publisher" || /^PHASE: (VERIFY|JUDGE)/.test(req.prompt)) return base.claude!.run(req);
        if (req.prompt.startsWith("PHASE: RECONSIDER")) return reply(++reconsidered > 1 && options.again ? options.again : (options.reconsider ?? INSISTED));
        return reply(++reviewed === 1 && options.conflicting ? REJECT : APPROVE);
      },
    },
    codex: {
      ...base.codex!,
      run: async (req: StepRequest) => {
        const reports = ++coded === 2 ? options.conflicting : coded === 3 && options.again !== undefined;
        return reports ? reply(REPORT) : base.codex!.run(req);
      },
    },
  };
  const env = () => w.env({ adapters });
  expect(await main(["run", "add a slugify helper"], env()), w.stderr()).toBe(0);
  const store = new RunStore(join(await factoryDir(w.repo), "runs"));
  const id = store.list().at(-1)!;
  return {
    w,
    run: () => store.load(id),
    reconsidered: () => reconsidered,
    approve: (...args: string[]) => main(["approve", id, ...args], env()),
    body: () => {
      expect(store.load(id).state, w.stderr()).toBe("done");
      expect(w.prs).toHaveLength(1);
      return w.prs[0]!.body;
    },
  };
}

const riskLine = (body: string) => body.split("\n").find((l) => l.startsWith("**Effective risk:**"));

describe("a whole run's pull request", () => {
  // scenario: the-pull-request-lists-reported-conflicts/conflict-withdrawn
  it("lists a withdrawn request, showing the comments the coder answered", async () => {
    const r = await wholeRun({ conflicting: true, reconsider: WITHDRAWN });
    const { outside, inside } = split(section(r.body()));

    expect(outside).toContain("1.1");
    expect(inside).toContain(LINE);
    expect(inside).toContain(CONTESTED);
    expect(outside).toMatch(WITHDREW);
  });

  // scenario: the-pull-request-lists-reported-conflicts/design-kept
  it("lists a conflict where a person kept the design", async () => {
    const r = await wholeRun({ conflicting: true });
    expect(await r.approve("--keep-design"), r.w.stderr()).toBe(0);
    const { outside, inside } = split(section(r.body()));

    expect(outside).toContain("1.1");
    expect(inside).toContain(LINE);
    expect(inside).toContain(CONTESTED);
    expect(outside).toMatch(KEPT);
    expect(outside).not.toMatch(DEPARTS);
  });

  // scenario: the-pull-request-lists-reported-conflicts/design-kept
  it("lists the conflict a person settled and the repeated request dropped later, each with its own request", async () => {
    const second = "SECOND-REQUEST: leave accented letters as they are";
    const insisted = (request: string, comments: string) => JSON.stringify({ approve: false, comments, concerns: [], conflict: "insisted", request });
    const r = await wholeRun({ conflicting: true, reconsider: insisted(CONTESTED, "OTHER-CHANGE: name the pattern"), again: insisted(second, "") });
    expect(await r.approve("--keep-design"), r.w.stderr()).toBe(0);
    const part = section(r.body());
    const { outside, inside } = split(part);
    const count = (text: string, what: string | RegExp) => text.split(what).length - 1;

    expect(r.reconsidered()).toBe(2);
    expect(count(inside, LINE)).toBe(2);
    expect(count(inside, CONTESTED)).toBe(1);
    expect(count(inside, second)).toBe(1);
    expect(inside.indexOf(CONTESTED)).toBeLessThan(inside.indexOf(second));

    // Each entry names its task and its ending, as two kept conflicts do in a body built directly.
    const kept = (request: string) => conflict("kept", { taskId: "1.1", line: LINE, request });
    const one = split(section(bodyWith(kept(CONTESTED)))).outside;
    const two = split(section(bodyWith(kept(CONTESTED), kept(second)))).outside;
    for (const what of ["1.1", new RegExp(KEPT.source.replace("(s|ing)", "(?:s|ing)"), "i")]) {
      expect(count(two, what), String(what)).toBeGreaterThan(count(one, what));
      expect(count(outside, what), String(what)).toBe(count(two, what));
    }
    expect(outside).not.toMatch(WITHDREW);
    expect(outside).not.toMatch(DEPARTS);
    expect(outside).not.toMatch(RESTARTED);
  });

  // scenario: the-pull-request-lists-reported-conflicts/departure-recorded
  it("records an accepted departure without changing the effective risk", async () => {
    const plain = await wholeRun({ conflicting: false });
    const r = await wholeRun({ conflicting: true });
    expect(await r.approve("--take-review"), r.w.stderr()).toBe(0);
    const body = r.body();
    const { outside, inside } = split(section(body));

    expect(inside).toContain(LINE);
    expect(outside).toMatch(DEPARTS);
    expect(outside).toMatch(/person/i);
    expect(outside).toMatch(/accept/i);
    expect(riskLine(body)).toBeDefined();
    expect(riskLine(body)).toBe(riskLine(plain.body()));
    expect(plain.body()).not.toMatch(/conflicts with the design/i);
  });

  // scenario: the-pull-request-lists-reported-conflicts/task-started-again
  it("lists a conflict that ended by starting the task again", async () => {
    const r = await wholeRun({ conflicting: true });
    expect(await r.approve(), r.w.stderr()).toBe(0);
    const { outside, inside } = split(section(r.body()));

    expect(inside).toContain(LINE);
    expect(inside).toContain(CONTESTED);
    expect(outside).toMatch(RESTARTED);
  });
});
