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

import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { ConfigSchema, type Config } from "../schemas/config.js";
import { findLoosenings } from "./loosening.js";

export class ConfigError extends Error {
  constructor(readonly problems: string[]) {
    super(`invalid configuration:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
  }
}

/** Parse a config object. Throws ConfigError naming each offending setting, before any run starts. */
export function parseConfig(input: unknown): Config {
  const r = ConfigSchema.safeParse(input);
  if (r.success) return r.data;
  throw new ConfigError(r.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`));
}

/** The user's factory directory: `SOFTWARE_FACTORY_HOME` when set, otherwise `~/.software-factory`. */
export function factoryHome(env: NodeJS.ProcessEnv = process.env): string {
  const set = env.SOFTWARE_FACTORY_HOME;
  if (set) return resolve(set);
  return join(env.HOME || homedir(), ".software-factory");
}

export const PROJECT_DIR = ".software-factory";
export const LEGACY_PROJECT_DIR = ".factory";

type Json = Record<string, unknown>;

export interface ConfigLayer {
  kind: "user" | "project";
  file: string;
  /** The file's parsed content, before merging. */
  raw: Json;
}

export interface ResolvedConfig {
  config: Config;
  /** The layers that were read, lowest first. A file that both levels point at appears once, as the user layer. */
  layers: ConfigLayer[];
  /** Settings the project file sets less strictly than the user file, for the plan gate and the trace. */
  loosened: string[];
}

export interface ResolveOptions {
  /** The repository root. */
  repo: string;
  /** `--config`: read in place of the repository's own project file. Must exist. */
  configFile?: string;
  env?: NodeJS.ProcessEnv;
}

const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/** Objects merge key by key; arrays and scalars from the later layer replace the earlier value. */
export function mergeLayers(base: Json, over: Json): Json {
  const out: Json = {};
  for (const k of Object.keys(base)) if (!UNSAFE_KEYS.has(k)) out[k] = base[k];
  for (const k of Object.keys(over)) {
    if (UNSAFE_KEYS.has(k)) continue;
    const a = out[k];
    const b = over[k];
    out[k] = isObject(a) && isObject(b) ? mergeLayers(a, b) : b;
  }
  return out;
}

function readLayer(kind: ConfigLayer["kind"], file: string): ConfigLayer {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    throw new ConfigError([`${file}: ${(e as Error).message}`]);
  }
  if (!isObject(raw)) throw new ConfigError([`${file}: the file must contain a JSON object`]);
  if (Object.hasOwn(raw, "policy")) {
    throw new ConfigError([`${file}: the "policy" setting was removed. Delete it from this file.`]);
  }
  return { kind, file, raw };
}

/** The user file alone, or undefined when there is none. Used where there is no repository to read a project file from. */
export function readUserLayer(env: NodeJS.ProcessEnv = process.env): ConfigLayer | undefined {
  const file = join(factoryHome(env), "config.json");
  return existsSync(file) ? readLayer("user", file) : undefined;
}

const realOrSelf = (f: string): string => {
  try {
    return realpathSync(f);
  } catch {
    return f;
  }
};

/** Read the user and project files that exist, lowest layer first. An explicit file must exist. */
export function readConfigLayers(opts: ResolveOptions): ConfigLayer[] {
  const env = opts.env ?? process.env;
  const userFile = join(factoryHome(env), "config.json");
  const projectFile = opts.configFile ?? join(opts.repo, PROJECT_DIR, "config.json");
  if (opts.configFile && !existsSync(opts.configFile)) throw new ConfigError([`${opts.configFile}: no such file`]);
  const layers: ConfigLayer[] = [];
  if (existsSync(userFile)) layers.push(readLayer("user", userFile));
  // The home directory can itself be a repository: both levels then name one file, which is read once.
  if (existsSync(projectFile) && !(layers.length > 0 && realOrSelf(projectFile) === realOrSelf(userFile))) {
    layers.push(readLayer("project", projectFile));
  }
  return layers;
}

const has = (o: Json, path: readonly PropertyKey[]): boolean => {
  let cur: unknown = o;
  for (const k of path) {
    if (!isObject(cur) || !(String(k) in cur)) return false;
    cur = cur[String(k)];
  }
  return true;
};

/** Which file a problem at this path comes from: the last layer that sets it, else the layer that set its section. */
function source(layers: ConfigLayer[], path: readonly PropertyKey[]): string | undefined {
  for (const l of [...layers].reverse()) if (has(l.raw, path)) return l.file;
  if (path.length > 1) for (const l of [...layers].reverse()) if (has(l.raw, path.slice(0, -1))) return `${l.file}; the rest of the section is not set`;
  return undefined;
}

/**
 * Merge the user and project configuration, validate the result once, and say where each problem comes from.
 * Returns undefined when no configuration file exists and `optional` is set.
 */
export function resolveConfig(opts: ResolveOptions, optional: true): ResolvedConfig | undefined;
export function resolveConfig(opts: ResolveOptions, optional?: false): ResolvedConfig;
export function resolveConfig(opts: ResolveOptions, optional = false): ResolvedConfig | undefined {
  const env = opts.env ?? process.env;
  const layers = readConfigLayers(opts);
  const where = `${join(opts.repo, PROJECT_DIR, "config.json")} or ${join(factoryHome(env), "config.json")}`;
  if (layers.length === 0) {
    if (optional) return undefined;
    const legacy = join(opts.repo, LEGACY_PROJECT_DIR, "config.json");
    const hint = existsSync(legacy) ? ` Found ${legacy}: the project folder is now ${PROJECT_DIR}, so move the file there.` : "";
    throw new ConfigError([`no configuration found. Put it in ${where}; \`software-factory init\` writes a starter.${hint}`]);
  }
  const merged = layers.reduce<Json>((acc, l) => mergeLayers(acc, l.raw), {});
  const r = ConfigSchema.safeParse(merged);
  if (r.success) return { config: r.data, layers, loosened: findLoosenings(layers) };
  const problems = r.error.issues.map((i) => {
    const from = source(layers, i.path);
    const missing = !has(merged, i.path);
    return `${i.path.join(".") || "(root)"}: ${missing ? "required, but no configuration file sets it" : i.message}${from ? ` (${from})` : ""}`;
  });
  if (r.error.issues.some((i) => !source(layers, i.path))) problems.push(`settings no file sets can go in ${where}; \`software-factory init\` writes a starter`);
  throw new ConfigError(problems);
}
