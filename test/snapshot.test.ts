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

import { chmodSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { runCommand } from "../src/platform/index.js";
import type { Workspace } from "../src/schemas/run.js";
import { createWorkspace } from "../src/workspace/git.js";
import { saveSnapshot, snapshotRoot } from "../src/workspace/snapshot.js";
import { initRepo, put, sh } from "./support/git.js";

/** A run worktree whose last commit, one past the base, holds `files`. */
async function worktree(files: Record<string, string | Buffer> = {}): Promise<Workspace> {
  const ws = await createWorkspace(await initRepo(), "run1");
  for (const [path, content] of Object.entries(files)) {
    put(ws.path, path, "");
    writeFileSync(join(ws.path, path), content);
  }
  await sh(ws.path, ["add", "-A"]);
  await sh(ws.path, ["commit", "--allow-empty", "-qm", "starting point"]);
  return ws;
}

/** Every file under `dir` (without git's own), with its bytes and whether it is executable. */
function tree(dir: string): Record<string, { bytes: string; executable: boolean }> {
  const found: Record<string, { bytes: string; executable: boolean }> = {};
  const walk = (at: string): void => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      if (entry.name === ".git") continue;
      const path = join(at, entry.name);
      if (entry.isDirectory()) walk(path);
      else found[relative(dir, path)] = { bytes: readFileSync(path).toString("hex"), executable: (lstatSync(path).mode & 0o111) !== 0 };
    }
  };
  walk(dir);
  return found;
}

/** Replaces `path` in the worktree with the bytes git writes on checkout. */
async function checkOutAgain(ws: Workspace, path: string): Promise<void> {
  rmSync(join(ws.path, path));
  await sh(ws.path, ["checkout", "-q", "--", path]);
}

/** A clean checkout of `commit`, with the patch applied to it. */
async function applied(ws: Workspace, commit: string, patch: string): Promise<string> {
  const dir = join(mkdtempSync(join(tmpdir(), "checkout-")), "repo");
  await sh(ws.repo, ["clone", "-q", "--no-checkout", ws.repo, dir]);
  await sh(dir, ["checkout", "-q", "--detach", commit]);
  await sh(dir, ["apply", "--whitespace=nowarn", patch]);
  return dir;
}

/** Every file below the snapshots folder; none when the folder does not exist. */
async function savedFiles(ws: Workspace): Promise<string[]> {
  const root = await snapshotRoot(ws.repo);
  return existsSync(root) ? Object.keys(tree(root)).sort() : [];
}

/** The save fails, publishing nothing and leaving the worktree as it is. */
async function expectRefused(ws: Workspace, accepted?: Parameters<typeof saveSnapshot>[3]): Promise<void> {
  const state = async () => ({ status: await sh(ws.path, ["status", "--porcelain", "--untracked-files=all"]), files: tree(ws.path) });
  const before = await state();
  await expect(saveSnapshot(ws, "run1", "1.1", accepted)).rejects.toThrow();
  expect((await savedFiles(ws)).filter((f) => /-\d+\.patch$/.test(f))).toEqual([]);
  expect(await state()).toEqual(before);
}

