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

// Colour decision, the style set and control-sequence removal for the terminal helpers.

import { describe, expect, it } from "vitest";
import { colorEnabled, createStyle, stripControls, type Style } from "../src/terminal/style.js";

const ESC = "\x1b";
const BEL = "\x07";

// A stream that is (or is not) a terminal; only `isTTY` is read by the code under test.
const terminal = { isTTY: true } as unknown as NodeJS.WriteStream;
const pipe = { isTTY: false } as unknown as NodeJS.WriteStream;
const missingTTY = {} as unknown as NodeJS.WriteStream;
const env = (vars: Record<string, string>): NodeJS.ProcessEnv => ({ ...vars });

// The numeric SGR parameters that appear in escape sequences of the form ESC [ params m.
// Parsed by hand so the test does not depend on exact byte strings or on control characters in a regex.
function sgrCodes(text: string): Set<number> {
  const codes = new Set<number>();
  for (let i = text.indexOf(ESC); i !== -1; i = text.indexOf(ESC, i + 1)) {
    if (text[i + 1] !== "[") continue;
    let j = i + 2;
    let params = "";
    while (j < text.length && /[0-9;]/.test(text[j]!)) params += text[j++];
    if (text[j] !== "m") continue;
    for (const p of params.split(";")) if (p !== "") codes.add(Number(p));
  }
  return codes;
}

// True when the last escape sequence in the text is an SGR reset of the styling it opened.
function endsWithReset(text: string): boolean {
  const i = text.lastIndexOf(ESC);
  if (i === -1 || text[i + 1] !== "[" || !text.endsWith("m")) return false;
  const params = text.slice(i + 2, -1);
  if (!/^[0-9;]*$/.test(params)) return false;
  return params.split(";").every((p) => ["", "0", "22", "23", "39"].includes(p));
}

// True when the text holds a C0 or C1 control character or DEL, other than newline and tab.
function hasControlChars(text: string): boolean {
  return [...text].some((ch) => {
    const c = ch.codePointAt(0)!;
    return (c < 0x20 && c !== 0x0a && c !== 0x09) || (c >= 0x7f && c <= 0x9f);
  });
}

describe("colour decision", () => {
  // scenario: colour-decision/terminal-without-no-color
  it("enables colour on a terminal when NO_COLOR is unset or empty", () => {
    expect(colorEnabled(terminal, env({}))).toBe(true);
    expect(colorEnabled(terminal, env({ NO_COLOR: "" }))).toBe(true);
  });

  // scenario: colour-decision/no-color-set
  it("disables colour on a terminal when NO_COLOR is any non-empty string, including 0", () => {
    expect(colorEnabled(terminal, env({ NO_COLOR: "1" }))).toBe(false);
    expect(colorEnabled(terminal, env({ NO_COLOR: "0" }))).toBe(false);
    expect(colorEnabled(terminal, env({ NO_COLOR: "yes" }))).toBe(false);
  });

  // scenario: colour-decision/not-a-terminal
  it("disables colour when the stream is not a terminal or isTTY is missing", () => {
    expect(colorEnabled(pipe, env({}))).toBe(false);
    expect(colorEnabled(missingTTY, env({}))).toBe(false);
    expect(colorEnabled(pipe, env({ NO_COLOR: "" }))).toBe(false);
  });

  // scenario: colour-decision/styles-with-colour
  it("createStyle with colour applies each style's SGR code and ends its own styling", () => {
    const style: Style = createStyle(true);
    const expected: Array<[Exclude<keyof Style, "color">, number[]]> = [
      ["user", [36]],
      ["planner", [1, 35]],
      ["success", [32]],
      ["warning", [33]],
      ["failure", [31]],
      ["dim", [2]],
      ["bold", [1]],
      ["italic", [3]],
      ["code", [34]],
    ];
    for (const [name, codes] of expected) {
      const out = style[name]("sample text");
      expect(out, name).toContain("sample text");
      for (const code of codes) expect(sgrCodes(out), `${name} should use SGR ${code}`).toContain(code);
      expect(endsWithReset(out), `${name} should end its own styling`).toBe(true);
    }
  });

  // scenario: colour-decision/styles-without-colour
  it("createStyle without colour returns each text exactly as given", () => {
    const style: Style = createStyle(false);
    const names: Array<Exclude<keyof Style, "color">> = [
      "user", "planner", "success", "warning", "failure", "dim", "bold", "italic", "code",
    ];
    for (const name of names) {
      expect(style[name]("sample text"), name).toBe("sample text");
      expect(style[name](""), name).toBe("");
    }
  });
});

describe("control sequences are removed", () => {
  // scenario: control-sequences-are-removed/complete-sequences
  it("removes colour, cursor and OSC sequences whole and keeps the text around them", () => {
    const input = `a ${ESC}[31mred${ESC}[0m ${ESC}[1A${ESC}[2Kb${ESC}]0;t${BEL}c${ESC}]0;u${ESC}\\d`;
    expect(stripControls(input)).toBe("a red bcd");
  });

  // scenario: control-sequences-are-removed/single-control-characters
  it("removes carriage return, backspace, BEL, DEL, C1 and NUL but keeps newlines and tabs", () => {
    const input = "a\rb\bc\x07d\x7fe\x81f\ng\th\x00i";
    const out = stripControls(input);
    expect(out).toBe("abcdef\ng\thi");
    expect(hasControlChars(out)).toBe(false);
  });

  // scenario: control-sequences-are-removed/sequence-that-never-ends
  it("removes control characters from an unterminated OSC, keeps the rest of its line, and leaves the next line unchanged", () => {
    const out = stripControls(`one${ESC}]0;no end\ntwo`);
    const lines = out.split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("one");
    expect(lines[0]).toContain("no end");
    expect(lines[1]).toBe("two");
    expect(hasControlChars(out)).toBe(false);
  });
});
