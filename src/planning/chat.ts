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

export interface ChatIO {
  /** Show the prompt and read one line, or return null at end of input. */
  readLine(): Promise<string | null>;
  write(text: string): void;
  interrupt: AbortSignal;
  isTTY?: boolean;
}

interface ChatInput {
  adapter: HarnessAdapter;
  request: StepRequest;
  io: ChatIO;
  onTurn?: (turn: number, step?: StepResult) => void;
}

type ChatResult = { turns: number; sessionRef: SessionRef | null } &
  ({ ok: true } | { ok: false; error: string });

function writeMetadata(io: ChatIO, { tokens, costUsd }: StepResult): void {
  const counts: string[] = [];
  if (tokens?.input !== undefined) counts.push(`${tokens.input.toLocaleString("en-US")} in`);
  if (tokens?.output !== undefined) counts.push(`${tokens.output.toLocaleString("en-US")} out`);
  const parts = [];
  if (counts.length) parts.push(counts.join(" / "));
  if (typeof costUsd === "number") parts.push(`$${costUsd}`);
  if (parts.length === 0) return;
  const line = `· ${parts.join(" · ")}`;
  io.write(io.isTTY ? `\x1b[2m${line}\x1b[0m\n` : `${line}\n`);
}

export async function runChat({ adapter, request, io, onTurn }: ChatInput): Promise<ChatResult> {
  let turns = 0;
  let sessionRef: SessionRef | null = null;
  const fail = (error: string): ChatResult => {
    io.write(`${error}\n`);
    return { ok: false, turns, sessionRef, error };
  };
  if (!adapter.chatTurn) return fail(`${adapter.name} does not support planning chat`);

  const signal = request.signal ? AbortSignal.any([io.interrupt, request.signal]) : io.interrupt;
  let prompt = request.prompt;
  let resumeSessionId = request.resumeSessionId;
  for (;;) {
    if (signal.aborted) return fail("Planning chat interrupted");

    let working = true;
    let needsNewline = false;
    const clearWorking = () => {
      if (working && io.isTTY) io.write("\r\x1b[2K");
      working = false;
    };
    io.write(io.isTTY ? "Working…" : "Working…\n");
    turns++;
    let step: StepResult;
    try {
      step = await adapter.chatTurn({ ...request, prompt, resumeSessionId, signal, onSession: (ref) => {
        sessionRef = ref;
        request.onSession?.(ref);
      } }, (text) => {
        if (!text || signal.aborted) return;
        clearWorking();
        io.write(text);
        needsNewline = !text.endsWith("\n");
      });
    } catch (error) {
      clearWorking();
      if (needsNewline) io.write("\n");
      onTurn?.(turns);
      return fail(signal.aborted ? "Planning chat interrupted" : error instanceof Error ? error.message : String(error));
    }
    clearWorking();
    if (needsNewline) io.write("\n");
    sessionRef = step.sessionRef ?? sessionRef;
    onTurn?.(turns, step);
    writeMetadata(io, step);
    if (signal.aborted) return fail("Planning chat interrupted");
    if (step.timedOut) return fail(step.error ?? `${adapter.name} timed out`);
    if (!step.ok) return fail(step.error ?? `${adapter.name} turn failed`);

    let line: string | null;
    do {
      line = await io.readLine();
      if (signal.aborted) return fail("Planning chat interrupted");
    } while (line?.trim() === "");
    if (line === null || line.trim() === "/done") return { ok: true, turns, sessionRef };

    resumeSessionId = sessionRef?.sessionId ?? resumeSessionId;
    if (!resumeSessionId) return fail(`${adapter.name} did not report a session id`);
    prompt = line;
  }
}
