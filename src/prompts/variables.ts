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

import type { PromptKey } from "./core.js";

/** Variables a prompt file may use, written {{name}}. Anything else is rejected at startup. */
export const VARIABLES = ["role", "harness", "model", "base_branch", "verification_commands"] as const;
export type VariableName = (typeof VARIABLES)[number];
export type PromptValues = Partial<Record<VariableName, string>>;

/**
 * Variables a role prompt must contain when a file REPLACES the built-in one, because the built-in
 * guidance depends on them. Appended additions need none.
 */
export const REQUIRED_WHEN_REPLACED: Partial<Record<PromptKey, VariableName[]>> = {
  coder: ["verification_commands"],
};

const USE = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;

export function variablesUsed(text: string): string[] {
  return [...new Set([...text.matchAll(USE)].map((m) => m[1]!))];
}

export function unknownVariables(text: string): string[] {
  return variablesUsed(text).filter((v) => !(VARIABLES as readonly string[]).includes(v));
}

export function missingVariables(text: string, required: readonly VariableName[]): VariableName[] {
  const used = new Set(variablesUsed(text));
  return required.filter((v) => !used.has(v));
}

/** Substitute values. A variable without a value becomes `<name>`, so the text still reads sensibly. */
export function substitute(text: string, values: PromptValues): string {
  return text.replace(USE, (_m, name: string) => (values as Record<string, string | undefined>)[name] ?? `<${name}>`);
}
