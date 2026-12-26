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

// C1 forms of the control sequences, and the attributes each style closes.

import { describe, expect, it } from "vitest";
import { createStyle, stripControls } from "../src/terminal/style.js";

const c = (code: number) => String.fromCharCode(code);
const ESC = c(0x1b);
const BEL = c(0x07);
const [DCS, SOS, CSI, ST, OSC, PM, APC] = [0x90, 0x98, 0x9b, 0x9c, 0x9d, 0x9e, 0x9f].map(c);

describe("C1 control sequences", () => {
  // scenario: control-sequences-are-removed/complete-sequences
  it("removes C1 CSI and OSC sequences whole, with any terminator", () => {
    const input = `a ${CSI}31mred${CSI}0m ${OSC}0;t${BEL}b${OSC}0;u${ST}c${OSC}0;v${ESC}\\d${ESC}]0;w${ST}e`;
    expect(stripControls(input)).toBe("a red bcde");
  });

  // scenario: control-sequences-are-removed/complete-sequences
  it("removes DCS, SOS, PM and APC strings opened by a C1 character", () => {
    const input = [DCS, SOS, PM, APC].map((open) => `${open}payload${ST}x`).join("");
    expect(stripControls(input)).toBe("xxxx");
  });

  // scenario: control-sequences-are-removed/sequence-that-never-ends
  it("keeps the text of an unterminated C1 OSC and does not cross the newline", () => {
    expect(stripControls(`one${OSC}0;no end\ntwo${ST}`)).toBe("one0;no end\ntwo");
  });
});

// The numeric SGR parameters in a run of escape sequences, however they are grouped.
const sgrCodes = (text: string) =>
  text
    .split(`${ESC}[`)
    .slice(1)
    .flatMap((sequence) => sequence.slice(0, sequence.indexOf("m")).split(";").map(Number));

describe("style resets", () => {
  // scenario: colour-decision/styles-with-colour
  it("closes every attribute it opens", () => {
    const style = createStyle(true);
    const expected = {
      user: [[36], [39]],
      planner: [[1, 35], [22, 39]],
      success: [[32], [39]],
      warning: [[33], [39]],
      failure: [[31], [39]],
      dim: [[2], [22]],
      bold: [[1], [22]],
      italic: [[3], [23]],
      code: [[34], [39]],
    } as const;
    for (const [name, [open, close]] of Object.entries(expected)) {
      const out = style[name as keyof typeof expected]("x");
      const [before = "", after = ""] = out.split("x");
      expect(sgrCodes(before), name).toEqual(expect.arrayContaining([...open]));
      expect(sgrCodes(after), name).toEqual(expect.arrayContaining([...close]));
    }
  });
});
