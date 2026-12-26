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

import { describe, expect, it } from "vitest";
import type { HarnessAdapter, StepRequest, StepResult } from "../src/harness/types.js";
import { runChat, type ChatIO } from "../src/planning/chat.js";
import type { Style } from "../src/terminal/style.js";

// Acceptance tests for the planning chat layout, colours, message boundaries and
// first turns. The style is a local fixture built from the SGR codes in the plan,
// so these tests do not depend on the style module.

const ESC = String.fromCharCode(27);
const BEL = String.fromCharCode(7);
const LONG = "The planner keeps the conversation readable when a reply runs across several lines of the terminal.";
const PLANNER_PROMPT = "PLANNER PROMPT";

/** Marks a step that reports the start of an assistant text message. */
const MESSAGE = Symbol("message");
type Step = string | typeof MESSAGE | (() => void);
interface Turn {
  steps?: Step[];
  tokens?: { input?: number; output?: number };
  costUsd?: number | null;
  ok?: boolean;
  error?: string;
  sessionId?: string;
}

const same = (t: string): string => t;
const plainStyle: Style = { color: false, user: same, planner: same, success: same, warning: same, failure: same, dim: same, bold: same, italic: same, code: same };
const sgr = (codes: string, text: string): string => `${ESC}[${codes}m${text}${ESC}[0m`;
const colourStyle: Style = {
  color: true,
  user: (t) => sgr("36", t),
  planner: (t) => sgr("1;35", t),
  success: (t) => sgr("32", t),
  warning: (t) => sgr("33", t),
  failure: (t) => sgr("31", t),
  dim: (t) => sgr("2", t),
  bold: (t) => sgr("1", t),
  italic: (t) => sgr("3", t),
  code: (t) => sgr("34", t),
};

/** A fake harness adapter. Each chat turn plays the next entry of `turns` and records itself in `log`. */
function fakeAdapter(turns: Turn[], options: { name?: "claude" | "codex"; log?: string[] } = {}) {
  const name = options.name ?? "claude";
  const log = options.log ?? [];
  const requests: StepRequest[] = [];
  const interactive: string[] = [];
  const adapter: HarnessAdapter = {
    name,
    version: async () => "stub",
    run: async () => {
      throw new Error("run must not be used by the chat");
    },
    runInteractive: async () => {
      interactive.push("launched");
      throw new Error("the interactive program must never be launched");
    },
    chatTurn: async (req, onText, onMessage) => {
      const n = requests.length;
      requests.push(req);
      log.push("turn");
      const turn = turns[n] ?? {};
      for (const step of turn.steps ?? []) {
        if (step === MESSAGE) onMessage?.();
        else if (typeof step === "function") step();
        else onText(step);
      }
      const result: StepResult = {
        ok: turn.ok ?? true,
        output: "",
        exitCode: turn.ok === false ? 1 : 0,
        timedOut: false,
        error: turn.error,
        sessionRef: { harness: name, sessionId: turn.sessionId ?? "sess-1" },
        costUsd: turn.costUsd ?? null,
        tokens: turn.tokens,
        durationMs: 1,
        harnessVersion: "stub",
      };
      return result;
    },
  };
  return { adapter, requests, interactive };
}

/** A scripted terminal: reads come from `lines` (null ends the input) and every write is kept. */
function terminal(options: { lines: (string | null)[]; isTTY?: boolean; style?: Style; columns?: number; log?: string[]; onRead?: (readNumber: number) => void }) {
  let out = "";
  let columns = options.columns;
  const snapshots: string[] = [];
  const log = options.log ?? [];
  const lines = [...options.lines];
  const io: ChatIO = {
    readLine: async () => {
      const line = lines.length > 0 ? lines.shift()! : null;
      snapshots.push(out);
      log.push(`read:${line ?? "<end>"}`);
      options.onRead?.(snapshots.length);
      return line;
    },
    write: (t: string) => {
      out += t;
      log.push(`write:${t}`);
    },
    interrupt: new AbortController().signal,
    isTTY: options.isTTY,
    style: options.style,
    get columns() {
      return columns;
    },
  };
  return {
    io,
    log,
    snapshots,
    text: () => out,
    setColumns: (n: number) => {
      columns = n;
    },
  };
}

