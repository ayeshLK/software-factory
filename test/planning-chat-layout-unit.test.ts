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
import type { HarnessAdapter, StepResult } from "../src/harness/types.js";
import { runChat } from "../src/planning/chat.js";

describe("planning chat layout", () => {
  // scenario: planning-chat-layout/order-of-a-turn, planning-chat-layout/blank-lines-around-a-reply
  // scenario: message-boundaries-in-the-planning-chat/two-messages-in-one-turn, message-boundaries-in-the-planning-chat/message-without-text
  it("separates messages with one blank line, however the text is split", async () => {
    const out: string[] = [];
    const adapter = {
      name: "claude",
      chatTurn: async (_request: unknown, onText: (text: string) => void, onMessage?: () => void) => {
        onMessage?.();
        for (const char of "\n\nfirst **open\n\n\n") onText(char);
        onMessage?.();
        onMessage?.();
        onText("second\n\n");
        onMessage?.();
        return { ok: true, timedOut: false, tokens: { input: 1, output: 2 } } as StepResult;
      },
    } as unknown as HarnessAdapter;
    await runChat({
      adapter,
      request: { role: "planner", prompt: "p", system: "s", cwd: ".", model: "m", privilege: "plan-write", sessionId: "s" },
      io: { readLine: async () => null, write: (text) => { out.push(text); }, interrupt: new AbortController().signal },
    });
    expect(out.join("")).toBe("Working…\nPlanner\n  first **open\n\n  second\n\n  · 1 in / 2 out\n\n");
  });
});
