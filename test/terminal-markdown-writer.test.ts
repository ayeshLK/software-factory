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
import { createMarkdownWriter, renderMarkdown } from "../src/terminal/markdown.js";
import { createStyle, stripControls, type Style } from "../src/terminal/style.js";

const ESC = String.fromCharCode(0x1b);

// Marks styled text with tags, so that the tests can read what was styled.
const tag = (name: string) => (text: string) => `<${name}>${text}</${name}>`;
const tagged: Style = {
  ...createStyle(true),
  bold: tag("b"),
  italic: tag("i"),
  code: tag("c"),
};

function written(parts: string[], style: Style, indent?: string): string[] {
  const calls: string[] = [];
  const writer = createMarkdownWriter({ write: (text) => calls.push(text), style, indent });
  for (const part of parts) writer.write(part);
  writer.end();
  return calls;
}

// Streamed headings and code lines are styled part by part; join the parts.
const merged = (text: string) => text.replace(/<\/(\w)><\1>/g, "");

// Renders in one part and one character at a time, which must agree.
function render(source: string, style = tagged, indent?: string): string {
  const whole = renderMarkdown(source, { style, indent });
  expect(merged(written(source.split(""), style, indent).join(""))).toBe(merged(whole));
  return whole;
}

const ALL = [
  "## Title *x*",
  "**a b**, *c*, _d_ and `e`",
  "[docs](https://example.com/a)",
  "- one",
  "  * two",
  "+ three",
  "1. four",
  "```ts",
  "**x**",
  "# y",
  "```",
  "",
].join("\n");

describe("markdown with colour", () => {
  // scenario: streamed-markdown-with-colour/headings, streamed-markdown-with-colour/bold-italic-and-code, streamed-markdown-with-colour/links, streamed-markdown-with-colour/list-items, streamed-markdown-with-colour/fenced-code-block, streamed-markdown-with-colour/element-split-between-parts
  it("styles the seven elements", () => {
    expect(render(ALL)).toBe(
      [
        "<b>Title *x*</b>",
        "<b>a b</b>, <i>c</i>, <i>d</i> and <c>e</c>",
        "docs (https://example.com/a)",
        "• one",
        "  • two",
        "• three",
        "1. four",
        "<c>**x**</c>",
        "<c># y</c>",
        "",
      ].join("\n"),
    );
  });

  // scenario: streamed-markdown-with-colour/text-that-is-not-a-marker
  it("writes other text as it is", () => {
    const source = [
      "snake_case_name and 2 * 3 * 4 and __init__",
      "see **this",
      "a ` tick and `open",
      "> **quoted**",
      "| `a` |",
      "![alt](x.png)",
      "* * *",
      "***all*** \\*no\\*",
      "~~~",
    ].join("\n");
    expect(render(source)).toBe(source);
  });

  // scenario: streamed-markdown-with-colour/text-that-is-not-a-marker
  it("writes markers after an unclosed bold or backtick as they are", () => {
    for (const source of [
      "see **unfinished _word_",
      "see **unfinished `code` and [a](b)",
      "see `unfinished _word_",
      "see `unfinished **bold** and *it*",
    ]) {
      expect(render(source)).toBe(source);
      expect(render(`${source}\n**a**`)).toBe(`${source}\n<b>a</b>`);
    }
  });

  // scenario: streamed-markdown-with-colour/text-that-is-not-a-marker
  it("writes a tilde block as it is, and styles again after it", () => {
    const block = "~~~~md\n**x**\n# y\n```\n~~~\n- z\n  ~~~~\n";
    expect(render(`${block}**a**`)).toBe(`${block}<b>a</b>`);
    expect(render("~~~\n**x**\n# y\n~~~")).toBe("~~~\n**x**\n# y\n~~~");
    expect(render("```\n~~~\n```\n**a**")).toBe("<c>~~~</c>\n<b>a</b>");
  });

  // scenario: streamed-markdown-with-colour/text-that-is-not-a-marker
  it("writes the line that opens a tilde block as it is", () => {
    for (const source of ["~~~ **example**\n~~~", "  ~~~~ `a` [b](c)\n  ~~~~"]) {
      expect(render(source)).toBe(source);
    }
  });

  // scenario: streamed-markdown-with-colour/bold-italic-and-code, streamed-markdown-with-colour/element-split-between-parts
  it("closes an element whose nested marker closes right before it", () => {
    expect(render("**outer *inner***")).toBe("<b>outer *inner*</b>");
    expect(render("*outer **inner***")).toBe("<i>outer **inner**</i>");
  });

  // scenario: streamed-markdown-with-colour/bold-italic-and-code, streamed-markdown-with-colour/element-split-between-parts
  it("does not close an element on a marker inside nested code", () => {
    for (const [source, shown] of [
      ["**a `**` b**", "<b>a `**` b</b>"],
      ["*a `*` b*", "<i>a `*` b</i>"],
      ["_a `_` b_", "<i>a `_` b</i>"],
      ["**a ``x ` ** y`` b**", "<b>a ``x ` ** y`` b</b>"],
      ["**a `**", "**a `**"],
    ] as const) {
      expect(render(source)).toBe(shown);
      let output = "";
      const writer = createMarkdownWriter({ write: (text) => (output += text), style: tagged });
      for (const char of source) writer.write(char);
      writer.end();
      expect(output).toBe(shown);
    }
  });

  // scenario: what-the-writer-holds-back/partial-words-without-wrapping
  it("writes a bracket at once when a space follows it", () => {
    let output = "";
    const writer = createMarkdownWriter({ write: (text) => (output += text), style: tagged });
    for (const char of "[ plain text") writer.write(char);
    expect(output).toBe("[ plain text");
  });

  // scenario: what-the-writer-holds-back/end-with-held-text
  it("writes held text when ended", () => {
    expect(written(["see **this"], tagged).join("")).toBe("see **this");
  });
});