function request(over: Partial<StepRequest> = {}): StepRequest {
  return {
    role: "planner",
    prompt: PLANNER_PROMPT,
    system: "sys",
    cwd: process.cwd(),
    model: "stub",
    privilege: "plan-write",
    sessionId: "sess-1",
    ...over,
  };
}

/** Every CSI sequence in `text` with the index where it starts, its parameters and its final byte. */
function csiSequences(text: string): { index: number; end: number; params: string; final: string }[] {
  const found: { index: number; end: number; params: string; final: string }[] = [];
  for (let i = text.indexOf(ESC + "["); i >= 0; i = text.indexOf(ESC + "[", i + 1)) {
    let j = i + 2;
    while (j < text.length && text.charCodeAt(j) >= 0x30 && text.charCodeAt(j) <= 0x3f) j++;
    found.push({ index: i, end: j + 1, params: text.slice(i + 2, j), final: text[j] ?? "" });
  }
  return found;
}

function stripCsi(text: string): string {
  let out = "";
  let last = 0;
  for (const s of csiSequences(text)) {
    out += text.slice(last, s.index);
    last = s.end;
  }
  return out + text.slice(last);
}

/** The SGR parameters (split on `;`) of every colour code in `text`. */
function sgrParams(text: string): string[] {
  return csiSequences(text)
    .filter((s) => s.final === "m")
    .flatMap((s) => s.params.split(";"));
}

/** The SGR parameters written on the same line as `marker`, before it. */
function sgrBefore(raw: string, marker: string): string[] {
  const at = raw.indexOf(marker);
  expect(at).toBeGreaterThanOrEqual(0);
  const lineStart = raw.lastIndexOf("\n", at - 1) + 1;
  return sgrParams(raw.slice(lineStart, at));
}

/** The lines from the `Planner` label to the end of the output the chat showed so far. */
function fromPlanner(text: string): string[] {
  const lines = text.split("\n");
  const at = lines.indexOf("Planner");
  expect(at).toBeGreaterThanOrEqual(0);
  return lines.slice(at);
}

const cpLen = (s: string): number => [...s].length;

/**
 * The rows a terminal shows after `text` is written: printable text, CR, LF, backspace, cursor moves
 * (A, B, C, D, E, F, G) and erase codes (K, J), with OSC sequences skipped. Colour and other codes are ignored.
 */
function screen(text: string): string[] {
  const rows: string[][] = [[]];
  let row = 0;
  let col = 0;
  const cells = (r: number): string[] => (rows[r] ??= []);
  for (let i = 0; i < text.length; ) {
    const c = text[i]!;
    if (c === ESC && text[i + 1] === "[") {
      let j = i + 2;
      while (j < text.length && text.charCodeAt(j) >= 0x30 && text.charCodeAt(j) <= 0x3f) j++;
      const params = text.slice(i + 2, j).replace(/^\?/, "");
      const final = text[j] ?? "";
      const parsed = Number.parseInt(params, 10);
      const count = Number.isNaN(parsed) ? 1 : parsed;
      switch (final) {
        case "A": row = Math.max(0, row - count); cells(row); break;
        case "B": row += count; cells(row); break;
        case "E": row += count; col = 0; cells(row); break;
        case "F": row = Math.max(0, row - count); col = 0; cells(row); break;
        case "G": col = Math.max(0, count - 1); break;
        case "C": col += count; break;
        case "D": col = Math.max(0, col - count); break;
        case "K": {
          const line = cells(row);
          if (params === "2") line.length = 0;
          else if (params === "1") for (let k = 0; k <= col; k++) line[k] = " ";
          else line.length = Math.min(line.length, col);
          break;
        }
        case "J":
          if (params === "2") for (const line of rows) line.length = 0;
          else {
            cells(row).length = Math.min(cells(row).length, col);
            rows.length = row + 1;
          }
          break;
        default:
          break;
      }
      i = j + 1;
    } else if (c === ESC && text[i + 1] === "]") {
      let end = i + 2;
      while (end < text.length && text[end] !== BEL && !(text[end] === ESC && text[end + 1] === "\\")) end++;
      i = text[end] === BEL ? end + 1 : end + 2;
    } else if (c === ESC) {
      i += 2;
    } else {
      if (c === "\r") col = 0;
      else if (c === "\n") {
        row++;
        col = 0;
        cells(row);
      } else if (c === "\b") col = Math.max(0, col - 1);
      else if (c.charCodeAt(0) >= 0x20 && c.charCodeAt(0) !== 0x7f) {
        const line = cells(row);
        while (line.length < col) line.push(" ");
        line[col] = c;
        col++;
      }
      i++;
    }
  }
  return rows.map((line) => line.join("").trimEnd());
}

