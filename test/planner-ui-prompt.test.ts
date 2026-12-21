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
import { assemble } from "../src/prompts/assemble.js";
import { builtInPromptSet } from "../src/prompts/load.js";
import { showPrompt } from "../src/prompts/show.js";

// The core layer as `prompts show planner` prints it for the given UI.
const core = (ui: "chat" | "native") => {
  const shown = showPrompt(builtInPromptSet(), "planner.builtin", { mode: "interactive", ui } as never);
  const a = assemble(builtInPromptSet(), "planner.builtin", { runInput: "", mode: "interactive", ui } as never).layers[0]!.text;
  expect(shown).toContain(a);
  return shown;
};

describe("planner prompt for the chat UI", () => {
  // scenario: planner-prompt-for-the-chat-ui/chat-prompt
  it("chat core mentions /done and plain-text questions and does not tell the user to exit the session", () => {
    const text = core("chat");
    expect(text).toContain("/done");
    expect(text).toMatch(/plain text/i);
    expect(text).toMatch(/text only|text-only/i);
    expect(text).not.toMatch(/exit the session/i);
    expect(text).toContain("one focused question at a time");
  });

  // scenario: planner-prompt-for-the-chat-ui/native-prompt
  it("native core tells the planner the user can exit the session, and differs from chat", () => {
    const text = core("native");
    expect(text).toMatch(/exit the session/i);
    expect(text).not.toContain("/done");
    expect(text).not.toBe(core("chat"));
  });

  // scenario: planner-prompt-for-the-chat-ui/chat-prompt, planner-prompt-for-the-chat-ui/native-prompt
  it("prompts show planner accepts the UI", () => {
    const set = builtInPromptSet();
    const chat = showPrompt(set, "planner.builtin", { mode: "interactive", ui: "chat" } as never);
    const native = showPrompt(set, "planner.builtin", { mode: "interactive", ui: "native" } as never);
    expect(chat).toContain("/done");
    expect(native).toMatch(/exit the session/i);
    expect(native).not.toContain("/done");
  });
});
