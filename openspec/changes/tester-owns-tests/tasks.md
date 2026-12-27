# Tasks

## 1. Tests are the tester's alone

- [x] 1.1 Tell the coder not to add tests, in its core layer and in the parallel input; verify with prompt tests
- [x] 1.2 Remove test files a coder step creates, outside merge resolution, and record it, keeping the existing failures for updates, deletions and recreation; verify with end-to-end tests in a sequential build, a parallel build and a merge

## 2. Missing tests go to the tester

- [x] 2.1 Accept `tests` in the verdict and add the spec-only reviewer rule and the check on what each request names; verify with verdict and core-layer tests
- [x] 2.2 Route requests to the tester in a private, read-denied copy and merge the result; verify with end-to-end tests for each scenario, including that the tester's input holds no diff
- [x] 2.3 Stop on a second request or a missing read boundary, keep the requests in evidence, and keep a resumed run consistent; verify with end-to-end tests
- [x] 2.4 Document who may change tests and how missing tests are handled; check the text against the specs

## 3. Checks

- [ ] 3.1 Run `openspec validate tester-owns-tests --strict` and `npm run ci`
