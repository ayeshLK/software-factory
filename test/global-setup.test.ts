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

// A test run keeps its temporary files in one folder and removes it when the run ends.

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runCommand } from "../src/platform/index.js";
import { setup, teardown } from "./support/global-setup.js";

const REPO = fileURLToPath(new URL("../", import.meta.url));
const VAR = "SOFTWARE_FACTORY_KEEP_TEST_TMP";
const PREFIX = "software-factory-tests-";
const SLOW = 180_000;
const ENV_KEYS = ["TMPDIR", "TMP", "TEMP", "XDG_DATA_HOME", VAR] as const;

// Lets one test make removal fail. File permissions cannot do that for root.
const removal = vi.hoisted(() => ({ fails: false }));

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return {
    ...actual,
    rmSync: (...args: Parameters<typeof actual.rmSync>) => {
      if (removal.fails) throw new Error("EACCES: simulated removal failure");
      actual.rmSync(...args);
    },
  };
});

interface Probe {
  base: string;
  tmp: string; // the system temp directory the nested run inherits: empty when the run starts
  project: string; // where the nested run's test file lives, outside the repository
  report: string; // written by the nested run's test, read after the run
}

interface Report {
  folder: string; // what tmpdir() returned inside the run
  xdgDataHome: string | null;
  siblings: string[]; // the entries of the parent of tmpdir(), listed inside the run
}

// The nested run's only test file. It records what it sees while the run is still going, leaves folders and a file
// in its temporary directory, and fails when PROBE_FAIL is 1. It uses the Vitest globals, so it needs no import.
function probeSource(report: string): string {
  return `import { mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

it("probe", () => {
  const folder = tmpdir();
  writeFileSync(${JSON.stringify(report)}, JSON.stringify({ folder, xdgDataHome: process.env.XDG_DATA_HOME ?? null, siblings: readdirSync(dirname(folder)) }));
  mkdtempSync(join(folder, "leak-"));
  writeFileSync(join(folder, "kept.txt"), "kept");
  expect(process.env.PROBE_FAIL === "1" ? 2 : 1).toBe(1);
});
`;
}

/** Run Vitest with the repository's config in a separate process, with an empty system temp directory. */
function runNested(p: Probe, extra: Record<string, string> = {}) {
  const env: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!key.startsWith("VITEST") && key !== "PROBE_FAIL" && !(ENV_KEYS as readonly string[]).includes(key)) env[key] = value;
  }
  // A throwaway home: Vitest writes under it before the global setup runs.
  Object.assign(env, { HOME: join(p.base, "home"), TMPDIR: p.tmp, TMP: p.tmp, TEMP: p.tmp }, extra);
  return runCommand(
    process.execPath,
    [join(REPO, "node_modules", "vitest", "vitest.mjs"), "run", "--config", join(REPO, "vitest.config.ts"), "--root", p.project, "--globals"],
    { cwd: p.project, env, timeoutMs: SLOW },
  );
}

function readReport(p: Probe): Report {
  return JSON.parse(readFileSync(p.report, "utf8")) as Report;
}

