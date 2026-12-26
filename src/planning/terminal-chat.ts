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

import { createInterface } from "node:readline";
import type { Readable } from "node:stream";
import type { Style } from "../terminal/style.js";
import type { ChatIO } from "./chat.js";

export function openTerminalChat(
  input: NodeJS.ReadableStream,
  output: { write(text: string): unknown; isTTY?: boolean; columns?: number },
  options: { style?: Style } = {},
): ChatIO & { close(): void } {
  const isTTY = output.isTTY === true;
  const prompt = "You> ";
  // The user colour is opened with the prompt and left open for the typed text. Readline redraws
  // its prompt on a resize, so the coloured prompt is set only while a line is awaited.
  const [open = "", reset = ""] = isTTY && options.style?.color ? options.style.user("\n").split("\n") : [];
  let coloured = false;
  const interrupt = new AbortController();
  let prompting = false;
  let session = openReader();
  process.on("SIGINT", stop);

  function close(): void {
    process.off("SIGINT", stop);
    session.reader.close();
  }

  function resetColour(): void {
    if (!coloured) return;
    coloured = false;
    session.reader.setPrompt(prompt);
    output.write(reset);
  }

  function stop(): void {
    resetColour();
    if (prompting && input === process.stdin && isTTY) {
      // Restore the terminal and let Ctrl-C at the prompt exit the CLI as usual.
      close();
      process.kill(process.pid, "SIGINT");
      return;
    }
    interrupt.abort();
    session.reader.close();
  }

  function openReader() {
    const reader = createInterface({
      input,
      output: isTTY ? output as NodeJS.WritableStream : undefined,
      terminal: isTTY,
      prompt,
      crlfDelay: Infinity,
    });
    const session = { reader, lines: reader[Symbol.asyncIterator](), closed: false };
    reader.once("close", () => {
      session.closed = true;
      resetColour();
    });
    // Readline captures Ctrl-C itself while the terminal is in raw mode.
    reader.on("SIGINT", stop);
    return session;
  }

  return {
    isTTY,
    interrupt: interrupt.signal,
    style: options.style,
    get columns() { return output.columns; },
    write: (text) => { output.write(text); },
    readLine: async () => {
      if (interrupt.signal.aborted) return null;
      // Ctrl-D closes readline. A gate retry can still prompt on the same terminal. If the input
      // itself has ended, keep the old reader: it still holds the lines that were not read yet.
      if (isTTY && session.closed && !(input as Readable).readableEnded) session = openReader();
      prompting = true;
      try {
        if (isTTY && !session.closed) {
          coloured = open !== "";
          session.reader.setPrompt(`${open}${prompt}`);
          session.reader.prompt();
        }
        else output.write(prompt);
        const line = await session.lines.next();
        resetColour();
        if (isTTY && line.done) output.write("\n");
        return line.done ? null : line.value;
      } finally {
        resetColour();
        prompting = false;
      }
    },
    close,
  };
}