describe("a snapshot holds a task's uncommitted work", () => {
  // scenario: a-snapshot-holds-a-task-s-uncommitted-work/every-kind-of-change
  it("gives back a changed file whose name begins with a space", async () => {
    const ws = await worktree({ " a.txt": "one\n" });
    put(ws.path, " a.txt", "two\n");

    const saved = await saveSnapshot(ws, "run1", "1.1");

    expect(tree(await applied(ws, saved!.commit, saved!.file))).toEqual(tree(ws.path));
  });

  // scenario: a-snapshot-holds-a-task-s-uncommitted-work/every-kind-of-change
  it("gives back changed, new, deleted, binary and executable files exactly", async () => {
    const ws = await worktree({
      "changed.txt": "one\ntwo\n",
      "gone.txt": "delete me\n",
      "tool.sh": "#!/bin/sh\necho hi\n",
      "old-name.txt": "a file that moves\nwith the same content\n",
      "data.bin": Buffer.from([0, 1, 2, 3]),
    });
    // A person's own git settings must not change what the patch holds.
    await sh(ws.repo, ["config", "diff.noprefix", "true"]);
    await sh(ws.repo, ["config", "color.ui", "always"]);
    await sh(ws.repo, ["config", "diff.external", "false"]);
    put(ws.path, "changed.txt", "one\nTWO  \nthree");
    put(ws.path, "src/deep/new file.ts", "export const x = 1;\n");
    rmSync(join(ws.path, "gone.txt"));
    rmSync(join(ws.path, "old-name.txt"));
    put(ws.path, "new-name.txt", "a file that moves\nwith the same content\n");
    writeFileSync(join(ws.path, "data.bin"), Buffer.from([0, 255, 254, 0, 9]));
    writeFileSync(join(ws.path, "image.bin"), Buffer.from(Array.from({ length: 512 }, (_, i) => i % 256)));
    chmodSync(join(ws.path, "tool.sh"), 0o755);
    const head = await sh(ws.path, ["rev-parse", "HEAD"]);

    const saved = await saveSnapshot(ws, "run1", "1.1");

    expect(saved).toBeDefined();
    expect(saved!.commit).toBe(head);
    expect(saved!.file).toBe(join(ws.repo, ".git", "factory", "snapshots", "run1", "1.1-1.patch"));
    expect(saved!.files).toBe(8);
    const checkout = await applied(ws, saved!.commit, saved!.file);
    expect(tree(checkout)).toEqual(tree(ws.path));
    expect(tree(checkout)["tool.sh"]!.executable).toBe(true);
    expect(existsSync(join(checkout, "gone.txt"))).toBe(false);
  });

  // scenario: a-snapshot-holds-a-task-s-uncommitted-work/every-kind-of-change
  it("keeps the uncommitted CRLF line endings of files that .gitattributes marks as eol=lf", async () => {
    const ws = await worktree({
      ".gitattributes": "*.txt text eol=lf\n",
      "endings.txt": "one\ntwo\n",
      "edited.txt": "one\ntwo\n",
    });
    // Only the line endings differ in this one: the bytes are the work, whatever git would commit.
    const endings = Buffer.from("one\r\ntwo\r\n");
    const edited = Buffer.from("one\r\nTWO\r\nthree\r\n");
    const added = Buffer.from("new\r\nfile\r\n");
    writeFileSync(join(ws.path, "endings.txt"), endings);
    writeFileSync(join(ws.path, "edited.txt"), edited);
    writeFileSync(join(ws.path, "added.txt"), added);

    const saved = await saveSnapshot(ws, "run1", "1.1");

    expect(saved).toBeDefined();
    expect(saved!.files).toBe(3);
    const checkout = await applied(ws, saved!.commit, saved!.file);
    expect(readFileSync(join(checkout, "endings.txt")).equals(endings)).toBe(true);
    expect(readFileSync(join(checkout, "edited.txt")).equals(edited)).toBe(true);
    expect(readFileSync(join(checkout, "added.txt")).equals(added)).toBe(true);
    expect(tree(checkout)).toEqual(tree(ws.path));
  });

  for (const alongside of [false, true]) {
    // scenario: a-snapshot-holds-a-task-s-uncommitted-work/every-kind-of-change
    it(`restores or refuses LF endings in an eol=crlf file that equals its committed blob, ${alongside ? "beside another change" : "as the only change"}`, async () => {
      const ws = await worktree({ ".gitattributes": "*.txt text eol=crlf\n", "endings.txt": "one\ntwo\n", "other.md": "other\n" });
      await checkOutAgain(ws, "endings.txt");
      expect(readFileSync(join(ws.path, "endings.txt"), "utf8")).toBe("one\r\ntwo\r\n");
      // Back to the committed bytes, which a clean checkout would not write.
      const endings = Buffer.from("one\ntwo\n");
      writeFileSync(join(ws.path, "endings.txt"), endings);
      if (alongside) put(ws.path, "other.md", "changed\n");
      const before = tree(ws.path);

      let saved: Awaited<ReturnType<typeof saveSnapshot>>;
      try {
        saved = await saveSnapshot(ws, "run1", "1.1");
      } catch {
        // The patch cannot give the difference back: the save fails and publishes nothing.
        expect((await savedFiles(ws)).filter((f) => /-\d+\.patch$/.test(f))).toEqual([]);
        expect(tree(ws.path)).toEqual(before);
        return;
      }

      expect(saved).toBeDefined();
      const checkout = await applied(ws, saved!.commit, saved!.file);
      expect(readFileSync(join(checkout, "endings.txt")).equals(endings)).toBe(true);
      expect(tree(checkout)).toEqual(before);
    });
  }

  // scenario: a-snapshot-holds-a-task-s-uncommitted-work/every-kind-of-change
  it("saves the other work beside an eol=crlf file that is as a checkout writes it", async () => {
    const ws = await worktree({ ".gitattributes": "*.txt text eol=crlf\n", "endings.txt": "one\ntwo\n", "other.md": "other\n" });
    await checkOutAgain(ws, "endings.txt");
    put(ws.path, "other.md", "changed\n");

    const saved = await saveSnapshot(ws, "run1", "1.1");

    expect(saved).toBeDefined();
    expect(saved!.files).toBe(1);
    expect(tree(await applied(ws, saved!.commit, saved!.file))).toEqual(tree(ws.path));
  });

  // scenario: a-snapshot-holds-a-task-s-uncommitted-work/every-kind-of-change
  it("lays the accepted tests over the worktree's files, the accepted bytes winning, without changing the worktree", async () => {
    const ws = await worktree({ "test/old.test.js": "old test\n", "test/kept.test.js": "committed\n" });
    put(ws.path, "lib.js", "exports.a = 1;\n");
    put(ws.path, "test/both.test.js", "the coder's version\n");
    const before = tree(ws.path);

    const saved = await saveSnapshot(ws, "run1", "1.1", new Map([
      ["test/both.test.js", { bytes: Buffer.from("the tester's version\n"), mode: 0o644 }],
      ["test/unmerged/run.sh", { bytes: Buffer.from("#!/bin/sh\nexit 0\n"), mode: 0o755 }],
      ["test/old.test.js", null],
    ]));

    expect(saved).toBeDefined();
    expect(saved!.files).toBe(4);
    const checkout = tree(await applied(ws, saved!.commit, saved!.file));
    const text = (path: string) => Buffer.from(checkout[path]!.bytes, "hex").toString("utf8");
    expect(Object.keys(checkout).sort()).toEqual(["README.md", "lib.js", "test/both.test.js", "test/kept.test.js", "test/unmerged/run.sh"]);
    expect(text("lib.js")).toBe("exports.a = 1;\n");
    expect(text("test/both.test.js")).toBe("the tester's version\n");
    expect(checkout["test/unmerged/run.sh"]!.executable).toBe(true);
    expect(tree(ws.path)).toEqual(before);
  });

  // scenario: a-snapshot-holds-a-task-s-uncommitted-work/text-that-is-not-utf-8
  it("keeps the bytes of text that is not valid UTF-8", async () => {
    const ws = await worktree({ "latin1.txt": Buffer.from("caf\xe9\nna\xefve\n", "latin1") });
    const changed = Buffer.from("caf\xe9 cr\xe8me\nna\xefve\n\xff\xfe\x80\n", "latin1");
    writeFileSync(join(ws.path, "latin1.txt"), changed);
    writeFileSync(join(ws.path, "new-latin1.txt"), Buffer.from("\xc0\xc1 \xf5\n", "latin1"));

    const saved = await saveSnapshot(ws, "run1", "1.1");

    const checkout = await applied(ws, saved!.commit, saved!.file);
    expect(readFileSync(join(checkout, "latin1.txt")).equals(changed)).toBe(true);
    expect(readFileSync(join(checkout, "new-latin1.txt")).equals(Buffer.from("\xc0\xc1 \xf5\n", "latin1"))).toBe(true);
  });

  // scenario: a-snapshot-holds-a-task-s-uncommitted-work/ignored-files
  it("leaves out files that git ignores", async () => {
    const ws = await worktree({ ".gitignore": "secret.env\nbuild/\n" });
    put(ws.path, "secret.env", "TOKEN=do-not-save\n");
    put(ws.path, "build/out.js", "generated-output\n");
    put(ws.path, "src/a.ts", "a\n");

    const saved = await saveSnapshot(ws, "run1", "1.1");

    const patch = readFileSync(saved!.file, "utf8");
    expect(patch).toContain("src/a.ts");
    for (const hidden of ["secret.env", "do-not-save", "build/out.js", "generated-output"]) expect(patch).not.toContain(hidden);
    expect(saved!.files).toBe(1);
  });

  // scenario: a-snapshot-holds-a-task-s-uncommitted-work/worktree-left-alone
  it("changes neither the worktree nor its index, and makes no ref or stash", async () => {
    const ws = await worktree({ "a.txt": "a\n", "b.txt": "b\n", "c.txt": "c\n" });
    put(ws.path, "a.txt", "staged\n");
    await sh(ws.path, ["add", "a.txt"]);
    put(ws.path, "a.txt", "staged, then edited\n");
    put(ws.path, "b.txt", "unstaged\n");
    rmSync(join(ws.path, "c.txt"));
    put(ws.path, "staged-new.txt", "new\n");
    await sh(ws.path, ["add", "staged-new.txt"]);
    put(ws.path, "untracked.txt", "untracked\n");
    const state = async () => ({
      status: await sh(ws.path, ["status", "--porcelain"]),
      index: await sh(ws.path, ["ls-files", "--stage"]),
      stash: await sh(ws.path, ["stash", "list"]),
      refs: await sh(ws.repo, ["for-each-ref"]),
      head: await sh(ws.path, ["rev-parse", "HEAD"]),
      files: tree(ws.path),
    });
    const before = await state();

    const saved = await saveSnapshot(ws, "run1", "1.1");

    expect(await state()).toEqual(before);
    // The work saved is what is on disk, staged or not.
    expect(tree(await applied(ws, saved!.commit, saved!.file))).toEqual(tree(ws.path));
  });

  // scenario: a-snapshot-holds-a-task-s-uncommitted-work/nothing-to-save
  it("writes nothing when nothing is uncommitted", async () => {
    const ws = await worktree({ ".gitignore": "ignored.txt\n", "a.txt": "a\n" });

    expect(await saveSnapshot(ws, "run1", "1.1")).toBeUndefined();
    put(ws.path, "ignored.txt", "only an ignored file\n");
    expect(await saveSnapshot(ws, "run1", "1.1")).toBeUndefined();
    // An accepted test that equals what is committed is no change either.
    expect(await saveSnapshot(ws, "run1", "1.1", new Map([["a.txt", { bytes: Buffer.from("a\n"), mode: 0o644 }]]))).toBeUndefined();

    expect(await savedFiles(ws)).toEqual([]);
  });
});