describe("planning chat: first turn and resume", () => {
  // scenario: planning-chat-inside-the-factory-cli/first-turn-starts-the-conversation
  it("scenario: planning-chat-inside-the-factory-cli/first-turn-starts-the-conversation — the first turn is a non-interactive harness turn with the planner prompt, the reply is shown and the interactive program is never launched", async () => {
    const { adapter, requests, interactive } = fakeAdapter([{ steps: ["Hello there."] }]);
    const t = terminal({ lines: ["/done"] });
    const r = await runChat({ adapter, request: request(), io: t.io });
    expect(r.ok).toBe(true);
    expect(requests).toHaveLength(1);
    expect(requests[0]!.prompt).toBe(PLANNER_PROMPT);
    expect(interactive).toEqual([]);
    expect(t.text()).toContain("  Hello there.");
  });

  // scenario: planning-chat-inside-the-factory-cli/later-turns-resume-the-same-session
  it("scenario: planning-chat-inside-the-factory-cli/later-turns-resume-the-same-session — a reply is a non-interactive turn that resumes the session id of the first turn, with the reply as prompt", async () => {
    const { adapter, requests } = fakeAdapter([{ steps: ["A."], sessionId: "sess-A" }, { steps: ["B."] }]);
    const t = terminal({ lines: ["next question", "/done"] });
    const r = await runChat({ adapter, request: request(), io: t.io });
    expect(r.ok).toBe(true);
    expect(requests).toHaveLength(2);
    expect(requests[0]!.resumeSessionId).toBeUndefined();
    expect(requests[1]!.prompt).toBe("next question");
    expect(requests[1]!.resumeSessionId).toBe("sess-A");
  });

  // scenario: planning-chat-inside-the-factory-cli/codex-conversation
  it("scenario: planning-chat-inside-the-factory-cli/codex-conversation — on Codex a reply resumes the thread id the first turn reported, non-interactively", async () => {
    const { adapter, requests, interactive } = fakeAdapter([{ steps: ["Hello."], sessionId: "thread-42" }, { steps: ["Next."] }], { name: "codex" });
    const t = terminal({ lines: ["next", "/done"] });
    const r = await runChat({ adapter, request: request(), io: t.io });
    expect(r.ok).toBe(true);
    expect(requests).toHaveLength(2);
    expect(requests[1]!.prompt).toBe("next");
    expect(requests[1]!.resumeSessionId).toBe("thread-42");
    expect(interactive).toEqual([]);
  });

  // scenario: planning-chat-inside-the-factory-cli/reply-streamed-as-it-arrives
  it("scenario: planning-chat-inside-the-factory-cli/reply-streamed-as-it-arrives — a part is written before the turn finishes, even when it ends in the middle of a word", async () => {
    const t = terminal({ lines: ["/done"] });
    let seen = "";
    const { adapter } = fakeAdapter([{ steps: ["Hel", () => { seen = t.text(); }, "lo world."] }]);
    const r = await runChat({ adapter, request: request(), io: t.io });
    expect(r.ok).toBe(true);
    expect(seen).toContain("  Hel");
    expect(t.text()).toContain("  Hello world.");
  });

  // scenario: planning-chat-inside-the-factory-cli/empty-line-ignored
  it("scenario: planning-chat-inside-the-factory-cli/empty-line-ignored — empty and whitespace-only lines start no turn and the prompt is read again", async () => {
    const { adapter, requests } = fakeAdapter([{ steps: ["First."] }, { steps: ["Second."] }]);
    const t = terminal({ lines: ["", "   ", "\t", "question", "/done"] });
    const r = await runChat({ adapter, request: request(), io: t.io });
    expect(r.ok).toBe(true);
    expect(requests.map((q) => q.prompt)).toEqual([PLANNER_PROMPT, "question"]);
    expect(t.snapshots).toHaveLength(5);
  });
});

