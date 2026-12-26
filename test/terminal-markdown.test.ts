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

// Streamed Markdown writer: styled output with colour, source kept without colour,
// and what the writer holds back until a later part settles it.

import { describe, expect, it } from "vitest";
import { createMarkdownWriter, renderMarkdown } from "../src/terminal/markdown.js";
import { createStyle } from "../src/terminal/style.js";

const ESC = String.fromCharCode(0x1b);
const BEL = String.fromCharCode(0x07);
const HIGH = "\uD83D"; // first half of U+1F600
const LOW = "\uDE00"; // second half of U+1F600

const colour = createStyle(true);
const plain = createStyle(false);
type Style = typeof colour;

const SGR = new RegExp(`${ESC}\\[[0-9;]*m`, "g");
const stripSgr = (text: string) => text.replace(SGR, "");

// Collects every call the writer makes to its output, in order.
function collect(options: { style: Style; indent?: string; columns?: number }) {
  const calls: string[] = [];
  const writer = createMarkdownWriter({
    write: (text: string) => {
      calls.push(text);
    },
    ...options,
  });
  return { calls, writer };
}

// Writes the source one character at a time, then ends the writer.
function writeEach(source: string, options: { style: Style; indent?: string; columns?: number }) {
  const { calls, writer } = collect(options);
  for (const character of source.split("")) writer.write(character);
  writer.end();
  return calls.join("");
}

const MIXED_SOURCE =
  "# Title\n**a b** *c* _d_ `e` [docs](https://example.com/a)\n- item\n1. first\n```ts\n**x**\n```";

describe("streamed Markdown with colour", () => {
  // scenario: streamed-markdown-with-colour/headings
  it("writes a heading's text in bold, without the hash characters", () => {
    expect(renderMarkdown("# One\n## Two\n###### Six", { style: colour })).toBe(
      [colour.bold("One"), colour.bold("Two"), colour.bold("Six")].join("\n"),
    );
  });

  // scenario: streamed-markdown-with-colour/bold-italic-and-code
  it("styles bold, both italic markers and inline code, and hides their markers", () => {
    expect(renderMarkdown("**a b** *c* _d_ `e`", { style: colour })).toBe(
      `${colour.bold("a b")} ${colour.italic("c")} ${colour.italic("d")} ${colour.code("e")}`,
    );
  });

  // scenario: streamed-markdown-with-colour/links
  it("shows a link as its text followed by its address in brackets", () => {
    expect(stripSgr(renderMarkdown("[docs](https://example.com/a)", { style: colour }))).toBe(
      "docs (https://example.com/a)",
    );
  });

  // scenario: streamed-markdown-with-colour/list-items
  it("shows - * + markers as a bullet, keeps numbers, and keeps leading spaces", () => {
    const source = "- a\n* b\n+ c\n1. d\n  - e\n  1. f";
    expect(stripSgr(renderMarkdown(source, { style: colour }))).toBe(
      "• a\n• b\n• c\n1. d\n  • e\n  1. f",
    );
  });

  // scenario: streamed-markdown-with-colour/fenced-code-block
  it("writes fenced code lines in the code style, unchanged, and hides the fence lines", () => {
    expect(renderMarkdown("```ts\n**x**\n# y\n```", { style: colour })).toBe(
      `${colour.code("**x**")}\n${colour.code("# y")}`,
    );
  });

  // scenario: streamed-markdown-with-colour/text-that-is-not-a-marker
  it("writes lines with snake_case, spaced asterisks, dunders and unclosed markers as in the source", () => {
    const source = ["snake_case_name", "2 * 3 * 4", "__init__", "a **b", "c `d"].join("\n");
    expect(renderMarkdown(source, { style: colour })).toBe(source);
  });

  // scenario: streamed-markdown-with-colour/element-split-between-parts
  it("gives the same visible text and styled words when the source is written one character at a time", () => {
    const whole = renderMarkdown(MIXED_SOURCE, { style: colour });
    expect(stripSgr(whole)).toBe("Title\na b c d e docs (https://example.com/a)\n• item\n1. first\n**x**");

    const split = writeEach(MIXED_SOURCE, { style: colour });
    expect(stripSgr(split)).toBe(stripSgr(whole));
    for (const styled of [
      colour.bold("Title"),
      colour.bold("a b"),
      colour.italic("c"),
      colour.italic("d"),
      colour.code("e"),
      colour.code("**x**"),
    ]) {
      expect(split).toContain(styled);
    }
  });
});