/** Files under attributes that rewrite them on the way into and out of git. */
const ATTRIBUTES = {
  "eol=crlf": { line: "*.txt text eol=crlf\n", config: {} },
  "eol=lf": { line: "*.txt text eol=lf\n", config: {} },
  // Git holds "@@" where a checkout has "SECRET".
  "a filter": { line: "*.txt filter=mask\n", config: { "filter.mask.clean": "sed s/SECRET/@@/g", "filter.mask.smudge": "sed s/@@/SECRET/g" } },
  // Git holds lower case and a checkout writes upper case, so no checkout can hold a lower-case letter.
  "a filter that loses case": { line: "*.txt filter=case\n", config: { "filter.case.clean": "tr A-Z a-z", "filter.case.smudge": "tr a-z A-Z" } },
} as const;

/** A worktree with `data.txt` under the attribute, holding the bytes git writes on checkout. */
async function underAttribute(attribute: keyof typeof ATTRIBUTES): Promise<Workspace> {
  const { line, config } = ATTRIBUTES[attribute];
  const repo = await initRepo();
  for (const [key, value] of Object.entries<string>(config)) await sh(repo, ["config", key, value]);
  const ws = await createWorkspace(repo, "run1");
  put(ws.path, ".gitattributes", line);
  put(ws.path, "data.txt", "one SECRET\ntwo\nthree\n");
  put(ws.path, "other.md", "other\n");
  await sh(ws.path, ["add", "-A"]);
  await sh(ws.path, ["commit", "-qm", "starting point"]);
  await checkOutAgain(ws, "data.txt");
  return ws;
}

