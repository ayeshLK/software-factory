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

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { factoryHome } from "../config/load.js";
import { join } from "node:path";
import { listAssets, readAsset } from "../platform/assets.js";
import { HARNESS_VARIANTS, isPromptKey, PROMPT_KEYS, type PromptKey } from "./core.js";
import { missingVariables, REQUIRED_WHEN_REPLACED, unknownVariables } from "./variables.js";

export type Origin = "built-in" | "user" | "project";
export type Harness = (typeof HARNESS_VARIANTS)[number];

export interface PromptFile {
  origin: Origin;
  /** Path shown in messages. */
  file: string;
  key: PromptKey;
  /** Set for a per-harness variant such as coder.codex.md. */
  harness?: Harness;
  mode: "append" | "replace";
  text: string;
}

export class PromptError extends Error {
  constructor(readonly problems: string[]) {
    super(`invalid prompt files:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
  }
}

/** The license header on a built-in prompt file is for the repository, not for agents. */
export function stripLicenseHeader(text: string): string {
  const m = /^<!--[\s\S]*?-->\s*\n/.exec(text);
  return m && /Licensed under the Apache License/.test(m[0]) ? text.slice(m[0].length).replace(/^\s*\n/, "") : text;
}

interface Parsed {
  mode: "append" | "replace";
  body: string;
}

/** Optional front matter. Only `mode` is allowed: it is the one thing a prompt file may say about itself. */
function parseFile(raw: string, label: string, problems: string[]): Parsed {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(raw);
  if (!m) return { mode: "append", body: raw.trim() };
  let mode: "append" | "replace" = "append";
  for (const line of m[1]!.split(/\r?\n/).filter((l) => l.trim())) {
    const kv = /^([A-Za-z_-]+)\s*:\s*(.*)$/.exec(line);
    if (!kv) problems.push(`${label}: cannot read front matter line "${line.trim()}"`);
    else if (kv[1] !== "mode") problems.push(`${label}: front matter key "${kv[1]}" is not allowed; only "mode" is. Prompt files cannot set tools, commands, budgets or policy`);
    else if (kv[2]!.trim() === "append" || kv[2]!.trim() === "replace") mode = kv[2]!.trim() as "append" | "replace";
    else problems.push(`${label}: mode must be "append" or "replace", not "${kv[2]!.trim()}"`);
  }
  return { mode, body: raw.slice(m[0].length).trim() };
}

/** Split `coder.codex.md` into key and harness. Returns undefined when the name is not a prompt file. */
function classify(name: string): { stem: string; harness?: Harness } | undefined {
  if (!name.endsWith(".md")) return undefined;
  const stem = name.slice(0, -3);
  for (const h of HARNESS_VARIANTS) if (stem.endsWith(`.${h}`)) return { stem: stem.slice(0, -h.length - 1), harness: h };
  return { stem };
}

/** The prompt the tester used before it was a role of its own. A project's file under this name still applies. */
const OLD_TESTER_STEM = "reviewer.verify";

function loadDir(dir: string, origin: Origin, allowReplace: boolean, problems: string[]): PromptFile[] {
  if (!existsSync(dir)) return [];
  const files: PromptFile[] = [];
  const names = readdirSync(dir).sort();
  for (const name of names) {
    let c = classify(name);
    if (!c) continue;
    // An old name is used only when the directory has no file under the new name for the same harness, so the new name wins.
    if (c.stem === OLD_TESTER_STEM) {
      const superseded = names.some((other) => {
        const o = classify(other);
        return o?.stem === "tester.verify" && o.harness === c!.harness;
      });
      if (superseded) continue;
      c = { ...c, stem: "tester.verify" };
    }
    const label = join(dir, name);
    if (c.stem === "core" || c.stem.startsWith("core.") || c.stem === "factory") {
      problems.push(`${label}: the factory core layer cannot be replaced, removed or reordered by a prompt file`);
      continue;
    }
    if (!isPromptKey(c.stem)) {
      problems.push(`${label}: not a known prompt. Known prompts: ${PROMPT_KEYS.join(", ")} (optionally with .claude or .codex before .md)`);
      continue;
    }
    const parsed = parseFile(readFileSync(label, "utf8"), label, problems);
    if (parsed.mode === "replace" && !allowReplace) {
      problems.push(`${label}: replaces the ${c.stem} role prompt, but replacement is not enabled (set prompts.allowReplace in the configuration)`);
      continue;
    }
    files.push({ origin, file: label, key: c.stem, harness: c.harness, mode: parsed.mode, text: parsed.body });
  }
  return files;
}

function loadBuiltIn(): PromptFile[] {
  return listAssets("prompts").flatMap((name): PromptFile[] => {
    const c = classify(name);
    if (!c || !isPromptKey(c.stem)) return [];
    return [{ origin: "built-in", file: `assets/prompts/${name}`, key: c.stem, harness: c.harness, mode: "replace", text: stripLicenseHeader(readAsset(`prompts/${name}`)).trim() }];
  });
}

/** Only the built-in prompts: no user or project files are read. */
export function builtInPromptSet(): PromptSet {
  return new PromptSet(loadBuiltIn());
}

export function defaultUserPromptDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(factoryHome(env), "prompts");
}

export interface LoadOptions {
  /** The user's prompt directory. Defaults to the per-user configuration directory. */
  userDir?: string;
  /** The project's prompt directory, `.software-factory/prompts` unless configured. */
  projectDir?: string;
  allowReplace?: boolean;
}

export interface Resolved {
  /** The role layer: the built-in text, or the last replacing file. */
  role: PromptFile;
  /** Additions in the order they are applied: user first, then project, so the project has the last word. */
  additions: PromptFile[];
}

export class PromptSet {
  constructor(private readonly files: PromptFile[]) {}

  /** For each location, the variant for this harness when there is one, else the role default. */
  private pick(origin: Origin, key: PromptKey, harness: Harness | undefined): PromptFile[] {
    const at = this.files.filter((f) => f.origin === origin && f.key === key);
    const variants = at.filter((f) => f.harness !== undefined && f.harness === harness);
    return variants.length > 0 ? variants : at.filter((f) => f.harness === undefined);
  }

  resolve(key: PromptKey, harness?: Harness): Resolved {
    const builtIn = this.pick("built-in", key, harness)[0];
    if (!builtIn) throw new Error(`no built-in prompt for ${key}`);
    let role = builtIn;
    const additions: PromptFile[] = [];
    for (const origin of ["user", "project"] as const) {
      for (const f of this.pick(origin, key, harness)) {
        if (f.mode === "replace") role = f;
        else additions.push(f);
      }
    }
    return { role, additions };
  }

  /** Files that change what agents are told, for the plan gate and the trace. */
  customizations(key: PromptKey, harness?: Harness): string[] {
    const { role, additions } = this.resolve(key, harness);
    return [
      ...(role.origin !== "built-in" ? [`${key}: the role prompt is REPLACED by ${role.file}`] : []),
      ...additions.map((a) => `${key}: ${a.origin} guidance added from ${a.file}`),
    ];
  }

  /** Every file that changes what agents are told, for the plan gate and the trace. */
  describeCustomizations(): string[] {
    return this.files
      .filter((f) => f.origin !== "built-in")
      .map((f) => `${f.key}${f.harness ? ` (${f.harness})` : ""}: ${f.mode === "replace" ? "role prompt REPLACED by" : `${f.origin} guidance added from`} ${f.file}`);
  }

  get allFiles(): readonly PromptFile[] {
    return this.files;
  }
}

/**
 * Load the built-in prompts and any user and project files, and validate all of them before a run starts.
 * Reports every problem with the file it came from.
 */
export function loadPromptSet(options: LoadOptions = {}): PromptSet {
  const problems: string[] = [];
  const allowReplace = options.allowReplace ?? false;
  const files = [
    ...loadBuiltIn(),
    ...loadDir(options.userDir ?? defaultUserPromptDir(), "user", allowReplace, problems),
    ...(options.projectDir ? loadDir(options.projectDir, "project", allowReplace, problems) : []),
  ];
  for (const f of files) {
    for (const v of unknownVariables(f.text)) problems.push(`${f.file}: unknown variable {{${v}}}`);
    const required = f.origin !== "built-in" && f.mode === "replace" ? (REQUIRED_WHEN_REPLACED[f.key] ?? []) : [];
    for (const v of missingVariables(f.text, required)) problems.push(`${f.file}: the replacement ${f.key} prompt must use {{${v}}}`);
  }
  for (const key of PROMPT_KEYS) {
    if (!files.some((f) => f.origin === "built-in" && f.key === key && f.harness === undefined)) problems.push(`built-in prompt for ${key} is missing`);
  }
  if (problems.length > 0) throw new PromptError(problems);
  return new PromptSet(files);
}
