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
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/** SPDX identifiers considered compatible with distributing under Apache-2.0. */
export const ALLOWED = new Set([
  "Apache-2.0", "MIT", "ISC", "BSD-2-Clause", "BSD-3-Clause", "0BSD", "BlueOak-1.0.0",
  "CC0-1.0", "Unlicense", "Python-2.0", "CC-BY-4.0", "MIT-0", "Zlib",
]);

/** Weak-copyleft licenses acceptable for dev tooling that is never redistributed with the product. */
export const DEV_ONLY_ALLOWED = new Set(["MPL-2.0"]);

function declared(pkg: Record<string, unknown>): string {
  const l = pkg.license ?? pkg.licenses;
  if (typeof l === "string") return l;
  if (l && typeof l === "object" && !Array.isArray(l)) return String((l as { type?: string }).type ?? "");
  if (Array.isArray(l)) return l.map((x) => (typeof x === "string" ? x : String(x?.type ?? ""))).join(" OR ");
  return "";
}

/** Evaluate a simple SPDX expression: OR needs one allowed alternative, AND needs all. */
export function isAllowed(expression: string, allowDevOnly = false): boolean {
  const expr = expression.replace(/[()]/g, " ").trim();
  if (!expr) return false;
  const ok = (id: string) => ALLOWED.has(id) || (allowDevOnly && DEV_ONLY_ALLOWED.has(id));
  return expr.split(/\s+OR\s+/i).some((alt) => alt.split(/\s+AND\s+/i).every((id) => ok(id.trim())));
}

/** Names of packages reachable from the root's runtime `dependencies`. */
export function runtimePackages(root: string): Set<string> {
  const seen = new Set<string>();
  const visit = (name: string) => {
    if (seen.has(name)) return;
    const file = join(root, "node_modules", name, "package.json");
    if (!existsSync(file)) return;
    seen.add(name);
    const pkg = JSON.parse(readFileSync(file, "utf8")) as { dependencies?: Record<string, string> };
    for (const dep of Object.keys(pkg.dependencies ?? {})) visit(dep);
  };
  const rootPkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { dependencies?: Record<string, string> };
  for (const dep of Object.keys(rootPkg.dependencies ?? {})) visit(dep);
  return seen;
}

function packageDirs(nodeModules: string): string[] {
  if (!existsSync(nodeModules)) return [];
  return readdirSync(nodeModules).flatMap((name) => {
    if (name.startsWith(".")) return [];
    const p = join(nodeModules, name);
    return name.startsWith("@") ? readdirSync(p).map((n) => join(p, n)) : [p];
  });
}

export interface Violation { name: string; license: string }

export function checkLicenses(nodeModules: string, runtime?: Set<string>): Violation[] {
  const out: Violation[] = [];
  for (const dir of packageDirs(nodeModules)) {
    const file = join(dir, "package.json");
    if (!existsSync(file)) continue;
    const pkg = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    const license = declared(pkg);
    const name = String(pkg.name ?? dir);
    // With no runtime set given, every package is held to the strict list.
    const devOnly = runtime !== undefined && !runtime.has(name);
    if (!isAllowed(license, devOnly)) out.push({ name, license: license || "(none declared)" });
  }
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const bad = checkLicenses(join(process.cwd(), "node_modules"), runtimePackages(process.cwd()));
  for (const v of bad) console.error(`incompatible license: ${v.name} (${v.license})`);
  process.exitCode = bad.length > 0 ? 1 : 0;
}