/** As `applied`, but in a worktree of the same repository, which has the filters' configuration as a clone would not. */
async function appliedInRepo(ws: Workspace, commit: string, patch: string): Promise<string> {
  const dir = join(mkdtempSync(join(tmpdir(), "checkout-")), "repo");
  await sh(ws.repo, ["worktree", "add", "-q", "--detach", dir, commit]);
  await sh(dir, ["apply", "--whitespace=nowarn", patch]);
  return dir;
}

describe("a snapshot of files under eol and filter attributes", () => {
  type Change = (ws: Workspace) => void;
  const write = (text: string, path = "data.txt"): Change => (ws) => put(ws.path, path, text);
  const makeExecutable: Change = (ws) => chmodSync(join(ws.path, "data.txt"), 0o755);
  const rename: Change = (ws) => renameSync(join(ws.path, "data.txt"), join(ws.path, "moved.txt"));

  // [attribute, what changes, the change, the number of files it is]
  const reproducible: [keyof typeof ATTRIBUTES, string, Change, number][] = [
    ["eol=crlf", "a content change", write("one SECRET\r\nTWO\r\nthree\r\n"), 1],
    ["eol=crlf", "a mode-only change", makeExecutable, 1],
    ["eol=crlf", "a rename", rename, 2],
    ["eol=lf", "a content change", write("one SECRET\nTWO\nthree\n"), 1],
    ["eol=lf", "a mode-only change", makeExecutable, 1],
    ["eol=lf", "a line-ending-only change", write("one SECRET\r\ntwo\r\nthree\r\n"), 1],
    ["eol=lf", "a rename", rename, 2],
    ["a filter", "a content change", write("one SECRET\nTWO SECRET\nthree\n"), 1],
    ["a filter", "a mode-only change", makeExecutable, 1],
    ["a filter", "a line-ending-only change", write("one SECRET\r\ntwo\r\nthree\r\n"), 1],
    ["a filter", "a rename", rename, 2],
    ["a filter that loses case", "a content change", write("ONE SECRET\nCHANGED\n"), 1],
    ["a filter that loses case", "a mode-only change", makeExecutable, 1],
    ["a filter that loses case", "a line-ending-only change", write("ONE SECRET\r\nTWO\r\nTHREE\r\n"), 1],
    ["a filter that loses case", "a rename", rename, 2],
  ];

  for (const [attribute, what, change, files] of reproducible) {
    // scenario: a-snapshot-holds-a-task-s-uncommitted-work/every-kind-of-change
    it(`gives back ${what} exactly under ${attribute}`, async () => {
      const ws = await underAttribute(attribute);
      change(ws);
      const before = tree(ws.path);

      const saved = await saveSnapshot(ws, "run1", "1.1");

      expect(saved).toBeDefined();
      expect(saved!.files).toBe(files);
      expect(tree(await appliedInRepo(ws, saved!.commit, saved!.file))).toEqual(before);
      expect(tree(ws.path)).toEqual(before);
    });
  }

  // Bytes that applying any patch rewrites.
  const unreproducible: [keyof typeof ATTRIBUTES, string, string][] = [
    ["eol=crlf", "a line-ending-only change to LF", "one SECRET\ntwo\nthree\n"],
    ["eol=crlf", "a content change with mixed line endings", "one SECRET\r\nTWO\nthree\r\n"],
    ["a filter", "a content change to what git holds", "one @@\ntwo\nthree\n"],
    ["a filter that loses case", "a content change to lower case", "one secret\nchanged\n"],
  ];

  for (const [attribute, what, text] of unreproducible) {
    // scenario: work-that-cannot-be-saved-is-not-discarded/patch-does-not-reproduce-the-work
    it(`fails on ${what} under ${attribute}`, async () => {
      const ws = await underAttribute(attribute);
      put(ws.path, "data.txt", text);
      // Other work that could be saved must not make a partial snapshot.
      put(ws.path, "other.md", "changed\n");

      await expectRefused(ws);
    });
  }

  // scenario: a-snapshot-holds-a-task-s-uncommitted-work/every-kind-of-change
  it("gives back the accepted bytes of a file under eol=crlf", async () => {
    const ws = await underAttribute("eol=crlf");
    const bytes = Buffer.from("accepted\r\ntest\r\n");

    const saved = await saveSnapshot(ws, "run1", "1.1", new Map([["accepted.txt", { bytes, mode: 0o644 }]]));

    expect(saved).toBeDefined();
    const checkout = await appliedInRepo(ws, saved!.commit, saved!.file);
    expect(readFileSync(join(checkout, "accepted.txt")).equals(bytes)).toBe(true);
    expect(existsSync(join(ws.path, "accepted.txt"))).toBe(false);
  });

  // scenario: work-that-cannot-be-saved-is-not-discarded/patch-does-not-reproduce-the-work
  it("fails when accepted bytes cannot be given back under eol=crlf", async () => {
    const ws = await underAttribute("eol=crlf");

    await expectRefused(ws, new Map([["accepted.txt", { bytes: Buffer.from("accepted\ntest\n"), mode: 0o644 }]]));
  });
});

