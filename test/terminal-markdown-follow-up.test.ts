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
import { runChat } from "../src/planning/chat.js";
import { createMarkdownWriter, renderMarkdown } from "../src/terminal/markdown.js";
import { createStyle } from "../src/terminal/style.js";

const colour = createStyle(true);

function streamed(source: string): string {
  let out = "";
  const writer = createMarkdownWriter({ style: colour, write: (text) => (out += text) });
  for (const character of source) writer.write(character);
  writer.end();
  return out;
}

describe("Markdown writer follow-up", () => {
  it("writes styled prose before its line or the message ends", () => {
    let out = "";
    const writer = createMarkdownWriter({ style: colour, write: (text) => (out += text) });
    writer.write("**done** ");
    expect(out).toBe(`${colour.bold("done")} `);
    writer.write("and more prose ");
    expect(out).toBe(`${colour.bold("done")} and more prose `);
  });

  it("does not rescan an unfinished element for each marker inside it", () => {
    const sources = [
      `**${"`a` ".repeat(8_000)}`,
      `*${"`a` ".repeat(8_000)}`,
      `[a](${"()".repeat(16_000)}`,
      `**a** ${"`b` ".repeat(8_000)}`,
      `**x${" ***".repeat(8_000)}`,
      `*x${" ***".repeat(8_000)}`,
    ];
    for (const source of sources) {
      const started = performance.now();
      streamed(source);
      expect(performance.now() - started, source.slice(0, 8)).toBeLessThan(2000);
    }
  }, 60_000);

  it("does not rescan an unclosed code span inside an unfinished element", () => {
    for (const [opener, chunk] of [
      ["**`x", "*a"],
      ["*`x", "*a"],
      ["**a** `x", "|a"],
    ] as const) {
      const chunks = [opener, ...Array<string>(40_000).fill(chunk)];
      let out = "";
      const writer = createMarkdownWriter({ style: colour, write: (text) => (out += text) });
      const started = performance.now();
      for (const part of chunks) writer.write(part);
      writer.end();
      expect(performance.now() - started, opener).toBeLessThan(2000);
      expect(out).toBe(renderMarkdown(chunks.join(""), { style: colour }));
    }
  }, 60_000);

  it("does not rescan a run of markers that is still growing", () => {
    for (const [opener, marker] of [
      ["**x", "*"],
      ["*x", "*"],
      ["_x", "_"],
      ["**x", "`"],
      ["", "*"],
    ] as const) {
      const chunks = [opener, ...Array<string>(40_000).fill(marker), " y"];
      let out = "";
      const writer = createMarkdownWriter({ style: colour, write: (text) => (out += text) });
      const started = performance.now();
      for (const part of chunks) writer.write(part);
      writer.end();
      expect(performance.now() - started, `${opener}${marker}`).toBeLessThan(2000);
      expect(out).toBe(renderMarkdown(chunks.join(""), { style: colour }));
    }
  }, 60_000);

  it("finds the closing run of a code span however the source is split", () => {
    for (const source of ["**`a*b`** c", "**``a`*b``** c", "*`` a `b*` c* d", "**a** `x|y` z"]) {
      expect(streamed(source)).toBe(renderMarkdown(source, { style: colour }));
    }
  });

  it("finishes elements the same way when streamed", () => {
    const source = "*a `b*` c* and [d e](f(g)) and [h](i j) and **k** \\* _l_ m";
    expect(streamed(source)).toBe(renderMarkdown(source, { style: colour }));
  });
});

describe("planning chat follow-up", () => {
  it("holds blank lines that arrive one at a time without rereading them", async () => {
    let out = "";
    const step = { ok: true, sessionRef: null } as unknown as StepResult;
    const adapter = {
      name: "fake",
      chatTurn: (_request: StepRequest, onText: (text: string) => void) => {
        onText("hi\n");
        for (let n = 0; n < 8_000; n++) onText("\n");
        onText("bye");
        return Promise.resolve(step);
      },
    } as unknown as HarnessAdapter;
    const io = {
      readLine: () => Promise.resolve(null),
      write: (text: string) => (out += text),
      interrupt: new AbortController().signal,
      style: colour,
    };
    const started = performance.now();
    await runChat({ adapter, request: { prompt: "p" } as unknown as StepRequest, io });
    expect(performance.now() - started).toBeLessThan(2000);
    expect(out).toContain(`  hi${"\n".repeat(8_001)}  bye`);
  }, 60_000);

  it("shows a message of many lines without rereading the rest of it for each line", async () => {
    let out = "";
    const step = { ok: true, sessionRef: null } as unknown as StepResult;
    const adapter = {
      name: "fake",
      chatTurn: (_request: StepRequest, onText: (text: string) => void) => {
        onText("**x**\n".repeat(8_000));
        return Promise.resolve(step);
      },
    } as unknown as HarnessAdapter;
    const io = {
      readLine: () => Promise.resolve(null),
      write: (text: string) => (out += text),
      interrupt: new AbortController().signal,
      style: colour,
    };
    const started = performance.now();
    await runChat({ adapter, request: { prompt: "p" } as unknown as StepRequest, io });
    expect(performance.now() - started).toBeLessThan(2000);
    expect(out.split(colour.bold("x"))).toHaveLength(8_001);
  }, 60_000);

  // scenario: message-boundaries-in-the-planning-chat/message-without-text
  it("adds no blank line for a message the writer styles as whitespace only", async () => {
    let out = "";
    const step = { ok: true, sessionRef: null } as unknown as StepResult;
    const adapter = {
      name: "fake",
      chatTurn: (
        _request: StepRequest,
        onText: (text: string) => void,
        onMessage: () => void,
      ) => {
        for (const message of ["First.", "```\n   \n```", "Second."]) {
          onMessage();
          onText(message);
        }
        return Promise.resolve(step);
      },
    } as unknown as HarnessAdapter;
    const io = {
      readLine: () => Promise.resolve(null),
      write: (text: string) => (out += text),
      interrupt: new AbortController().signal,
      style: colour,
    };
    await runChat({ adapter, request: { prompt: "p" } as unknown as StepRequest, io });
    expect(out).toContain(`${colour.planner("Planner")}\n  First.\n\n  Second.\n\n`);
  });
});