describe("streamed Markdown without colour", () => {
  // scenario: streamed-markdown-without-colour/source-kept
  it("writes a source with all seven elements exactly as given, with no escape character", () => {
    const source =
      "# Title\n**a b** *c* _d_ `e` [docs](https://example.com/a)\n- item\n+ more\n1. first\n```ts\n**x** # y\n```\n";
    const out = renderMarkdown(source, { style: plain });
    expect(out).toBe(source);
    expect(out).not.toContain(ESC);
  });

  // scenario: streamed-markdown-without-colour/cleaned-and-indented
  it("removes escape sequences and indents every non-empty line by two spaces", () => {
    const out = renderMarkdown(`one\n\n${ESC}[31mtwo${ESC}[0m\n- item\n`, { style: plain, indent: "  " });
    expect(out).not.toContain(ESC);
    expect(out.split("\n").filter((line) => line !== "")).toEqual(["  one", "  two", "  - item"]);
  });
});

describe("what the writer holds back", () => {
  // scenario: what-the-writer-holds-back/escape-sequence-split-between-parts
  it("never writes a piece of an escape sequence that is cut between two parts", () => {
    const source = `x${ESC}]0;t${BEL}y${ESC}[1mz${ESC}[0m`;
    for (const style of [plain, colour]) {
      for (let cut = 1; cut < source.length; cut++) {
        const { calls, writer } = collect({ style });
        writer.write(source.slice(0, cut));
        writer.write(source.slice(cut));
        writer.end();
        const out = calls.join("");
        expect(stripSgr(out), `cut at ${cut}`).toBe("xyz");
        expect(out, `cut at ${cut}`).not.toContain(ESC);
        expect(out, `cut at ${cut}`).not.toContain("]0;");
      }
    }
  });

  // scenario: what-the-writer-holds-back/unfinished-escape-sequence
  it("writes held text without control characters once the newline arrives, then the next line normally", () => {
    const { calls, writer } = collect({ style: plain });
    writer.write(`one${ESC}]0;no end`);
    writer.write(" two\nthree");
    const beforeEnd = calls.join("");
    expect(beforeEnd).not.toContain(ESC);
    expect(beforeEnd.split("\n")[0]).toContain("no end two");

    writer.end();
    const out = calls.join("");
    expect(out).not.toContain(ESC);
    expect(out).not.toContain(BEL);
    expect(out.split("\n")[0]).toContain("no end two");
    expect(out.split("\n")[1]).toBe("three");
  });

  // scenario: what-the-writer-holds-back/end-with-held-text
  it("writes held text when ended, and adds no newline", () => {
    for (const style of [plain, colour]) {
      const { calls, writer } = collect({ style });
      writer.write("see **this");
      writer.end();
      expect(calls.join("")).toBe("see **this");
    }
  });

  // scenario: what-the-writer-holds-back/partial-words-without-wrapping
  it("writes the part of a plain word that it has at once when no column count is given", () => {
    for (const style of [plain, colour]) {
      const { calls, writer } = collect({ style });
      writer.write("hel");
      expect(calls.join("")).toBe("hel");
      writer.write("lo");
      writer.end();
      expect(calls.join("")).toBe("hello");
    }
  });

  // scenario: what-the-writer-holds-back/surrogate-pair-split-between-parts
  it("writes the two halves of a surrogate pair together in one call, with or without a column count", () => {
    for (const options of [{ style: plain }, { style: plain, columns: 80 }]) {
      const { calls, writer } = collect(options);
      writer.write(`a${HIGH}`);
      writer.write(`${LOW}b`);
      writer.end();
      expect(calls.join("")).toBe(`a${HIGH}${LOW}b`);
      expect(calls.some((call) => call.includes(HIGH + LOW))).toBe(true);
    }
  });
});