describe("snapshots are numbered local files", () => {
  // scenario: snapshots-are-numbered-local-files/owner-only
  it("keeps each snapshot in the common git directory, for its owner only, under a new number", async () => {
    const ws = await worktree();
    const root = await snapshotRoot(ws.repo);
    expect(root).toBe(join(ws.repo, ".git", "factory", "snapshots"));
    expect(await snapshotRoot(ws.path)).toBe(root);
    const mode = (path: string) => lstatSync(path).mode & 0o777;

    put(ws.path, "work.txt", "first\n");
    const first = await saveSnapshot(ws, "run1", "1.1");
    expect(first!.file).toBe(join(root, "run1", "1.1-1.patch"));
    expect(mode(first!.file)).toBe(0o600);
    expect(mode(join(root, "run1"))).toBe(0o700);
    const firstBytes = readFileSync(first!.file);

    put(ws.path, "work.txt", "second\n");
    const second = await saveSnapshot(ws, "run1", "1.1");
    expect(second!.file).toBe(join(root, "run1", "1.1-2.patch"));
    expect(mode(second!.file)).toBe(0o600);
    expect(readFileSync(first!.file).equals(firstBytes)).toBe(true);

    // One above the highest number the folder holds for the task, not the first free one.
    writeFileSync(join(root, "run1", "1.1-7.patch"), "already here\n");
    const third = await saveSnapshot(ws, "run1", "1.1");
    expect(third!.file).toBe(join(root, "run1", "1.1-8.patch"));
    expect(readFileSync(join(root, "run1", "1.1-7.patch"), "utf8")).toBe("already here\n");

    // Another task counts on its own.
    const other = await saveSnapshot(ws, "run1", "1.2");
    expect(other!.file).toBe(join(root, "run1", "1.2-1.patch"));
    expect(mode(other!.file)).toBe(0o600);
  });
});

