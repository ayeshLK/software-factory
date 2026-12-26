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

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { beforeEach, describe, expect, it } from "vitest";
import { boardLogic } from "../src/control-plane/board.js";
import { handle } from "../src/control-plane/server.js";
import { RunStore } from "../src/run/store.js";

/* eslint-disable @typescript-eslint/no-explicit-any */
const logic = (name: string): any => runInNewContext(`${boardLogic}\n;${name}`, {});

const waiting = (o: Record<string, unknown> = {}) => ({
  id: "run-1",
  state: "awaiting_human",
  resumeTo: "building",
  driving: false,
  waiting: true,
  ...o,
});

/** Every name the actions turn on, whether they come as a list or as an object of flags. */
const flags = (v: any): string[] => {
  if (typeof v === "string") return [v.toLowerCase()];
  if (Array.isArray(v)) return v.flatMap(flags);
  if (v && typeof v === "object") {
    return Object.entries(v).flatMap(([k, x]) => (x === true ? [k.toLowerCase()] : flags(x)));
  }
  return [];
};

const strings = (v: any): string[] =>
  typeof v === "string" ? [v] : v && typeof v === "object" ? Object.values(v).flatMap(strings) : [];

const commandsIn = (v: any): string[] => strings(v).filter((s) => s.startsWith("software-factory"));

/** Whether a validation result accepts the decision, and what it says if not. */
const verdict = (r: any): { valid: boolean; message: string } => {
  if (typeof r === "boolean") return { valid: r, message: "" };
  if (typeof r === "string") return { valid: r === "", message: r };
  const message = strings(r).join(" ");
  const flag = r?.valid ?? r?.ok;
  return { valid: typeof flag === "boolean" ? flag : !(r?.error ?? r?.message), message };
};

const TOKEN = "a".repeat(64);
const PORT = 43214;
let store: RunStore;

beforeEach(() => {
  store = new RunStore(join(mkdtempSync(join(tmpdir(), "sf-cp-dec-")), "runs"), () => new Date(Date.UTC(2026, 0, 1)));
});

const get = async (path: string): Promise<string> => {
  const r = (await handle(
    { method: "GET", path, headers: { host: `127.0.0.1:${PORT}` } } as never,
    { store, token: TOKEN, port: PORT } as never,
  )) as unknown as { body: unknown };
  return typeof r.body === "string" ? r.body : Buffer.isBuffer(r.body) ? r.body.toString("utf8") : "";
};

/** Body of the function defined at `from`, skipping its parameter list. */
const functionBody = (src: string, from: number): string => {
  const matching = (open: number, a: string, b: string): number => {
    let depth = 0;
    for (let i = open; i < src.length; i++) {
      if (src[i] === a) depth++;
      else if (src[i] === b && --depth === 0) return i;
    }
    return src.length;
  };
  const params = matching(src.indexOf("(", from), "(", ")");
  const open = src.indexOf("{", params);
  return src.slice(open, matching(open, "{", "}") + 1);
};

/** A call of `name`, not its definition in the shared board logic. */
const callOf = (name: string): RegExp => new RegExp(`(?<!function\\s)\\b${name}\\(`);

describe("decision buttons", () => {
  it("scenario: decision-buttons/buttons-for-a-waiting-run offers approve and reject", () => {
    const actions = flags(logic("cardActions")(waiting()));
    expect(actions).toContain("approve");
    expect(actions).toContain("reject");
    expect(actions.some((a) => a.includes("running"))).toBe(false);
  });

  it("scenario: decision-buttons/no-buttons-for-ship-approval keeps only the CLI commands", () => {
    const actions = flags(logic("cardActions")(waiting({ resumeTo: "shipping" })));
    expect(actions).not.toContain("approve");
    expect(actions).not.toContain("reject");
    expect(commandsIn(logic("decisionCommands")("run-1"))).toEqual([
      "software-factory approve run-1",
      "software-factory reject run-1",
    ]);
  });

  it("scenario: decision-buttons/no-buttons-while-driven marks the card as running", () => {
    const actions = flags(logic("cardActions")(waiting({ driving: true })));
    expect(actions).not.toContain("approve");
    expect(actions).not.toContain("reject");
    expect(actions.some((a) => a.includes("running"))).toBe(true);
  });

  it("scenario: decision-buttons/buttons-for-a-waiting-run, decision-buttons/no-buttons-while-driven are rendered by the script", async () => {
    const js = await get("/app.js");
    expect(js).toMatch(callOf("cardActions"));
    expect(js).toContain("Approve");
    expect(js).toContain("Reject");
    expect(js).toMatch(/Running(…|\\u2026|\.\.\.)/);
  });
});

