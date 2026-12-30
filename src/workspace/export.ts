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


import { appendFileSync, existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { basename, dirname, join, relative, sep } from "node:path";
import { runCommand } from "../platform/index.js";
import { git } from "./git.js";

/**
 * Copy HEAD's files, or those of `revision`, or with `uncommitted` the worktree's files as they are, into a folder of their own and make it a repository of its own, so the privilege checks that
 * need git work there. It has no link to the run's repository: `git worktree list` in the run does not show it and
 * no object or ref is shared. Untracked dependency folders cannot be exported, so `node_modules` is linked in; the
 * link is kept out of the new repository.
 */
export async function exportTree(source: string, dest: string, { revision = "HEAD", uncommitted = false } = {}): Promise<string> {
  mkdirSync(dest, { recursive: true, mode: 0o700 });
  // The commit's files, written with a throwaway index so whatever the run has staged is not exported.
  const index = join(dirname(dest), `${dest.split("/").pop()}.index`);
  const env = { ...process.env, GIT_INDEX_FILE: index };
  try {
    for (const args of [["read-tree", revision], ...(uncommitted ? [["add", "-A"]] : []), ["checkout-index", "-a", "-f", `--prefix=${dest}/`]]) {
      const r = await runCommand("git", args, { cwd: source, env });
      if (r.code !== 0) throw new Error(`could not export ${source}: ${r.stderr.trim()}`);
    }
  } finally {
    rmSync(index, { force: true });
  }
  await git(dest, ["init", "-q"]);
  const linked = existsSync(join(source, "node_modules")) && !existsSync(join(dest, "node_modules"));
  if (linked) {
    linkDependencies(source, dest);
    appendFileSync(join(dest, ".git", "info", "exclude"), "node_modules\n");
  }
  await git(dest, ["add", "-A"]);
  await git(dest, ["-c", "user.name=software-factory", "-c", "user.email=factory@localhost", "commit", "-q", "--allow-empty", "-m", "task start"]);
  return git(dest, ["rev-parse", "HEAD"]);
}

/**
 * Give the copy the source's dependencies. A workspace package is installed as a link back into the source, which
 * would run the source's code from the copy, so such links are pointed at the copy instead.
 */
function linkDependencies(source: string, dest: string): void {
  const modules = join(source, "node_modules");
  const root = realpathSync(source);
  const installed = realpathSync(modules);
  const entries = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir).map((name) => join(dir, name)) : []);
  // Where a link leads inside the source but outside its installed packages, as a path relative to the source.
  const inSource = (path: string): string | undefined => {
    if (!lstatSync(path).isSymbolicLink() || !existsSync(path)) return undefined;
    const to = realpathSync(path);
    const within = (folder: string) => to === folder || to.startsWith(folder + sep);
    return within(root) && !within(installed) ? relative(root, to) : undefined;
  };
  const nested = entries(modules).filter((path) => /^(@|\.bin$)/.test(basename(path)) && !lstatSync(path).isSymbolicLink());
  if (![...entries(modules), ...nested.flatMap(entries)].some((path) => inSource(path) !== undefined)) {
    symlinkSync(modules, join(dest, "node_modules"));
    return;
  }
  const mirror = (from: string, to: string) => {
    mkdirSync(to, { recursive: true });
    for (const path of entries(from)) {
      const target = join(to, basename(path));
      const own = inSource(path);
      if (own !== undefined) {
        symlinkSync(join(dest, own), target);
        // A package's own dependencies, installed under it where versions conflict, are not in the commit.
        const nestedModules = join(root, own, "node_modules");
        const copied = join(dest, own, "node_modules");
        if (existsSync(nestedModules) && existsSync(join(dest, own)) && !existsSync(copied)) symlinkSync(nestedModules, copied);
      }
      else if (nested.includes(path)) mirror(path, target);
      else symlinkSync(path, target);
    }
  };
  mirror(modules, join(dest, "node_modules"));
}

export function removeTree(dest: string): void {
  rmSync(dest, { recursive: true, force: true });
}