describe("test runs remove their temporary files", () => {
  let p: Probe;

  beforeEach(() => {
    const base = mkdtempSync(join(tmpdir(), "cleanup-probe-"));
    p = { base, tmp: join(base, "tmp"), project: join(base, "project"), report: join(base, "report.json") };
    mkdirSync(p.tmp);
    mkdirSync(p.project);
    writeFileSync(join(p.project, "probe.test.mjs"), probeSource(p.report));
  });

  afterEach(() => {
    rmSync(p.base, { recursive: true, force: true });
  });

  // scenario: test-runs-remove-their-temporary-files/tests-share-one-temporary-folder
  it("scenario: test-runs-remove-their-temporary-files/tests-share-one-temporary-folder - the system and user data directories are inside the run's one folder", async () => {
    const r = await runNested(p);
    expect(r.code, r.stdout + r.stderr).toBe(0);
    const seen = readReport(p);
    expect(basename(seen.folder)).toMatch(new RegExp(`^${PREFIX}.+`));
    expect(dirname(seen.folder)).toBe(p.tmp);
    expect(seen.siblings.filter((name) => name.startsWith(PREFIX))).toEqual([basename(seen.folder)]);
    expect(seen.xdgDataHome).not.toBeNull();
    expect(seen.xdgDataHome!.startsWith(seen.folder + sep)).toBe(true);
  }, SLOW);

  // scenario: test-runs-remove-their-temporary-files/passing-run
  it("scenario: test-runs-remove-their-temporary-files/passing-run - a passing run leaves neither its folder nor the tests' folders behind, and exits 0", async () => {
    const r = await runNested(p);
    expect(r.code, r.stdout + r.stderr).toBe(0);
    expect(existsSync(p.report), "the probe test ran").toBe(true);
    expect(readdirSync(p.tmp)).toEqual([]);
  }, SLOW);

  // scenario: test-runs-remove-their-temporary-files/failing-run
  it("scenario: test-runs-remove-their-temporary-files/failing-run - a failing run leaves neither its folder nor the tests' folders behind, and exits non-zero", async () => {
    const r = await runNested(p, { PROBE_FAIL: "1" });
    expect(r.code, r.stdout + r.stderr).toBe(1);
    expect(existsSync(p.report), "the probe test ran").toBe(true);
    expect(readdirSync(p.tmp)).toEqual([]);
  }, SLOW);

  // scenario: test-runs-remove-their-temporary-files/folder-kept-on-request
  it("scenario: test-runs-remove-their-temporary-files/folder-kept-on-request - with the variable set to 1, the folder, the files in it, and its path in the output remain", async () => {
    const r = await runNested(p, { [VAR]: "1" });
    expect(r.code, r.stdout + r.stderr).toBe(0);
    const seen = readReport(p);
    expect(existsSync(join(seen.folder, "kept.txt"))).toBe(true);
    expect(readdirSync(seen.folder).some((name) => name.startsWith("leak-"))).toBe(true);
    expect(r.stdout + r.stderr).toContain(seen.folder);
  }, SLOW);

  it("keeps the folder of a failing run when the variable is set to 1", async () => {
    const r = await runNested(p, { [VAR]: "1", PROBE_FAIL: "1" });
    expect(r.code, r.stdout + r.stderr).toBe(1);
    expect(existsSync(join(readReport(p).folder, "kept.txt"))).toBe(true);
  }, SLOW);

  // scenario: test-runs-remove-their-temporary-files/removal-fails
  it("scenario: test-runs-remove-their-temporary-files/removal-fails - when the folder cannot be removed, teardown warns with its path on process.stderr and resolves", async () => {
    const saved = ENV_KEYS.map((key) => [key, process.env[key]] as const);
    const inner = join(p.base, "inner");
    mkdirSync(inner);
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    let folder: string | undefined;
    try {
      for (const key of ENV_KEYS) delete process.env[key];
      process.env.TMPDIR = inner;
      process.env.TMP = inner;
      process.env.TEMP = inner;
      await setup();
      const made = readdirSync(inner).filter((name) => name.startsWith(PREFIX));
      expect(made, "setup made one run folder").toHaveLength(1);
      folder = join(inner, made[0]!);
      removal.fails = true;
      let thrown: unknown;
      try {
        teardown();
      } catch (error) {
        thrown = error;
      }
      expect(thrown, "teardown resolves without throwing").toBeUndefined();
      const written = stderr.mock.calls.map((call) => String(call[0])).join("");
      expect(written).toMatch(/warn/i);
      expect(written).toContain(folder);
      expect(existsSync(folder), "the removal did fail").toBe(true);
    } finally {
      removal.fails = false;
      stderr.mockRestore();
      for (const [key, value] of saved) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      if (folder) rmSync(folder, { recursive: true, force: true });
    }
  }, SLOW);

  it("teardown puts the environment back, so that setup can run again in the same process", () => {
    const before = [process.env.TMPDIR, process.env.XDG_DATA_HOME];
    const keep = process.env[VAR];
    delete process.env[VAR]; // a developer may run the suite with the folder kept
    try {
      for (let run = 0; run < 2; run++) {
        setup();
        const folder = process.env.TMPDIR!;
        teardown();
        expect(existsSync(folder)).toBe(false);
        expect([process.env.TMPDIR, process.env.XDG_DATA_HOME]).toEqual(before);
      }
    } finally {
      if (keep !== undefined) process.env[VAR] = keep;
    }
  });

  // scenario: test-runs-remove-their-temporary-files/variable-is-documented
  it("scenario: test-runs-remove-their-temporary-files/variable-is-documented - the Checks section of CONTRIBUTING.md names the variable and says it keeps the run's temporary folder", () => {
    const doc = readFileSync(join(REPO, "CONTRIBUTING.md"), "utf8");
    const start = doc.indexOf("\n## Checks\n");
    expect(start, "a Checks section").toBeGreaterThan(-1);
    const next = doc.indexOf("\n## ", start + 1);
    const checks = doc.slice(start, next === -1 ? undefined : next);
    const paragraph = checks.split(/\n\s*\n/).find((text) => text.includes(VAR));
    expect(paragraph, `${VAR} is named in the Checks section`).toBeDefined();
    expect(paragraph).toMatch(/\bkeeps?\b/i);
    expect(paragraph).toMatch(/temp(orary)?\s+folder/i);
  });
});