describe("decision dialog", () => {
  it("scenario: decision-dialog/blank-name-not-sent rejects a blank name and says it is required", () => {
    const validate = logic("validateDecision");
    for (const name of ["", "   "]) {
      const result = verdict(validate({ name, reason: "" }));
      expect(result.valid, JSON.stringify(name)).toBe(false);
      expect(result.message).toMatch(/name.*required|required.*name|enter.*name/i);
    }
    expect(verdict(validate({ name: "Ada", reason: "" })).valid).toBe(true);
  });

  it("scenario: decision-dialog/reason-too-long rejects 501 characters but not 500", () => {
    const validate = logic("validateDecision");
    const tooLong = verdict(validate({ name: "Ada", reason: "x".repeat(501) }));
    expect(tooLong.valid).toBe(false);
    expect(tooLong.message).toMatch(/reason.*(long|500)|too long/i);
    expect(verdict(validate({ name: "Ada", reason: "x".repeat(500) })).valid).toBe(true);
  });

  it("scenario: decision-dialog/blank-name-not-sent is validated in a dialog with a prefilled name field", async () => {
    const js = await get("/app.js");
    const all = (await get("/")) + js;
    expect(js).toMatch(callOf("validateDecision"));
    expect(js).toContain("/api/whoami");
    for (const text of ["Your name", "Reason", "Confirm", "Cancel"]) expect(all).toContain(text);
  });
});

describe("plan approval left to the terminal", () => {
  it("scenario: plan-approval-left-to-the-terminal/plan-approval-command gives the resume command", () => {
    const commands = logic("planApprovalCommands");
    const run = { id: "run-2", state: "awaiting_plan_approval", driving: false };
    expect(commandsIn(commands(run))).toEqual(["software-factory resume run-2"]);
    expect(commandsIn(commands({ ...run, driving: true }))).toEqual([]);
  });

  it("scenario: plan-approval-left-to-the-terminal/plan-approval-command is shown with a terminal note", async () => {
    const js = await get("/app.js");
    expect(js).toMatch(callOf("planApprovalCommands"));
    expect(js).toMatch(/answer(ed)?\b[^"'`]*\bterminal|terminal[^"'`]*\banswer/i);
  });
});

describe("dashboard requests", () => {
  it("scenario: requests-that-read-change-nothing/only-decision-posts-from-the-dashboard", async () => {
    const js = await get("/app.js");
    const all = (await get("/")) + "\n" + js;
    expect(all).not.toMatch(/<form/i);
    expect(all).not.toContain("XMLHttpRequest");
    expect(all).not.toContain("WebSocket");
    expect(all).not.toContain("sendBeacon");
    expect(all).not.toMatch(/["'`](PUT|DELETE|PATCH)["'`]/i);

    // one request helper, which adds the token and the JSON content type
    expect(js.match(/\bfetch\b/g) ?? []).toHaveLength(1);
    const def = js.search(/function\s+api\s*\(|(?:const|let|var)\s+api\s*=/);
    expect(def, "an api helper is defined").toBeGreaterThanOrEqual(0);
    const body = functionBody(js, def);
    expect(body).toMatch(/\bfetch\b/);
    expect(body).toContain("Authorization");
    expect(body).toContain("Bearer");
    expect(body).toContain("Content-Type");
    expect(body).toContain("application/json");

    // POST is asked for only where a decision or a finish is sent
    const posts = [...js.matchAll(/method\s*:\s*["'`]POST["'`]/g)];
    expect(posts.length).toBeGreaterThan(0);
    expect(js).toMatch(/\/finish\b/); // the finish path is one of the POST paths
    for (const post of posts) {
      expect(js.slice(Math.max(0, post.index - 300), post.index + 300)).toMatch(/approve|reject|finish|decision/i);
    }
  });
});
