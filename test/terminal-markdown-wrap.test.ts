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

// Wrapping in the streamed Markdown writer: prose breaks only at spaces when the column
// count is 20 or more, code points (indent included) are counted, and styling does not count.

import { describe, expect, it } from "vitest";
import { createMarkdownWriter, renderMarkdown } from "../src/terminal/markdown.js";
import { createStyle, type Style } from "../src/terminal/style.js";

const ESC = String.fromCharCode(0x1b);

const colour: Style = createStyle(true);
const plain: Style = createStyle(false);

const SGR = new RegExp(`${ESC}\\[[0-9;]*m`, "g");
const stripSgr = (text: string) => text.replace(SGR, "");
const cps = (text: string) => [...text].length;

// Writes the source one UTF-16 unit at a time, which splits every surrogate pair, then ends the writer.
function writeEach(source: string, options: { style: Style; indent?: string; columns?: number }): string {
  const calls: string[] = [];
  const writer = createMarkdownWriter({ write: (text: string) => calls.push(text), ...options });
  for (const unit of source.split("")) writer.write(unit);
  writer.end();
  return calls.join("");
}

const PARAGRAPH = "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron";
const NINE = "😀".repeat(9);

describe("wrapping prose", () => {
  // scenario: wrapping/wrap-between-words
  it("breaks prose only at spaces, indents every line and keeps each line within the column count", () => {
    for (const style of [plain, colour]) {
      const lines = stripSgr(renderMarkdown(PARAGRAPH, { style, indent: "  ", columns: 20 })).split("\n");
      expect(lines.length).toBeGreaterThan(1);
      for (const line of lines) {
        expect(line.startsWith("  ")).toBe(true);
        expect(cps(line)).toBeLessThanOrEqual(20);
        expect(line.slice(2)).not.toMatch(/^ | $/);
      }
      expect(lines.map((line) => line.slice(2)).join(" ")).toBe(PARAGRAPH);
    }
  });

  // scenario: wrapping/no-column-count-or-a-narrow-terminal
  it("adds no line break without a column count or at 19 columns, and wraps at 20", () => {
    for (const style of [plain, colour]) {
      expect(renderMarkdown(PARAGRAPH, { style })).toBe(PARAGRAPH);
      expect(renderMarkdown(PARAGRAPH, { style, indent: "  " })).toBe(`  ${PARAGRAPH}`);
      expect(renderMarkdown(PARAGRAPH, { style, columns: 19 })).toBe(PARAGRAPH);
      expect(renderMarkdown(PARAGRAPH, { style, columns: 20 }).split("\n").length).toBeGreaterThan(1);
    }
  });

  // scenario: wrapping/long-word
  it("writes a word longer than the column count whole on its own line", () => {
    const long = "x".repeat(30);
    for (const style of [plain, colour]) {
      const lines = stripSgr(renderMarkdown(`short ${long} tail`, { style, indent: "  ", columns: 20 })).split("\n");
      expect(lines).toContain(`  ${long}`);
      expect(lines.map((line) => line.slice(2)).join(" ")).toBe(`short ${long} tail`);
    }
  });

  // scenario: wrapping/code-points-are-counted
  it("counts code points with the indent included, so a line of 20 code points is not wrapped and 21 is", () => {
    const fits = `${"😀".repeat(9)} ${"😀".repeat(8)}`; // 18 code points, 20 with the indent
    const over = `${NINE} ${NINE}`; // 19 code points, 21 with the indent
    expect(cps(`  ${fits}`)).toBe(20);
    expect(cps(`  ${over}`)).toBe(21);
    for (const style of [plain, colour]) {
      expect(renderMarkdown(fits, { style, indent: "  ", columns: 20 })).toBe(`  ${fits}`);
      expect(renderMarkdown(over, { style, indent: "  ", columns: 20 }).split("\n")).toEqual([`  ${NINE}`, `  ${NINE}`]);
    }
  });

  // scenario: wrapping/split-does-not-move-the-wrap
  it("wraps the same text in the same places whether or not its surrogate pairs are split between parts", () => {
    const source = `${NINE} ${"😀".repeat(9)} after the pairs`;
    for (const style of [plain, colour]) {
      const options = { style, indent: "  ", columns: 20 };
      const whole = renderMarkdown(source, options);
      const visible = stripSgr(whole).split("\n");
      expect(visible.length).toBeGreaterThan(1);
      for (const line of visible) expect(cps(line)).toBeLessThanOrEqual(20);
      expect(writeEach(source, options)).toBe(whole);
    }
  });

  // scenario: wrapping/code-block-lines
  it("indents a code block line longer than the column count and does not wrap it", () => {
    const code = "y".repeat(40);
    const source = `\`\`\`\n${code}\n\`\`\``;
    // Without colour the fence lines are kept as written; with colour they are not shown.
    expect(renderMarkdown(source, { style: plain, indent: "  ", columns: 20 }).split("\n")).toEqual([
      "  ```",
      `  ${code}`,
      "  ```",
    ]);
    expect(stripSgr(renderMarkdown(source, { style: colour, indent: "  ", columns: 20 }))).toBe(`  ${code}`);
    expect(renderMarkdown(source, { style: colour, indent: "  ", columns: 20 })).toContain(colour.code(code));
  });

  // scenario: wrapping/code-block-lines
  it("does not wrap multiword code lines that would wrap as prose, with or without colour", () => {
    const lines = [
      "let total = alpha + beta + gamma + delta + epsilon;",
      "return total; // a comment that is clearly longer than twenty columns",
    ];
    const source = ["```ts", ...lines, "```"].join("\n");
    expect(renderMarkdown(source, { style: plain, indent: "  ", columns: 20 })).toBe(
      ["  ```ts", ...lines.map((line) => `  ${line}`), "  ```"].join("\n"),
    );
    const styled = renderMarkdown(source, { style: colour, indent: "  ", columns: 20 });
    expect(stripSgr(styled)).toBe(lines.map((line) => `  ${line}`).join("\n"));
    for (const line of lines) expect(styled).toContain(colour.code(line));
    expect(writeEach(source, { style: colour, indent: "  ", columns: 20 })).toBe(styled);
  });

  // scenario: wrapping/wrapped-list-item
  it("keeps the hanging indent when a list item holds a word longer than the column count, with and without colour", () => {
    const long = "x".repeat(30);
    for (const style of [plain, colour]) {
      const marker = style.color ? "•" : "-";
      expect(stripSgr(renderMarkdown(`- a ${long} b`, { style, columns: 20 })).split("\n")).toEqual([
        `${marker} a`,
        `  ${long}`,
        "  b",
      ]);
    }
  });

  // scenario: wrapping/wrapped-list-item
  it("aligns the continuation lines of a list item under the first character of its text", () => {
    const item = "one two three four five six seven eight nine ten eleven twelve";
    for (const style of [plain, colour]) {
      const bullet = stripSgr(renderMarkdown(`- ${item}`, { style, columns: 20 })).split("\n");
      expect(bullet.length).toBeGreaterThan(1);
      expect(bullet[0]!.startsWith(style.color ? "• " : "- ")).toBe(true);
      for (const line of bullet.slice(1)) {
        expect(line.startsWith("  ")).toBe(true);
        expect(line[2]).not.toBe(" ");
      }
      for (const line of bullet) expect(cps(line)).toBeLessThanOrEqual(20);
      expect(bullet.map((line) => line.slice(2)).join(" ")).toBe(item);

      const numbered = stripSgr(renderMarkdown(`1. ${item}`, { style, columns: 20 })).split("\n");
      expect(numbered.length).toBeGreaterThan(1);
      expect(numbered[0]!.startsWith("1. ")).toBe(true);
      for (const line of numbered.slice(1)) {
        expect(line.startsWith("   ")).toBe(true);
        expect(line[3]).not.toBe(" ");
      }
      expect(numbered.map((line) => line.slice(3)).join(" ")).toBe(item);
    }
  });

  // scenario: wrapping/styling-does-not-count
  it("breaks a paragraph with bold and code where it breaks the visible text alone", () => {
    const source = "some **bold words here** and `code span` then more plain words to wrap around";
    const visible = "some bold words here and code span then more plain words to wrap around";
    for (const indent of ["", "  "]) {
      const styled = renderMarkdown(source, { style: colour, indent, columns: 20 });
      const expected = renderMarkdown(visible, { style: plain, indent, columns: 20 });
      expect(stripSgr(styled).split("\n").length).toBeGreaterThan(1);
      expect(stripSgr(styled)).toBe(expected);
      expect(styled).toContain(colour.bold("bold"));
      expect(styled).toContain(colour.code("code"));
    }
  });
});

describe("fence lines with Unicode line separators", () => {
  // Regression: wrapping without colour used to throw on a fence line that holds U+2028 or U+2029.
  it("writes them as in the source, without throwing, when wrapping without colour", () => {
    const source = "```ts\u2028note with several words in it\nconst a = 1;\u2029and more words here\n```\nafter the block";
    let out = "";
    expect(() => {
      out = renderMarkdown(source, { style: plain, columns: 20 });
    }).not.toThrow();
    expect(out).toBe(source);
    expect(writeEach(source, { style: plain, columns: 20 })).toBe(source);
  });
});