describe("a snapshot under unusual names and git settings", () => {
  // scenario: snapshots-are-numbered-local-files/owner-only
  it("keeps a task id with slashes inside the run's folder", async () => {
    const ws = await worktree();
    put(ws.path, "work.txt", "work\n");

    const id = "api/../../../notes";
    const first = await saveSnapshot(ws, "run1", id);
    const second = await saveSnapshot(ws, "run1", id);

    const folder = join(await snapshotRoot(ws.repo), "run1");
    expect(dirname(first!.file)).toBe(folder);
    expect(dirname(second!.file)).toBe(folder);
    expect(second!.file).not.toBe(first!.file);
  });

  // scenario: a-snapshot-holds-a-task-s-uncommitted-work/every-kind-of-change
  it("gives back a file that replaced a symlink when core.symlinks is off", async () => {
    const ws = await worktree();
    symlinkSync("target", join(ws.path, "link"));
    await sh(ws.path, ["add", "-A"]);
    await sh(ws.path, ["commit", "-qm", "link"]);
    await sh(ws.repo, ["config", "core.symlinks", "false"]);
    rmSync(join(ws.path, "link"));
    put(ws.path, "link", "now a file\n");

    const saved = await saveSnapshot(ws, "run1", "1.1");

    const checkout = await applied(ws, saved!.commit, saved!.file);
    expect(lstatSync(join(checkout, "link")).isFile()).toBe(true);
    expect(tree(checkout)).toEqual(tree(ws.path));
  });

  // scenario: work-that-cannot-be-saved-is-not-discarded/patch-does-not-reproduce-the-work
  it("never leaves out a case-only rename when core.ignoreCase is on", async () => {
    const ws = await worktree({ "data.txt": "data\n" });
    await sh(ws.repo, ["config", "core.ignoreCase", "true"]);
    renameSync(join(ws.path, "data.txt"), join(ws.path, "Data.txt"));

    // Where the old name still finds the file, one patch cannot express the rename.
    if (existsSync(join(ws.path, "data.txt"))) {
      await expect(saveSnapshot(ws, "run1", "1.1")).rejects.toThrow("ignores case");
      expect((await savedFiles(ws)).filter((f) => f.endsWith(".patch"))).toEqual([]);
      return;
    }
    const saved = await saveSnapshot(ws, "run1", "1.1");

    expect(tree(await applied(ws, saved!.commit, saved!.file))).toEqual(tree(ws.path));
  });

  // Where case counts, two names for one file are two directory entries, and a patch can give both back.
  // scenario: a-snapshot-holds-a-task-s-uncommitted-work/every-kind-of-change
  it("gives back both names of a hard-linked file whose names differ only in case", async (ctx) => {
    const ws = await worktree({ "data.txt": "data\n" });
    // Where case is ignored, the second name already finds the file and no second entry can be made.
    if (existsSync(join(ws.path, "Data.txt"))) return ctx.skip();
    linkSync(join(ws.path, "data.txt"), join(ws.path, "Data.txt"));

    const saved = await saveSnapshot(ws, "run1", "1.1");

    expect(saved).toBeDefined();
    expect(saved!.files).toBe(1);
    const checkout = await applied(ws, saved!.commit, saved!.file);
    expect(Object.keys(tree(checkout)).sort()).toEqual(["Data.txt", "README.md", "data.txt"]);
    expect(tree(checkout)).toEqual(tree(ws.path));
  });

  // Only Linux file systems take names that are not UTF-8.
  // scenario: work-that-cannot-be-saved-is-not-discarded/patch-does-not-reproduce-the-work
  it.skipIf(process.platform !== "linux")("refuses changed work under a name that is not UTF-8", async () => {
    const ws = await worktree({ "report\uFFFD": "tracked\n" });
    writeFileSync(Buffer.concat([Buffer.from(join(ws.path, "report")), Buffer.from([0xff])]), "new\n", { mode: 0o755 });

    await expect(saveSnapshot(ws, "run1", "1.1")).rejects.toThrow("not valid UTF-8");

    expect((await savedFiles(ws)).filter((f) => f.endsWith(".patch"))).toEqual([]);
  });

  // scenario: a-snapshot-holds-a-task-s-uncommitted-work/every-kind-of-change
  it("saves whatever a person's diff settings say", async () => {
    const lines = Array.from({ length: 9 }, (_, i) => `line ${i}\n`);
    const ws = await worktree({ "work.txt": lines.join("") });
    await sh(ws.repo, ["config", "diff.orderFile", "no-such-file"]);
    put(ws.path, "work.txt", lines.join("").replace("line 4", "changed"));
    put(ws.path, await sh(ws.path, ["rev-parse", "HEAD"]), "named like the commit\n");
    const before = process.env.GIT_DIFF_OPTS;
    process.env.GIT_DIFF_OPTS = "--unified=0";
    try {
      const saved = await saveSnapshot(ws, "run1", "1.1");
      expect(tree(await applied(ws, saved!.commit, saved!.file))).toEqual(tree(ws.path));
    } finally {
      if (before === undefined) delete process.env.GIT_DIFF_OPTS;
      else process.env.GIT_DIFF_OPTS = before;
    }
  });
});