describe("planning chat layout", () => {
  // scenario: planning-chat-layout/order-of-a-turn
  it("scenario: planning-chat-layout/order-of-a-turn — a turn with text and tokens shows the indicator, Planner, the indented reply, a blank line, the indented metadata, a blank line, and only then reads the next line", async () => {
    const { adapter } = fakeAdapter([{ steps: ["Hello there."], tokens: { input: 1204, output: 380 }, costUsd: null }]);
    const t = terminal({ lines: ["/done"] });
    await runChat({ adapter, request: request(), io: t.io });
    // The output as it stood when the next line was read.
    const shown = t.snapshots[0]!;
    const lines = shown.split("\n");
    expect(lines[0]).not.toBe("");
    expect(lines[0]).not.toBe("Planner");
    expect(lines.slice(1)).toEqual(["Planner", "  Hello there.", "", expect.stringMatching(/^ {2}\S.*380/), "", ""]);
  });

  // scenario: planning-chat-layout/indicator-erased-on-a-terminal
  it("scenario: planning-chat-layout/indicator-erased-on-a-terminal — on a terminal without colour the working indicator is erased with a cursor code before Planner is written", async () => {
    const { adapter } = fakeAdapter([{ steps: ["Hello there."] }]);
    const t = terminal({ lines: ["/done"], isTTY: true, style: plainStyle });
    await runChat({ adapter, request: request(), io: t.io });
    const shown = t.snapshots[0]!;
    const before = shown.slice(0, shown.indexOf("Planner"));
    const erase = csiSequences(before).filter((s) => s.final !== "m");
    expect(erase.length).toBeGreaterThan(0);
    // Some indicator text is written before the erase code.
    const indicator = stripCsi(before.slice(0, erase[0]!.index)).trim();
    expect(indicator).not.toBe("");
    expect(stripCsi(shown)).toContain("  Hello there.");
    // On the screen the indicator is gone and the label starts its own row.
    const rows = screen(shown);
    expect(rows.join("\n")).not.toContain(indicator);
    expect(rows).toContain("Planner");
    // No part of the indicator is left above the label.
    expect(rows.slice(0, rows.indexOf("Planner")).join("").trim()).toBe("");
    expect(rows).toContain("  Hello there.");
  });

  // scenario: planning-chat-layout/indicator-erased-on-a-terminal
  it("scenario: planning-chat-layout/indicator-erased-on-a-terminal — on a terminal with colour the working indicator is erased with a cursor code before Planner is written", async () => {
    const { adapter } = fakeAdapter([{ steps: ["Hello there."] }]);
    const t = terminal({ lines: ["/done"], isTTY: true, style: colourStyle });
    await runChat({ adapter, request: request(), io: t.io });
    const shown = t.snapshots[0]!;
    const before = shown.slice(0, shown.indexOf("Planner"));
    const erase = csiSequences(before).filter((s) => s.final !== "m");
    expect(erase.length).toBeGreaterThan(0);
    const indicator = stripCsi(before.slice(0, erase[0]!.index)).trim();
    expect(indicator).not.toBe("");
    // On the screen the indicator is gone and the label starts its own row.
    const rows = screen(shown);
    expect(rows.join("\n")).not.toContain(indicator);
    expect(rows).toContain("Planner");
    // No part of the indicator is left above the label.
    expect(rows.slice(0, rows.indexOf("Planner")).join("").trim()).toBe("");
    expect(rows).toContain("  Hello there.");
  });

  // scenario: planning-chat-layout/blank-lines-around-a-reply
  it("scenario: planning-chat-layout/blank-lines-around-a-reply — blank lines at the start of a reply are not shown, and exactly one blank line follows it", async () => {
    const { adapter } = fakeAdapter([{ steps: ["\n\n", "Hello there.\n\n\n"], tokens: { input: 10, output: 20 } }]);
    const t = terminal({ lines: ["/done"] });
    await runChat({ adapter, request: request(), io: t.io });
    const lines = t.snapshots[0]!.split("\n");
    expect(lines.slice(lines.indexOf("Planner"))).toEqual(["Planner", "  Hello there.", "", expect.stringMatching(/^ {2}\S/), "", ""]);
    expect(t.snapshots[0]).not.toContain("\n\n\n");
  });

  // scenario: planning-chat-layout/nothing-to-show
  it("scenario: planning-chat-layout/nothing-to-show — a turn without text leaves out the Planner label and its blank line, and keeps the metadata", async () => {
    const { adapter } = fakeAdapter([{ steps: [], tokens: { input: 1204, output: 380 } }]);
    const t = terminal({ lines: ["/done"] });
    await runChat({ adapter, request: request(), io: t.io });
    const lines = t.snapshots[0]!.split("\n");
    expect(lines).not.toContain("Planner");
    const meta = lines.findIndex((l) => l.includes("380"));
    expect(meta).toBeGreaterThan(0);
    expect(lines[meta - 1]).not.toBe("");
    expect(t.snapshots[0]).not.toContain("\n\n\n");
  });

  // scenario: planning-chat-layout/nothing-to-show
  it("scenario: planning-chat-layout/nothing-to-show — without tokens and cost the metadata line and its blank line are left out", async () => {
    const { adapter } = fakeAdapter([{ steps: ["Hello there."], tokens: undefined, costUsd: null }]);
    const t = terminal({ lines: ["/done"] });
    await runChat({ adapter, request: request(), io: t.io });
    const shown = t.snapshots[0]!;
    expect(fromPlanner(shown).filter((l) => l !== "")).toEqual(["Planner", "  Hello there."]);
    expect(shown).not.toContain("\n\n\n");
  });

  // scenario: planning-chat-layout/break-after-the-user-s-line
  it("scenario: planning-chat-layout/break-after-the-user-s-line — a whitespace-only line writes nothing, and one line break is written after the next non-empty line, before the next indicator", async () => {
    const log: string[] = [];
    const { adapter } = fakeAdapter([{ steps: ["First."] }, { steps: ["Second."] }], { log });
    const t = terminal({ lines: ["   ", "answer", "/done"], log });
    await runChat({ adapter, request: request(), io: t.io });
    const firstRead = log.indexOf("read:   ");
    const answerRead = log.indexOf("read:answer");
    const secondTurn = log.indexOf("turn", log.indexOf("turn") + 1);
    expect(firstRead).toBeGreaterThanOrEqual(0);
    expect(answerRead).toBeGreaterThan(firstRead);
    expect(secondTurn).toBeGreaterThan(answerRead);
    // Nothing is written for the whitespace-only line.
    expect(log.slice(firstRead + 1, answerRead).filter((e) => e.startsWith("write:"))).toEqual([]);
    // After the reply line: one line break, then the next indicator.
    const written = log
      .slice(answerRead + 1, secondTurn)
      .filter((e) => e.startsWith("write:"))
      .map((e) => e.slice("write:".length))
      .join("");
    expect(written.startsWith("\n")).toBe(true);
    expect(written.startsWith("\n\n")).toBe(false);
  });

  // scenario: planning-chat-layout/resize-between-messages
  it("scenario: planning-chat-layout/resize-between-messages — a message written after the column count changed wraps at the new count", async () => {
    // The window narrows to 24 columns after the first message and before the second one is written.
    const t = terminal({ lines: ["go on", "/done"], columns: 60, onRead: (n) => { if (n === 1) t.setColumns(24); } });
    const { adapter } = fakeAdapter([{ steps: [LONG] }, { steps: [LONG] }]);
    const r = await runChat({ adapter, request: request(), io: t.io });
    expect(r.ok).toBe(true);
    const lines = t.text().split("\n");
    const starts = lines.flatMap((l, i) => (l === "Planner" ? [i] : []));
    expect(starts).toHaveLength(2);
    const replyLines = (from: number): string[] => {
      const out: string[] = [];
      for (let i = from + 1; i < lines.length && lines[i] !== ""; i++) out.push(lines[i]!);
      return out;
    };
    const first = replyLines(starts[0]!);
    const second = replyLines(starts[1]!);
    // The first message wrapped at the old, wider count.
    expect(Math.max(...first.map(cpLen))).toBeGreaterThan(24);
    expect(Math.max(...first.map(cpLen))).toBeLessThanOrEqual(60);
    // The second message wraps at the new count, indent included.
    expect(second.length).toBeGreaterThan(1);
    for (const line of second) expect(cpLen(line)).toBeLessThanOrEqual(24);
    expect(second.map((l) => l.slice(2)).join(" ")).toBe(LONG);
  });

  // scenario: planning-chat-layout/resize-between-messages
  it("scenario: planning-chat-layout/resize-between-messages — within one turn, a message written after the column count changed wraps at the new count", async () => {
    const t = terminal({ lines: ["/done"], columns: 60 });
    const { adapter } = fakeAdapter([{ steps: [MESSAGE, LONG, () => t.setColumns(24), MESSAGE, LONG] }]);
    const r = await runChat({ adapter, request: request(), io: t.io });
    expect(r.ok).toBe(true);
    const lines = t.text().split("\n");
    const body = lines.slice(lines.indexOf("Planner") + 1);
    // Each message's lines run up to the blank line or the next prompt.
    const block = (from: number): string[] => {
      const out: string[] = [];
      for (let i = from; i < body.length && body[i] !== "" && !body[i]!.startsWith("You>"); i++) out.push(body[i]!);
      return out;
    };
    const first = block(0);
    const second = block(first.length + 1);
    expect(first.length).toBeGreaterThan(1);
    expect(Math.max(...first.map(cpLen))).toBeGreaterThan(24);
    expect(Math.max(...first.map(cpLen))).toBeLessThanOrEqual(60);
    expect(second.length).toBeGreaterThan(1);
    for (const line of second) expect(cpLen(line)).toBeLessThanOrEqual(24);
    expect(second.map((l) => l.slice(2)).join(" ")).toBe(LONG);
  });
});

