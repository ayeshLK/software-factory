## Title

Accept declared root-relative modules in the red check

## Why

The red check runs a task's new tests before the code exists and expects them to fail because a module that the interface declares is missing. Vitest reports a module loaded with `await import(...)` by its path from the project root, such as `/test/support/global-setup.js`. The red check reads that as a path on disk and stops the run for a person, although the failure is the expected one. This stopped run `e2fc` twice.

## What Changes

- A missing module reported by a root-relative path counts as the expected failure when the path is exactly a declared path and the importing file named in the error has a relative import that leads to the same file.
- Every other absolute path outside the exported copy still stops the run, including a real path on disk that looks the same as a declared path.

## Impact

- Code: the missing-module check in `src/pipeline/parallel.ts`, which sequential and parallel builds share.
- Tests: `test/parallel-build.test.ts`.
- Spec: one new requirement in `verification-gates`.
- No new settings or dependencies.

## Requirements Brief

**Type:** bug fix

**Problem:** For `import … from "./support/global-setup.js"` in `test/a.test.ts`, Vitest reports `./support/global-setup.js`, which the red check accepts. For `await import("./support/global-setup.js")` it reports `/test/support/global-setup.js`, which stops the run. Static imports in a file that uses `vi.mock` fail the same way.

**Outcome:** The run continues when the missing file is one the interface declares, and still stops for a person in every other case it stops for today.

**Expected behaviour:** An absolute path outside the exported copy counts as the expected failure only when both of these hold:

1. Without its leading `/`, it is exactly a declared path. The current extension rules apply: `.js` can stand for `.ts`, and the extension can be left out.
2. The error names an importing file inside the exported copy, and that file contains a relative import that leads to the same declared file.

The run still stops for a person when:

- the interface does not declare the root-relative path
- the path is a real one on disk outside the copy, even if it ends in a declared path or is exactly `/src/slug.js`
- the path starts with `/@fs/`
- Vitest's root is a subfolder, so the import leads to a different file
- the import path is built at run time, such as `import(name)`
- the error names no importing file, or one that is outside the copy or cannot be read

Paths inside the exported copy, relative paths, bare packages, Python modules, missing tools and timeouts are handled as they are today.

**Not included:** support for a Vitest root in a subfolder, imports built at run time, new settings, and changes to other error formats.
