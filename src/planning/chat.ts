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

import type { HarnessAdapter, StepRequest, StepResult } from "../harness/types.js";
import type { SessionRef } from "../schemas/events.js";
import { createMarkdownWriter, type MarkdownWriter } from "../terminal/markdown.js";
import { createStyle, stripControls, type Style } from "../terminal/style.js";

export interface ChatIO {
  /** Show the prompt and read one line, or return null at end of input. */
  readLine(): Promise<string | null>;
  write(text: string): void;
  interrupt: AbortSignal;
  isTTY?: boolean;
  /** Plain when unset. */
  style?: Style;
  /** Read again for each message. */
  columns?: number;
}

interface ChatInput {
  adapter: HarnessAdapter;
  request: StepRequest;
  io: ChatIO;
  onTurn?: (turn: number, step?: StepResult) => void;
}

type ChatResult = { turns: number; sessionRef: SessionRef | null } &
  ({ ok: true } | { ok: false; error: string });

function writeMetadata(io: ChatIO, style: Style, { tokens, costUsd }: StepResult): void {
  const counts: string[] = [];
  if (tokens?.input !== undefined) counts.push(`${tokens.input.toLocaleString("en-US")} in`);
  if (tokens?.output !== undefined) counts.push(`${tokens.output.toLocaleString("en-US")} out`);
  const parts = [];
  if (counts.length) parts.push(counts.join(" / "));
  if (typeof costUsd === "number") parts.push(`$${costUsd}`);
  if (parts.length === 0) return;
  io.write(`  ${style.dim(`· ${parts.join(" · ")}`)}\n\n`);
}

// Lays out one turn's reply: the label, then each message as indented Markdown,
// with one blank line between messages and after the reply. The blank lines that
// a message starts or ends with are not shown.
function createReply(io: ChatIO, style: Style, clearWorking: () => void) {
  let writer: MarkdownWriter | undefined;
  let labelled = false;
  let shown = false; // the current message has visible text
  let held = ""; // whitespace that is written only if more text follows

  // Whether the text shows nothing: whitespace, styled or not.
  const blank = (text: string): boolean => !stripControls(text).trim();

  const show = (output: string): void => {
    // More whitespace only joins what already waits, without reading it again.
    if ((!shown || held) && blank(output)) {
      held += output;
      return;
    }
    let text = held + output;
    if (!shown) {
      if (blank(text)) {
        held = text;
        return;
      }
      clearWorking();
      io.write(labelled ? "\n" : `${style.planner("Planner")}\n`);
      labelled = shown = true;
      const lines = text.split("\n");
      text = lines.slice(lines.findIndex((line) => !blank(line))).join("\n");
    }
    // The blank lines at the end wait. Each line is looked at once.
    const lines = text.split("\n");
    let last = lines.length - 1;
    while (last > 0 && blank(lines[last]!)) last--;
    held = lines.slice(last + 1).map((line) => `\n${line}`).join("");
    text = lines.slice(0, last + 1).join("\n");
    if (text) io.write(text);
  };

  const endMessage = (): void => {
    writer?.end();
    if (shown) io.write("\n");
    writer = undefined;
    shown = false;
    held = "";
  };

  return {
    write(text: string): void {
      writer ??= createMarkdownWriter({ style, indent: "  ", columns: io.columns, write: show });
      writer.write(text);
    },
    endMessage,
    end(): void {
      endMessage();
      if (labelled) io.write("\n");
    },
  };
}

export async function runChat({ adapter, request, io, onTurn }: ChatInput): Promise<ChatResult> {
  let turns = 0;
  let sessionRef: SessionRef | null = null;
  const style = io.style ?? createStyle(false);
  const fail = (message: string): ChatResult => {
    const error = stripControls(message);
    io.write(`${style.failure(error)}\n`);
    return { ok: false, turns, sessionRef, error };
  };
  if (!adapter.chatTurn) return fail(`${adapter.name} does not support planning chat`);

  const signal = request.signal ? AbortSignal.any([io.interrupt, request.signal]) : io.interrupt;
  let prompt = request.prompt;
  let resumeSessionId = request.resumeSessionId;
  for (;;) {
    if (signal.aborted) return fail("Planning chat interrupted");

    let working = true;
    const clearWorking = () => {
      if (working && io.isTTY) io.write("\r\x1b[2K");
      working = false;
    };
    const reply = createReply(io, style, clearWorking);
    const endReply = () => {
      reply.end();
      clearWorking();
    };
    io.write(`${style.dim("Working…")}${io.isTTY ? "" : "\n"}`);
    turns++;
    let step: StepResult;
    try {
      step = await adapter.chatTurn({ ...request, prompt, resumeSessionId, signal, onSession: (ref) => {
        sessionRef = ref;
        request.onSession?.(ref);
      } }, (text) => {
        if (!signal.aborted) reply.write(text);
      }, () => {
        if (!signal.aborted) reply.endMessage();
      });
    } catch (error) {
      endReply();
      onTurn?.(turns);
      return fail(signal.aborted ? "Planning chat interrupted" : error instanceof Error ? error.message : String(error));
    }
    endReply();
    sessionRef = step.sessionRef ?? sessionRef;
    onTurn?.(turns, step);
    writeMetadata(io, style, step);
    if (signal.aborted) return fail("Planning chat interrupted");
    if (step.timedOut) return fail(step.error ?? `${adapter.name} timed out`);
    if (!step.ok) return fail(step.error ?? `${adapter.name} turn failed`);

    let line: string | null;
    do {
      line = await io.readLine();
      if (signal.aborted) return fail("Planning chat interrupted");
    } while (line?.trim() === "");
    if (line !== null) io.write("\n");
    if (line === null || line.trim() === "/done") return { ok: true, turns, sessionRef };

    resumeSessionId = sessionRef?.sessionId ?? resumeSessionId;
    if (!resumeSessionId) return fail(`${adapter.name} did not report a session id`);
    prompt = line;
  }
}