describe("planning chat colours", () => {
  // scenario: planning-chat-colours/colours-on-a-terminal
  it("scenario: planning-chat-colours/colours-on-a-terminal — with colour the Planner label uses colour 35, and the working indicator and the metadata line are dim", async () => {
    const { adapter } = fakeAdapter([{ steps: ["Hello there."], tokens: { input: 1204, output: 380 }, costUsd: null }]);
    const t = terminal({ lines: ["/done"], isTTY: true, style: colourStyle });
    await runChat({ adapter, request: request(), io: t.io });
    const shown = t.snapshots[0]!;
    expect(sgrBefore(shown, "Planner")).toContain("35");
    expect(sgrBefore(shown, "380")).toContain("2");
    expect(sgrParams(shown.slice(0, shown.indexOf("Planner")))).toContain("2");
    expect(stripCsi(shown)).toContain("  Hello there.");
  });

  // scenario: planning-chat-colours/error-text
  it("scenario: planning-chat-colours/error-text — an error with escape sequences is shown without them, and starts on its own line after a partial reply", async () => {
    const error = `${ESC}[4;33mboom failed${ESC}]0;evil-title${BEL} end`;
    const { adapter } = fakeAdapter([{ steps: ["partial reply"], ok: false, error }]);
    const t = terminal({ lines: ["/done"] });
    const r = await runChat({ adapter, request: request(), io: t.io });
    expect(r.ok).toBe(false);
    const shown = t.text();
    expect(shown).not.toContain(ESC);
    expect(shown).not.toContain("evil-title");
    const lines = shown.split("\n");
    const errorLine = lines.find((l) => l.includes("boom failed"));
    expect(errorLine).toBeDefined();
    expect(errorLine).not.toContain("partial");
    expect(lines.some((l) => l.includes("partial reply"))).toBe(true);
  });

  // scenario: planning-chat-colours/error-text
  it("scenario: planning-chat-colours/error-text — with colour the error is shown in the failure colour, without its escape sequences", async () => {
    const error = `${ESC}[4;33mboom failed${ESC}]0;evil-title${BEL} end`;
    const { adapter } = fakeAdapter([{ steps: ["partial reply"], ok: false, error }]);
    const t = terminal({ lines: ["/done"], isTTY: true, style: colourStyle });
    await runChat({ adapter, request: request(), io: t.io });
    const shown = t.text();
    expect(sgrBefore(shown, "boom failed")).toContain("31");
    expect(shown).not.toContain("evil-title");
    expect(shown).not.toContain("[4;33m");
    expect(stripCsi(shown).split("\n").some((l) => l.includes("boom failed") && !l.includes("partial"))).toBe(true);
  });
});