describe("a redirected snapshots folder", () => {
  // scenario: snapshots-are-numbered-local-files/owner-only
  for (const redirected of ["snapshots folder", "run's folder"] as const) {
    it(`fails when the ${redirected} is a symlink, leaving its target alone`, async () => {
      const ws = await worktree();
      const root = await snapshotRoot(ws.repo);
      const elsewhere = mkdtempSync(join(tmpdir(), "elsewhere-"));
      chmodSync(elsewhere, 0o755);
      const link = redirected === "snapshots folder" ? root : join(root, "run1");
      mkdirSync(join(link, ".."), { recursive: true });
      symlinkSync(elsewhere, link);
      put(ws.path, "work.txt", "work\n");

      await expect(saveSnapshot(ws, "run1", "1.1")).rejects.toThrow("is not a folder of its own");

      expect(readdirSync(elsewhere)).toEqual([]);
      expect(lstatSync(elsewhere).mode & 0o777).toBe(0o755);
    });
  }
});

/**
 * Runs `body` with a `git` first on PATH that runs the real git and then runs `damage` (shell, on "$out") on any file
 * written through `--output`. Returns whether anything was damaged.
 */
async function withDamagingGit(damage: string, body: () => Promise<void>): Promise<boolean> {
  const real = (await runCommand("sh", ["-c", "command -v git"])).stdout.trim();
  const bin = mkdtempSync(join(tmpdir(), "git-wrapper-"));
  const marker = join(bin, "damaged");
  writeFileSync(join(bin, "git"), `#!/bin/sh
'${real}' "$@"
status=$?
out=""
prev=""
for arg in "$@"; do
  case "$arg" in --output=*) out="\${arg#--output=}" ;; esac
  if [ "$prev" = "--output" ]; then out="$arg"; fi
  prev="$arg"
done
if [ -n "$out" ] && [ -f "$out" ]; then
  ${damage}
  : > '${marker}'
fi
exit $status
`, { mode: 0o755 });
  const path = process.env.PATH;
  process.env.PATH = `${bin}${delimiter}${path}`;
  try {
    await body();
  } finally {
    process.env.PATH = path;
  }
  return existsSync(marker);
}