describe("markdown without colour", () => {
  // scenario: streamed-markdown-without-colour/source-kept
  it("keeps the source", () => {
    expect(render(ALL, createStyle(false))).toBe(ALL);
  });

  // scenario: streamed-markdown-without-colour/cleaned-and-indented
  it("removes sequences and indents lines that are not empty", () => {
    const source = `a ${ESC}[31mred${ESC}[0m\n\nb`;
    expect(render(source, createStyle(false), "  ")).toBe("  a red\n\n  b");
  });
});

describe("what the writer holds back", () => {
  // scenario: what-the-writer-holds-back/escape-sequence-split-between-parts
  it("never writes a piece of a split sequence", () => {
    const source = `a${ESC}[1;31mb${ESC}]0;t${ESC}\\c${ESC}(Bd${ESC}Pq${ESC}\\e`;
    for (let cut = 0; cut <= source.length; cut++) {
      const parts = [source.slice(0, cut), source.slice(cut)];
      expect(written(parts, createStyle(false)).join("")).toBe(stripControls(source));
    }
  });

  // scenario: what-the-writer-holds-back/unfinished-escape-sequence
  it("holds an unfinished sequence until the line ends", () => {
    expect(written([`a${ESC}]0;t`, " more", "\nnext"], createStyle(false))).toEqual([
      "a",
      "]0;t more\nnext",
    ]);
  });

  // scenario: what-the-writer-holds-back/partial-words-without-wrapping
  it("writes part of a word at once", () => {
    expect(written(["hel", "lo"], tagged)).toEqual(["hel", "lo"]);
  });

  // scenario: what-the-writer-holds-back/surrogate-pair-split-between-parts
  it("writes both halves of a surrogate pair together", () => {
    const [high, low] = "😀".split("") as [string, string];
    expect(written([`a${high}`, `${low}b`], tagged)).toEqual(["a", "😀b"]);
  });
});

describe("streamed inline elements that never close", () => {
  // Regression: an unfinished element used to be rescanned on every streamed character, which is quadratic.
  it("writes a long unfinished element one character at a time without rescanning it each time", () => {
    for (const opener of ["**", "`", "*"]) {
      const source = `${opener}${"word ".repeat(6_000)}\nnext line`;
      const started = performance.now();
      const out = written(source.split(""), tagged).join("");
      const elapsed = performance.now() - started;
      expect(out).toBe(source);
      expect(elapsed, `opener ${opener}`).toBeLessThan(1000);
    }
  }, 60_000);
});
