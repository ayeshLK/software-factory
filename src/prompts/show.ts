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

import { assemble, renderLayers, type AssembleInput } from "./assemble.js";
import { isPromptKey, PROMPT_KEYS, type PromptKey } from "./core.js";
import type { PromptSet } from "./load.js";

/** `coder` is a key; `reviewer` and `planner` stand for each of their prompts. */
export function expandRole(name: string): PromptKey[] {
  if (isPromptKey(name)) return [name];
  const matches = PROMPT_KEYS.filter((k) => k.startsWith(`${name}.`));
  if (matches.length === 0) throw new Error(`unknown role or prompt "${name}"; known: ${PROMPT_KEYS.join(", ")}`);
  return [...matches];
}

/** Everything an agent in this role would be given, with layer boundaries. Run input appears as a placeholder. */
export function showPrompt(set: PromptSet, name: string, options: Pick<AssembleInput, "harness" | "model" | "mode" | "ui" | "stepLimitMs"> = {}): string {
  return expandRole(name)
    .map((key) => {
      const a = assemble(set, key, {
        harness: options.harness,
        model: options.model,
        mode: options.mode ?? (options.ui ? "interactive" : "headless"),
        ui: options.ui,
        stepLimitMs: options.stepLimitMs,
        runInput: "<run input: the plan, the task, and any feedback or diff for this step>",
      });
      const notes = a.customizations.length ? `\nCustomizations in effect:\n${a.customizations.map((c) => `  - ${c}`).join("\n")}\n` : "";
      return `##### ${key}${options.harness ? ` on ${options.harness}` : ""} #####${notes}\n${renderLayers(a)}`;
    })
    .join("\n\n");
}