describe("work that cannot be saved is not discarded", () => {
  const damages = [
    // Still a patch that applies, but to other contents: only comparing the result finds it.
    ["applies but gives other contents", `sed 's/ORIGINAL/DAMAGED!/' "$out" > "$out.damage" && cat "$out.damage" > "$out" && rm "$out.damage"`],
    ["does not apply at all", `printf 'not a patch\\n' > "$out"`],
  ] as const;

  for (const [name, damage] of damages) {
    // scenario: work-that-cannot-be-saved-is-not-discarded/patch-does-not-reproduce-the-work
    it(`fails, leaving no snapshot, when the written patch ${name}`, async () => {
      const ws = await worktree({ "a.txt": "a\n" });
      put(ws.path, "a.txt", "ORIGINAL work\n");
      put(ws.path, "new.txt", "ORIGINAL too\n");
      const before = { status: await sh(ws.path, ["status", "--porcelain"]), files: tree(ws.path) };

      const damaged = await withDamagingGit(damage, async () => {
        await expect(saveSnapshot(ws, "run1", "1.1")).rejects.toThrow();
      });

      expect(damaged).toBe(true);
      expect((await savedFiles(ws)).filter((f) => /-\d+\.patch$/.test(f))).toEqual([]);
      expect({ status: await sh(ws.path, ["status", "--porcelain"]), files: tree(ws.path) }).toEqual(before);
    });
  }
});

/** Makes `path` in the worktree a Git repository of its own, holding `lib.js`, committed there or not. */
async function nestedRepo(ws: Workspace, path: string, commit: boolean): Promise<string> {
  const dir = join(ws.path, path);
  put(dir, "lib.js", "exports.nested = 1;\n");
  await sh(dir, ["init", "-q"]);
  if (commit) {
    await sh(dir, ["add", "-A"]);
    await sh(dir, ["-c", "user.email=t@example.com", "-c", "user.name=Test", "commit", "-qm", "nested"]);
  }
  return dir;
}

describe("work in a layout that a patch cannot reproduce is not discarded", () => {
  for (const commit of [true, false]) {
    // scenario: work-that-cannot-be-saved-is-not-discarded/patch-does-not-reproduce-the-work
    it(`fails on a new nested repository ${commit ? "with a commit" : "without a commit"}`, async () => {
      const ws = await worktree({ "a.txt": "a\n" });
      await nestedRepo(ws, "vendor/lib", commit);
      // Other work that could be saved must not make a partial snapshot.
      put(ws.path, "a.txt", "changed\n");

      await expectRefused(ws);
    });
  }

  // scenario: work-that-cannot-be-saved-is-not-discarded/patch-does-not-reproduce-the-work
  it("fails on uncommitted files inside a nested repository that the last commit records", async () => {
    const ws = await worktree({ "a.txt": "a\n" });
    const nested = await nestedRepo(ws, "vendor/lib", true);
    await sh(ws.path, ["add", "vendor/lib"]);
    await sh(ws.path, ["commit", "-qm", "record the nested repository"]);
    put(nested, "lib.js", "exports.nested = 2;\n");
    put(nested, "new.js", "exports.added = true;\n");
    put(ws.path, "a.txt", "changed\n");

    await expectRefused(ws);
  });

  // [what conflicts, the coder's file, the accepted test]
  const conflicts = [
    ["the coder's file is where an accepted test needs a folder", "test/fixtures", "test/fixtures/a.test.js"],
    ["the coder's folder is where an accepted test is a file", "test/fixtures/helper.js", "test/fixtures"],
  ] as const;

  for (const [what, coder, test] of conflicts) {
    // scenario: work-that-cannot-be-saved-is-not-discarded/patch-does-not-reproduce-the-work
    it(`fails when ${what}`, async () => {
      const ws = await worktree();
      put(ws.path, coder, "the coder's work\n");
      put(ws.path, "lib.js", "exports.a = 1;\n");

      await expectRefused(ws, new Map([[test, { bytes: Buffer.from("the accepted test\n"), mode: 0o644 }]]));
    });
  }
});
