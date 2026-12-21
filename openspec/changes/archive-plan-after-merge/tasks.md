# Tasks

## 1. Stop archiving inside the run

- [x] 1.1 Remove the finalize step from `finalizeAndShip` in `src/orchestrator/drive.ts`, so shipping goes straight to the ship gate; verify with a test that after shipping the change still sits under `openspec/changes/<change>` and no delta spec was merged into `openspec/specs/`
- [x] 1.2 Add a test that stops shipping for a person after all tasks are done (policy requires approval), then runs `approve`, and verify the run continues and opens the pull request

## 2. Pull request state and fresh workspace

- [x] 2.1 Add a read-only `state` method to `PullRequestClient` and `GhPullRequestClient` (`gh pr view <url> --json state`), returning open, merged, closed or unreadable; verify with a fake client in tests
- [x] 2.2 Let workspace creation start from a given remote-tracking ref, and fetch the base first; verify a test that squash-merges a branch on a bare remote and checks the new branch starts from the merged tip

## 3. The `archive-plan` command

- [x] 3.1 Implement the archive step (eligibility, merge check, fresh branch, planner `finalize`, commit, push, pull request through the shared opening path) with the already-archived and built-in planner cases; verify with end-to-end tests using `test/support/e2e.ts` for merged, open, closed and unreadable states
- [x] 3.2 Run the archive pull request through the risk computation and policy table; verify a test where the policy maps low to auto and one where a sensitive path forces a person
- [x] 3.3 Register the command in `src/cli.ts` with usage and help, and add the `status` hint for done runs whose plan is not archived; verify `software-factory --help` lists it and `status` shows the hint, using the CLI tests
- [x] 3.4 Append the archive pull request URL to the trace; verify the event holds metadata only

## 4. Documentation and specs

- [x] 4.1 Document the command in `README.md` and `docs/configuration.md`, and verify `test/docs.test.ts` passes
- [x] 4.2 Run `npm run ci` and `openspec validate --specs --strict`, and verify both pass

## Workflow follow-up

- Archive this change after its pull request merges, and write the Purpose of `plan-archival` by hand if the placeholder remains.
