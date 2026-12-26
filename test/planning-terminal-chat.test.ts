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

import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import type { HarnessAdapter, StepRequest } from "../src/harness/types.js";
import { runChat } from "../src/planning/chat.js";
import { openTerminalChat } from "../src/planning/terminal-chat.js";
import type { Style } from "../src/terminal/style.js";

// Acceptance tests for the terminal chat reader: typed text, colour reset when input ends, and
// the column count read from the output stream at each message. The fake terminal is an
// EventEmitter with `isTTY`, `columns` and `write`, the same shape readline expects of a TTY.
// The style is a local fixture built from the SGR codes in the plan.

const ESC = String.fromCharCode(27);
const LONG = "The planner keeps the conversation readable when a reply runs across several lines of the terminal.";
const cpLen = (s: string): number => [...s].length;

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

interface FakeTerminal extends EventEmitter {
  isTTY: boolean;
  columns: number;
  write(text: string): boolean;
  text(): string;
}

/** A terminal output: every write is kept, and `columns` can change while the chat runs. */
function fakeTerminal(columns: number): FakeTerminal {
  let raw = "";
  return Object.assign(new EventEmitter(), {
    isTTY: true,
    columns,
    write: (t: string) => {
      raw += t;
      return true;
    },
    text: () => raw,
  }) as FakeTerminal;
}

/** The chat reader on a fake terminal. The casts only bridge the fakes to the stream types. */
const openTerminal = (input: PassThrough, out: FakeTerminal, style?: Style) => openTerminalChat(input as never, out as never, { style });

interface Csi {
  index: number;
  end: number;
  params: string;
  final: string;
}

