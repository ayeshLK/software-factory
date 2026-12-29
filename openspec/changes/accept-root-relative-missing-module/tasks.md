## 1. Red check

- [x] 1.1 Make `classifyRed` count a root-relative missing module as red when the whole path, less its leading `/`, is a declared path, and update the comment that describes the rule. Verified by tests in `test/parallel-build.test.ts`. Not in this task: reading the importing file, support for a Vitest root in a subfolder, new settings, or changes to the stop reasons. (depends: none) (covers: a-root-relative-missing-module-is-matched-to-the-declared-interface) (interface: src/pipeline/parallel.ts exports classifyRed)
