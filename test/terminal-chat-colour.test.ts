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
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { main } from "../src/cli.js";
import { openTerminalChat } from "../src/planning/terminal-chat.js";
import { createStyle } from "../src/terminal/style.js";
import { world } from "./support/e2e.js";

const ESC = String.fromCharCode(0x1b);
const OPEN = `${ESC}[36m`;
const RESET = `${ESC}[39m`;

function terminal() {
  const input = new PassThrough();
  let written = "";
  const output = Object.assign(new EventEmitter(), { isTTY: true, columns: 80, write: (text: string) => { written += text; return true; } });
  const chat = openTerminalChat(input, output, { style: createStyle(true) });
  return { input, output, chat, written: () => written };
}

describe("terminal chat colour", () => {
  it("scenario: planning-chat-colours/typed-text", async () => {
    const t = terminal();
    const line = t.chat.readLine();
    t.input.write("hello\r");
    expect(await line).toBe("hello");
    const text = t.written();
    expect(text).toContain(`${OPEN}You> `);
    expect(text.indexOf("hello")).toBeGreaterThan(text.indexOf(OPEN));
    expect(text.indexOf(RESET)).toBeGreaterThan(text.lastIndexOf("hello"));
    t.chat.close();
  });

  for (const [name, key] of [["Ctrl-D", 0x04], ["Ctrl-C", 0x03]] as const) {
    it(`scenario: planning-chat-colours/colour-reset-when-input-ends (${name})`, async () => {
      const t = terminal();
      const line = t.chat.readLine();
      t.input.write(String.fromCharCode(key));
      expect(await line).toBeNull();
      expect(t.written().split(RESET)).toHaveLength(2);
      t.chat.close();
    });
  }

  it("scenario: planning-chat-colours/colour-reset-when-input-ends (closed)", () => {
    const t = terminal();
    void t.chat.readLine();
    t.chat.close();
    expect(t.written()).toContain(RESET);
  });

  it("scenario: planning-chat-colours/colour-reset-when-input-ends (resize between reads)", async () => {
    const t = terminal();
    const line = t.chat.readLine();
    t.input.write("hello\r");
    await line;
    const read = t.written().length;
    t.output.emit("resize");
    const redrawn = t.written().slice(read);
    expect(redrawn).toContain("You> ");
    expect(redrawn).not.toContain(OPEN);
    t.chat.close();
    expect(t.written().slice(read)).not.toContain(OPEN);
  });

  it("scenario: planning-chat-layout/resize-between-messages (columns are read each time)", () => {
    const t = terminal();
    expect(t.chat.columns).toBe(80);
    t.output.columns = 40;
    expect(t.chat.columns).toBe(40);
    t.chat.close();
  });
});

describe("planning chat colour in the CLI", () => {
  it("scenario: planning-chat-colours/no-color-on-a-terminal", async () => {
    const w = await world();
    const base = w.env();
    const claude = base.adapters!.claude;
    let written = "";
    const stdin = new PassThrough();
    // Answer once the prompt is shown, as a person would.
    const stdout = Object.assign(new EventEmitter(), { isTTY: true, write: (text: string) => {
      written += text;
      if (text === "You> ") setImmediate(() => stdin.write("/done\r"));
      return true;
    } });
    const adapters = {
      ...base.adapters!,
      claude: {
        ...claude,
        chatTurn: async (req: Parameters<typeof claude.run>[0], onText: (text: string) => void) => {
          onText("**Plan** is ready.");
          return claude.run(req);
        },
      },
    };
    const env = { ...w.env({ adapters }), stdout, terminal: true, stdin };
    env.parentEnv = { ...env.parentEnv, NO_COLOR: "1" };
    expect(await main(["run", "add a slugify helper"], env)).toBe(0);
    expect(written).toContain("Planner");
    expect(written).toContain(`\r${ESC}[2K`);
    for (const code of ["36", "1;35", "31", "2", "1", "3", "34"]) expect(written).not.toContain(`${ESC}[${code}m`);
  });

  it("README says the chat uses colour and how to turn it off // scenario: planning-chat-colours/no-color-on-a-terminal", () => {
    const readme = readFileSync("README.md", "utf8");
    expect(readme).toContain("NO_COLOR");
    expect(readme).toMatch(/colour/i);
  });
});