/** Every CSI sequence in `text` with its start, its end, its parameters and its final byte. */
function csiSequences(text: string): Csi[] {
  const found: Csi[] = [];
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

/** The parameters of every SGR (colour, bold, dim...) sequence, in order. */
const sgrSeqs = (text: string): string[] => csiSequences(text).filter((s) => s.final === "m").map((s) => s.params);

/** An SGR parameter string that resets the styling. */
const isReset = (params: string): boolean => params === "" || params === "0" || params === "39";

const lastSgrIsReset = (raw: string): boolean => {
  const seqs = sgrSeqs(raw);
  return seqs.length > 0 && isReset(seqs.at(-1)!);
};

/** The text of a line as a terminal shows it: what follows the last carriage return or erase code, without styling. */
function visible(line: string): string {
  let cut = line.lastIndexOf("\r") + 1;
  for (const s of csiSequences(line)) if (s.final !== "m") cut = Math.max(cut, s.end);
  return stripCsi(line.slice(cut));
}

const screen = (raw: string): string[] => raw.split("\n").map(visible);

/** Resolves when `cond` holds, or fails the test after a short wait. */
async function until(cond: () => boolean): Promise<void> {
  for (let i = 0; i < 500 && !cond(); i++) await new Promise((r) => setTimeout(r, 2));
  expect(cond()).toBe(true);
}

/** Waits for `p` to settle, but no longer than `ms`. */
async function settles(p: Promise<unknown>, ms = 500): Promise<void> {
  await Promise.race([p.catch(() => undefined), new Promise((r) => setTimeout(r, ms))]);
}

/** A prompt with the user colour, waiting for a line. */
async function openPrompt(style: Style = colourStyle) {
  const input = new PassThrough();
  const out = fakeTerminal(80);
  const io = openTerminal(input, out, style);
  const pending = io.readLine();
  await until(() => out.text().includes("You> "));
  expect(sgrSeqs(out.text()).flatMap((p) => p.split(";"))).toContain("36");
  return { input, out, pending };
}

function request(): StepRequest {
  return { role: "planner", prompt: "PLANNER PROMPT", system: "sys", cwd: process.cwd(), model: "stub", privilege: "plan-write", sessionId: "sess-1" };
}

describe("planning chat typed text on a terminal", () => {
  // scenario: planning-chat-colours/typed-text
  it("scenario: planning-chat-colours/typed-text — the user colour is opened with the prompt, stays open until the typed text is echoed, is reset once the line is read, and the returned line has no escape character", async () => {
    const input = new PassThrough();
    const out = fakeTerminal(80);
    const io = openTerminal(input, out, colourStyle);
    try {
      const pending = io.readLine();
      await until(() => out.text().includes("You> "));
      input.write("hello world\r");
      const line = await pending;
      const raw = out.text();
      const promptAt = raw.indexOf("You> ");
      const echoAt = raw.indexOf("hello world", promptAt);
      expect(echoAt).toBeGreaterThan(promptAt);
      // Colour 36 is opened before the prompt text.
      expect(sgrSeqs(raw.slice(0, promptAt)).flatMap((p) => p.split(";"))).toContain("36");
      // Nothing resets the colour between the prompt and the echo of the typed text.
      expect(sgrSeqs(raw.slice(promptAt, echoAt)).some(isReset)).toBe(false);
      // It is reset once the line is read.
      expect(sgrSeqs(raw.slice(echoAt + "hello world".length)).some(isReset)).toBe(true);
      expect(line).toBe("hello world");
      expect(line).not.toContain(ESC);
    } finally {
      input.end();
    }
  });
});

describe("planning chat colour reset when input ends", () => {
  // scenario: planning-chat-colours/colour-reset-when-input-ends
  it("scenario: planning-chat-colours/colour-reset-when-input-ends — Ctrl-D at the prompt resets the user colour", async () => {
    const { input, out, pending } = await openPrompt();
    try {
      input.write("\u0004");
      await settles(pending);
      expect(lastSgrIsReset(out.text())).toBe(true);
    } finally {
      input.end();
    }
  });

  // scenario: planning-chat-colours/colour-reset-when-input-ends
  it("scenario: planning-chat-colours/colour-reset-when-input-ends — Ctrl-C at the prompt resets the user colour", async () => {
    const { input, out, pending } = await openPrompt();
    try {
      input.write("\u0003");
      await settles(pending);
      expect(lastSgrIsReset(out.text())).toBe(true);
    } finally {
      input.end();
    }
  });

  // scenario: planning-chat-colours/colour-reset-when-input-ends
  it("scenario: planning-chat-colours/colour-reset-when-input-ends — closing the chat's input resets the user colour", async () => {
    const { input, out, pending } = await openPrompt();
    input.end();
    await settles(pending);
    expect(lastSgrIsReset(out.text())).toBe(true);
  });
});

describe("planning chat resize on a terminal", () => {
  // scenario: planning-chat-layout/resize-between-messages
  it("scenario: planning-chat-layout/resize-between-messages — the terminal narrows between two messages and the second message wraps at the new column count, read from the output stream", async () => {
    const input = new PassThrough();
    const out = fakeTerminal(60);
    let turns = 0;
    const done = { ok: true, exitCode: 0, timedOut: false, sessionRef: { harness: "claude" as const, sessionId: "s" }, costUsd: null, durationMs: 1, harnessVersion: "stub" };
    const adapter: HarnessAdapter = {
      name: "claude",
      version: async () => "stub",
      run: async () => {
        throw new Error("run must not be used by the chat");
      },
      runInteractive: async () => {
        throw new Error("the interactive program must never be launched");
      },
      chatTurn: async (_req, onText) => {
        turns++;
        onText(LONG);
        // After the first message is shown, the window narrows, then the user types the next line.
        setImmediate(() => {
          if (turns === 1) out.columns = 24;
          input.write(turns === 1 ? "go on\r" : "/done\r");
        });
        return { ...done, output: LONG, error: undefined, tokens: undefined };
      },
    };
    try {
      const io = openTerminal(input, out, plainStyle);
      const r = await runChat({ adapter, request: request(), io });
      expect(r.ok).toBe(true);
      expect(turns).toBe(2);
      const lines = screen(out.text());
      const starts = lines.flatMap((l, i) => (l === "Planner" ? [i] : []));
      expect(starts).toHaveLength(2);
      const replyLines = (from: number): string[] => {
        const found: string[] = [];
        for (let i = from + 1; i < lines.length && lines[i] !== ""; i++) found.push(lines[i]!);
        return found;
      };
      const first = replyLines(starts[0]!);
      const second = replyLines(starts[1]!);
      // The first message wrapped at the wide count.
      expect(Math.max(...first.map(cpLen))).toBeGreaterThan(24);
      expect(Math.max(...first.map(cpLen))).toBeLessThanOrEqual(60);
      // The second message wraps at the narrow count, indent included, and keeps every word.
      expect(second.length).toBeGreaterThan(1);
      for (const line of second) expect(cpLen(line)).toBeLessThanOrEqual(24);
      expect(second.map((l) => l.slice(2)).join(" ")).toBe(LONG);
    } finally {
      input.end();
    }
  });
});
