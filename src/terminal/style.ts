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

export function colorEnabled(stream: { isTTY?: boolean }, env: NodeJS.ProcessEnv): boolean {
  return stream.isTTY === true && !env.NO_COLOR;
}

// SGR codes that open and close each style.
const SGR = {
  user: ["36", "39"],
  planner: ["1;35", "22;39"],
  success: ["32", "39"],
  warning: ["33", "39"],
  failure: ["31", "39"],
  dim: ["2", "22"],
  bold: ["1", "22"],
  italic: ["3", "23"],
  code: ["34", "39"],
} as const;

export type Style = { color: boolean } & Record<keyof typeof SGR, (text: string) => string>;

const ESC = String.fromCharCode(0x1b);
const BEL = String.fromCharCode(0x07);

export function createStyle(color: boolean): Style {
  const style = (name: keyof typeof SGR) => {
    const [open, close] = SGR[name];
    return (text: string) => (color ? `${ESC}[${open}m${text}${ESC}[${close}m` : text);
  };
  return {
    color,
    user: style("user"),
    planner: style("planner"),
    success: style("success"),
    warning: style("warning"),
    failure: style("failure"),
    dim: style("dim"),
    bold: style("bold"),
    italic: style("italic"),
    code: style("code"),
  };
}

// Built from strings so that no regular expression literal holds a control character.
// Each introducer and the string terminator has a two-byte ESC form and a one-byte C1 form.
const c1 = (code: number) => String.fromCharCode(code);
const CSI = `(?:${ESC}\\[|${c1(0x9b)})`;
const OSC = `(?:${ESC}\\]|${c1(0x9d)})`;
// DCS, SOS, PM and APC.
const STRING = `(?:${ESC}[PX^_]|[${c1(0x90)}${c1(0x98)}${c1(0x9e)}${c1(0x9f)}])`;
const ST = `(?:${ESC}\\\\|${c1(0x9c)})`;
const BODY = `[^\\n${ESC}${c1(0x9c)}`;

// No part of a sequence matches a newline, so one never extends past its line.
const SEQUENCES = new RegExp(
  [
    // CSI: parameters, intermediates and a final byte.
    `${CSI}[0-?]*[ -/]*[@-~]`,
    // OSC, ended by BEL or by the string terminator.
    `${OSC}${BODY}${BEL}]*(?:${BEL}|${ST})`,
    // The other strings, ended by the string terminator only.
    `${STRING}${BODY}]*${ST}`,
    // Any other sequence. The openers of the forms above are left out, so an
    // unfinished one loses only its control characters and keeps its text.
    `${ESC}(?:[ -/]+[0-~]|(?![PX^_\\[\\]])[0-~])`,
  ].join("|"),
  "g",
);

// C0 except tab (0x09) and newline (0x0a), then DEL and C1.
const CONTROLS = new RegExp(
  `[${String.fromCharCode(0)}-${String.fromCharCode(8)}` +
    `${String.fromCharCode(0x0b)}-${String.fromCharCode(0x1f)}` +
    `${String.fromCharCode(0x7f)}-${String.fromCharCode(0x9f)}]`,
  "g",
);

export function stripControls(text: string): string {
  return text.replace(SEQUENCES, "").replace(CONTROLS, "");
}
