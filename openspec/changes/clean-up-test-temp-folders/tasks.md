# Tasks

## 1. Test run cleanup

- [ ] 1.1 Add the global setup in `test/support/global-setup.ts`, wire it into `vitest.config.ts` by absolute path, move `XDG_DATA_HOME` from the config into it, raise `teardownTimeout` to 60 seconds, and document `SOFTWARE_FACTORY_KEEP_TEST_TMP` in the Checks section of `CONTRIBUTING.md`. Verified by a new test that starts separate Vitest runs with the repository's config and an empty temp directory (passing, failing and kept), calls the teardown directly for the removal failure, and checks the documentation. Not in this task: an audit log, sweeping up folders from earlier or interrupted runs, detecting pass or fail in the teardown, and cleanup edits in existing tests. (depends: none) (covers: test-runs-remove-their-temporary-files) (interface: test/support/global-setup.ts exports setup, teardown)
