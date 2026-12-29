## Title

Accept declared root-relative modules in the red check

## Why

The red check runs a task's new tests before the code exists and expects them to fail because a module that the interface declares is missing. Vitest reports a module loaded with `await import(...)` by its path from the project root, such as `/test/support/global-setup.js`. The red check reads that as a path on disk and stops the run for a person, although the failure is the expected one. This stopped run `e2fc` twice.

## What Changes

- A missing module that Vitest reports by an absolute path outside the exported copy, as imported from a file inside it, counts as the expected failure when the whole path, without its leading `/`, is a declared path.
- Every other absolute path outside the exported copy still stops the run, including one that only ends in a declared path, and one under `/@fs/`.

## Impact

- Code: the missing-module check in `src/pipeline/parallel.ts`, which sequential and parallel builds share.
- Tests: `test/parallel-build.test.ts`.
- Spec: one new requirement in `verification-gates`.
- No new settings or dependencies.

## Requirements Brief

**Type:** bug fix

**Problem:** For `import … from "./support/global-setup.js"` in `test/a.test.ts`, Vitest reports `./support/global-setup.js`, which the red check accepts. For `await import("./support/global-setup.js")` it reports `/test/support/global-setup.js`, which stops the run. Static imports in a file that uses `vi.mock` fail the same way.

**Outcome:** The run continues when the missing file is one the interface declares, and still stops for a person in every other case it stops for today.

**Expected behaviour:** An absolute path outside the exported copy counts as the expected failure only when, without its leading `/`, it is exactly a declared path. The current extension rules apply: `.js` can stand for `.ts`, and the extension can be left out.

The run still stops for a person when the path is not a declared one, only ends in one, or starts with `/@fs/`.

**Accepted limit:** a file at the root of the disk whose path equals a declared one, such as a real `/src/slug.js`, would be read as the project's. An earlier version of this change also read the importing test file to rule that out. Reading imports from source text kept producing new ways to mislead or slow the check, so it was removed.

Paths inside the exported copy, relative paths, bare packages, Python modules, missing tools and timeouts are handled as they are today.

**Not included:** support for a Vitest root in a subfolder, new settings, and changes to other error formats.
