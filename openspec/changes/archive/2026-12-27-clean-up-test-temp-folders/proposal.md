# Clean up test temporary folders

## Why

Every run of the test suite leaves its temporary folders in the system temp directory. About 93,000 had built up on the maintainer's machine by 2026-12-25, and factory runs add to them quickly because each task runs the suite several times. The shared test helpers and most of the 62 test files that call `mkdtemp` never remove what they create.

## What Changes

- Each test run creates one folder in the system temp directory and points `TMPDIR` at it, so everything the tests create through `tmpdir()` lands inside.
- The folder is removed when the run ends, whether tests passed or failed.
- The throwaway `XDG_DATA_HOME` that `vitest.config.ts` creates moves inside that folder.
- `SOFTWARE_FACTORY_KEEP_TEST_TMP=1` keeps the folder and prints its path, for inspecting a failure.
- `CONTRIBUTING.md` documents the variable.

## Impact

- Affected spec: `repository-quality-gates` (one added requirement).
- Affected files: `vitest.config.ts`, a new `test/support/global-setup.ts`, `CONTRIBUTING.md`, and a new test.
- No change to `src/`, the published package, CI workflows or dependencies.

## Requirements Brief

Confirmed by the user on 2026-12-27.

**Type:** improvement to test tooling.

**Outcome:** running the test suite no longer fills the system temp directory, including when the factory runs it.

**Expected behaviour**

1. Each run creates one folder, `software-factory-tests-XXXXXX`, in the system temp directory. Tests and the processes they start put their temporary files there.
2. The folder is removed when the run ends, whether tests pass or fail.
3. The `factory-data-` folder moves inside it, so it is removed too.
4. With `SOFTWARE_FACTORY_KEEP_TEST_TMP=1` the folder is always kept, whatever the result, and its path is printed.
5. If removal fails, the run prints a warning with the path and the test result does not change.
6. `CONTRIBUTING.md` gets a short note about the variable.

**Out of scope**

- An audit log of test runs. The source report proposed one; the user agreed to drop it.
- Editing individual tests to clean up after themselves.
- Removing the existing backlog.
- Sweeping up folders from interrupted runs; a killed run can leave one folder behind.
- Temporary folders created by `scripts/` or by the factory itself.