describe("planning chat message boundaries", () => {
  // scenario: message-boundaries-in-the-planning-chat/two-messages-in-one-turn
  it("scenario: message-boundaries-in-the-planning-chat/two-messages-in-one-turn — one Planner label, and exactly one blank line between the messages even after line breaks and an unclosed element", async () => {
    const { adapter } = fakeAdapter([{ steps: [MESSAGE, "First message **open\n\n\n", MESSAGE, "Second message."] }]);
    const t = terminal({ lines: ["/done"] });
    await runChat({ adapter, request: request(), io: t.io });
    const shown = t.snapshots[0]!;
    expect(shown.split("\n").filter((l) => l === "Planner")).toHaveLength(1);
    expect(shown).toContain("  First message **open\n\n  Second message.");
    expect(shown).not.toContain("\n\n\n");
  });

  // scenario: message-boundaries-in-the-planning-chat/message-without-text
  it("scenario: message-boundaries-in-the-planning-chat/message-without-text — a message start with no text adds no blank line", async () => {
    const { adapter } = fakeAdapter([{ steps: [MESSAGE, MESSAGE, "Visible."] }]);
    const t = terminal({ lines: ["/done"] });
    await runChat({ adapter, request: request(), io: t.io });
    const shown = t.snapshots[0]!;
    expect(shown.split("\n").filter((l) => l === "Planner")).toHaveLength(1);
    expect(shown).toContain("Planner\n  Visible.");
    expect(shown).not.toContain("Planner\n\n");
  });

  // scenario: message-boundaries-in-the-planning-chat/adapter-without-boundaries
  it("scenario: message-boundaries-in-the-planning-chat/adapter-without-boundaries — an adapter that never reports message starts shows its parts as one message", async () => {
    const { adapter } = fakeAdapter([{ steps: ["Part one, ", "part two."] }]);
    const t = terminal({ lines: ["/done"] });
    await runChat({ adapter, request: request(), io: t.io });
    const shown = t.snapshots[0]!;
    expect(shown.split("\n").filter((l) => l === "Planner")).toHaveLength(1);
    // One reply line: the parts are joined with no blank line between them.
    expect(shown).toContain("Planner\n  Part one, part two.\n");
    expect(shown).not.toContain("Part one, \n");
  });

  // scenario: message-boundaries-in-the-planning-chat/two-messages-in-one-turn
  it("scenario: message-boundaries-in-the-planning-chat/two-messages-in-one-turn — with colour, an unfinished element at the end of one message does not style text in the next message", async () => {
    const { adapter } = fakeAdapter([{ steps: [MESSAGE, "see **open", MESSAGE, "close** here."] }]);
    const t = terminal({ lines: ["/done"], isTTY: true, style: colourStyle });
    await runChat({ adapter, request: request(), io: t.io });
    const shown = t.snapshots[0]!;
    expect(stripCsi(shown)).toContain("Planner\n  see **open\n\n  close** here.");
    expect(shown).not.toContain(`${ESC}[1m`);
    expect(shown).not.toContain(colourStyle.bold("open"));
    expect(shown).not.toContain(colourStyle.bold("close"));
  });
});
