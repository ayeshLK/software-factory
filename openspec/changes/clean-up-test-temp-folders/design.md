# Design

## Context

Tests and helpers create folders with `mkdtempSync(join(tmpdir(), ...))`. `tmpdir()` reads `TMPDIR` each time it is called, so changing that one variable before the workers start moves all of them. `vitest.config.ts` also creates a `factory-data-` folder while it loads and passes it to tests as `XDG_DATA_HOME`.

## Decisions

**A Vitest global setup owns the folder.** `test/support/global-setup.ts` exports `setup` and `teardown`. `setup` creates the folder with `mkdtempSync(join(tmpdir(), "software-factory-tests-"))`, creates a data directory inside it, and sets `process.env.TMPDIR` and `process.env.XDG_DATA_HOME`. `teardown` removes the folder. Checked in the source of the installed Vitest: it builds the worker environment from `process.env` after global setup has run, and it runs teardown after failing tests too.

**`XDG_DATA_HOME` leaves the config's `env`.** Values in `test.env` override `process.env` in workers, so leaving it there would defeat the setup. The config must no longer create any folder: it is also loaded by commands that never run teardown.

**The config names the setup file by absolute path**, derived from `import.meta.url`. Vitest resolves a relative `globalSetup` against its root, and the acceptance test starts Vitest with this config and a different root.

**`teardownTimeout` rises to 60 seconds**, like the other timeouts in the config. The default is 10 seconds. A full run leaves thousands of small git repositories, and if deleting them passes the limit, Vitest exits before finishing its own cleanup.

**Removal is best effort.** `teardown` uses a recursive, forced `rmSync` with a few retries, because a process a test started may still be writing. If it still fails, it writes a warning with the path to stderr and returns normally.

**The keep variable does not look at the result.** It is set when re-running a failure on purpose, so detecting pass or fail adds nothing. Only the value `1` enables it. The path is printed at the end of the run.

**Testing.** The acceptance test starts a small separate Vitest process through `runCommand` from `src/platform`, with this repository's `vitest.config.ts` (`--config`), a throwaway `--root` that holds one generated test file, `--globals` so that file needs no `vitest` import, and `TMPDIR` set to an empty directory. The generated files must not live under `test/`, where the main suite would run the failing one. The nested environment must set or unset `SOFTWARE_FACTORY_KEEP_TEST_TMP` explicitly, so the test also passes when a developer has set it. The removal failure is tested by calling `setup` and `teardown` directly, with the environment restored afterwards.

## Alternatives considered

- Cleanup in each test file: about 50 files to edit, and the next new test can leak again.
- An audit log: nothing accumulates once the folder is removed, and the log would itself be a growing file outside the repository.

## Risk

low: only test setup and contributor documentation change; nothing in `src/`, CI or the published package. The main hazard is a test writing to the real user data directory if `XDG_DATA_HOME` stopped reaching the workers, which the shared-folder scenario checks.

## Verification

- build: `npm run build`
- typecheck: `npm run typecheck`
- lint: `npm run lint`
- test: `npm run test`
- license: `npm run license:check`
- deps: `npm run deps:check`

## Setup

- install: `npm ci`

## Assumptions

- Tests keep using `tmpdir()`; none was found that creates files in `/tmp` by a fixed path.
- Tools may keep a fixed-name cache in the system temp directory, such as Node's compile cache. These do not grow with each run, so they do not count as leftovers.
- A run that is killed can leave its one folder behind. That is accepted.
- The factory passes `TMPDIR` but not `SOFTWARE_FACTORY_KEEP_TEST_TMP` to verification commands by default, so factory runs always clean up.
- In watch mode the folder lasts until Vitest exits.
