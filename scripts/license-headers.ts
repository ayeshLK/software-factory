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

import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, join, relative } from "node:path";
import { pathToFileURL } from "node:url";

export const HOLDER = "Ayesh Almeida";

const BOILERPLATE = [
  "Licensed under the Apache License, Version 2.0 (the \"License\");",
  "you may not use this file except in compliance with the License.",
  "You may obtain a copy of the License at",
  "",
  "    http://www.apache.org/licenses/LICENSE-2.0",
  "",
  "Unless required by applicable law or agreed to in writing, software",
  "distributed under the License is distributed on an \"AS IS\" BASIS,",
  "WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.",
  "See the License for the specific language governing permissions and",
  "limitations under the License.",
];

const SLASH = new Set([".ts", ".js", ".mjs", ".cjs"]);
const HASH = new Set([".yml", ".yaml", ".sh"]);
export const EXCLUDED_DIRS = new Set(["node_modules", "dist", "coverage", ".git", "openspec"]);

/** Comment prefix for a file extension, or null when the file type is exempt. */
export function commentPrefix(file: string): string | null {
  const ext = extname(file);
  return SLASH.has(ext) ? "//" : HASH.has(ext) ? "#" : null;
}

/** Built-in prompt files are markdown under assets/: their header is an HTML comment, which the prompt loader strips. */
export function isAssetMarkdown(file: string, root = process.cwd()): boolean {
  const rel = relative(root, file).split("\\").join("/");
  return extname(file) === ".md" && rel.startsWith("assets/");
}

export function buildHtmlHeader(year: number): string {
  return `<!--\n${[`Copyright ${year} ${HOLDER}`, "", ...BOILERPLATE].join("\n")}\n-->\n`;
}

export function hasHtmlHeader(content: string): boolean {
  const m = /^<!--\nCopyright (\d{4}) /.exec(content);
  return !!m && content.startsWith(buildHtmlHeader(Number(m[1])));
}

export function buildHeader(prefix: string, year: number): string {
  const lines = [`Copyright ${year} ${HOLDER}`, "", ...BOILERPLATE];
  return lines.map((l) => (l === "" ? prefix : `${prefix} ${l}`)).join("\n") + "\n";
}

function splitShebang(content: string): [string, string] {
  if (!content.startsWith("#!")) return ["", content];
  const i = content.indexOf("\n");
  return i === -1 ? [content + "\n", ""] : [content.slice(0, i + 1), content.slice(i + 1)];
}

export function hasHeader(content: string, prefix: string): boolean {
  const [, body] = splitShebang(content);
  const m = /^(\d{4})/.exec(body.split("\n")[0]?.slice(prefix.length + 1).replace("Copyright ", "") ?? "");
  if (!m || !body.startsWith(`${prefix} Copyright ${m[1]} ${HOLDER}\n`)) return false;
  return body.startsWith(buildHeader(prefix, Number(m[1])));
}

export function addHeader(content: string, prefix: string, year: number): string {
  const [shebang, body] = splitShebang(content);
  return `${shebang}${buildHeader(prefix, year)}${body.length > 0 ? "\n" : ""}${body}`;
}

export function listFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (EXCLUDED_DIRS.has(name)) continue;
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (commentPrefix(p) || isAssetMarkdown(p, root)) out.push(p);
    }
  };
  walk(root);
  return out.sort();
}

export function missingHeaders(root: string): string[] {
  return listFiles(root).filter((f) => {
    const text = readFileSync(f, "utf8");
    return commentPrefix(f) ? !hasHeader(text, commentPrefix(f)!) : !hasHtmlHeader(text);
  });
}

export function fixHeaders(root: string, year = new Date().getFullYear()): string[] {
  const fixed = missingHeaders(root);
  for (const f of fixed) {
    const text = readFileSync(f, "utf8");
    writeFileSync(f, commentPrefix(f) ? addHeader(text, commentPrefix(f)!, year) : `${buildHtmlHeader(year)}\n${text}`);
  }
  return fixed;
}

function main(argv: string[]): number {
  const root = process.cwd();
  if (argv.includes("--fix")) {
    const fixed = fixHeaders(root);
    for (const f of fixed) console.log(`added header: ${relative(root, f)}`);
    return 0;
  }
  const missing = missingHeaders(root);
  for (const f of missing) console.error(`missing license header: ${relative(root, f)}`);
  if (missing.length > 0) console.error("Run `npm run license:fix` to add them.");
  return missing.length > 0 ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
