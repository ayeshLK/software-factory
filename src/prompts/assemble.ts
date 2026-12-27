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

import { createHash } from "node:crypto";
import { coreLayer, type CoreContext, type PromptKey } from "./core.js";
import type { Harness, PromptSet } from "./load.js";
import { substitute, type PromptValues } from "./variables.js";

export type LayerName = "core" | "role" | "additions" | "input";

export interface Layer {
  name: LayerName;
  /** Where the text came from, for `prompts show` and the trace. */
  source: string;
  text: string;
  hash: string;
}

export interface AssembleInput extends CoreContext {
  harness?: Harness;
  model?: string;
  values?: PromptValues;
  /** The run input layer: the plan, task, feedback or diff for this step. */
  runInput: string;
}

export interface Assembled {
  layers: Layer[];
  /** Layers one to three: what goes to the harness as role instructions. */
  system: string;
  /** Layer four: the message for this step. */
  prompt: string;
  /** Hash of each layer, for the trace. */
  promptHashes: Record<LayerName, string>;
  customizations: string[];
}

const hash = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 12);

const HEADINGS = { core: "Factory rules (fixed)", role: "Role instructions", additions: "Additional guidance" } as const;

/**
 * Build a step's prompt from four layers, always in this order: the core produced in code, the role layer,
 * the user and project additions, and the run input. The core cannot be influenced by files.
 */
export function assemble(set: PromptSet, key: PromptKey, input: AssembleInput): Assembled {
  const values: PromptValues = { role: key.split(".")[0], harness: input.harness, model: input.model, ...input.values };
  const { role, additions } = set.resolve(key, input.harness);
  const core = coreLayer(key, { mode: input.mode, ui: input.ui, followUp: input.followUp, stepLimitMs: input.stepLimitMs });
  const roleText = substitute(role.text, values);
  const addText = additions.map((a) => `(from ${a.origin} guidance)\n${substitute(a.text, values)}`).join("\n\n");
  const layer = (name: LayerName, source: string, text: string): Layer => ({ name, source, text, hash: hash(text) });
  const layers: Layer[] = [
    layer("core", "built into the factory (not overridable)", core),
    layer("role", role.file, roleText),
    layer("additions", additions.length ? additions.map((a) => a.file).join(", ") : "none", addText),
    layer("input", "this step", input.runInput),
  ];
  const system = [`# ${HEADINGS.core}\n${core}`, `# ${HEADINGS.role}\n${roleText}`, ...(addText ? [`# ${HEADINGS.additions}\n${addText}`] : [])].join("\n\n");
  return {
    layers,
    system,
    prompt: input.runInput,
    promptHashes: Object.fromEntries(layers.map((l) => [l.name, l.hash])) as Record<LayerName, string>,
    customizations: set.customizations(key, input.harness),
  };
}

/** The same assembly, laid out for a person: every layer under a boundary that says where it came from. */
export function renderLayers(a: Assembled): string {
  return a.layers
    .map((l, i) => `===== layer ${i + 1} of 4: ${l.name} (${l.source}) [${l.hash}] =====\n${l.text || "(empty)"}`)
    .join("\n\n");
}
