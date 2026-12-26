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
import { readFileSync } from "node:fs";
import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import { main } from "../src/cli.js";
import type { StepRequest } from "../src/harness/types.js";
import { world } from "./support/e2e.js";

// Acceptance tests for the CLI's planning chat on a terminal, with the environment the CLI is given
// (`parentEnv`) deciding colour. The stdout is a fake terminal: it is an EventEmitter with `isTTY`,
// `columns` and `write`, so the chat's readline can use it.

const ESC = String.fromCharCode(27);

/** Every CSI sequence in `text` with its start, its end, its parameters and its final byte. */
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

/** The SGR parameters (split on `;`) of every colour, bold, italic or dim code in `text`. */
const sgrParams = (text: string): string[] =>
  csiSequences(text)
    .filter((s) => s.final === "m")
    .flatMap((s) => s.params.split(";"));

/** The text of a line as a terminal shows it: what follows the last carriage return or erase code, without styling. */
function visible(line: string): string {
  let cut = line.lastIndexOf("\r") + 1;
  for (const s of csiSequences(line)) if (s.final !== "m") cut = Math.max(cut, s.end);
  return stripCsi(line.slice(cut));
}

const screen = (raw: string): string[] => raw.split("\n").map(visible);

/**
 * Plans one run with the chat on a fake terminal. The chat's first turn replies with a sentence and
 * then plans with the world's Claude; the reader gets "/done" from stdin.
 */
async function planWithChat(parentEnv: Record<string, string>) {
  const w = await world();
  const base = w.env();
  const claude = base.adapters!.claude;
  const adapters = {
    ...base.adapters!,
    claude: {
      ...claude,
      chatTurn: async (req: StepRequest, onText: (t: string) => void) => {
        onText("Plan is ready.");
        return claude.run(req);
      },
    },
  };
  let raw = "";
  const stdout = Object.assign(new EventEmitter(), {
    isTTY: true,
    columns: 80,
    write: (s: string) => {
      raw += s;
      return true;
    },
  });
  const code = await main(["run", "add a slugify helper", "--planning-ui", "chat"], w.env({ adapters, terminal: true, stdout, stdin: Readable.from(["/done\n"]), parentEnv: { SOFTWARE_FACTORY_HOME: w.home, ...parentEnv } }));
  return { raw, code };
}

describe("planning chat colour in the CLI", () => {
  // scenario: planning-chat-colours/no-color-on-a-terminal
  it("scenario: planning-chat-colours/no-color-on-a-terminal — with NO_COLOR set in the CLI's environment on a terminal, the chat writes no colour, bold, italic or dim code and still erases the working indicator", async () => {
    const { raw } = await planWithChat({ NO_COLOR: "1" });
    const lines = screen(raw);
    expect(lines).toContain("Planner");
    expect(lines).toContain("  Plan is ready.");
    expect(sgrParams(raw)).toEqual([]);
    // The working indicator is erased with a cursor code before the label.
    const label = raw.indexOf("Planner");
    expect(label).toBeGreaterThan(0);
    expect(csiSequences(raw.slice(0, label)).some((s) => s.final !== "m")).toBe(true);
  });

  // scenario: planning-chat-colours/colours-on-a-terminal
  it("scenario: planning-chat-colours/colours-on-a-terminal — control: without NO_COLOR on a terminal the Planner label is written in colour 35", async () => {
    const { raw } = await planWithChat({});
    const label = raw.indexOf("Planner");
    expect(label).toBeGreaterThan(0);
    const lineStart = raw.lastIndexOf("\n", label - 1) + 1;
    expect(sgrParams(raw.slice(lineStart, label))).toContain("35");
    expect(stripCsi(raw)).toContain("  Plan is ready.");
  });
});

// Documentation for the task's README change. No plan scenario covers the README itself.
describe("planning chat colour documentation", () => {
  it("README says the chat uses colour on a terminal and that NO_COLOR turns it off", () => {
    const readme = readFileSync("README.md", "utf8");
    expect(readme).toContain("NO_COLOR");
    expect(readme).toMatch(/chat[^\n]*colou?r|colou?r[^\n]*chat/i);
  });
});
