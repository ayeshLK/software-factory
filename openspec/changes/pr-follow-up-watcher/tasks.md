# Tasks

## 1. Foundations

- [x] 1.1 Add the `followUp` configuration section (`enabled`, `pollMinutes`, `settleMinutes`, `maxRounds`, `comments: everyone|trusted`) with its defaults and loosening checks, and document it in `docs/configuration.md`. Verify with tests for the "Defaults" and "Project loosens a follow-up setting" scenarios, and that `test/docs.test.ts` covers the new keys.
- [x] 1.2 Extend `PullRequestClient` and its `gh` implementation to read mergeability, review threads, review summaries and conversation comments (paged), read a login's permission, and post replies; keep the test support client in step. Verify with tests against a stub `gh` for paging, bots, resolved threads and errors, and that the client has no way to merge or close.
- [x] 1.3 Extract the build loop of `src/pipeline/task.ts` into a shared function driven by a work item (prompts, tests first or not, claims required or not, what happens on success), and allow a step to be aborted. Verify that all existing pipeline tests pass unchanged, and with new tests for a work item that has no tests-first phase, one that needs no scenario claims, and an aborted step.

## 2. The follow-up round

- [ ] 2.1 Add the `followUp` run state, `startFollowUp`, the per-run lock and the round stages in `drive`, with fresh budgets, the round limit, and waiting for a person on exhausted budgets or retries. Verify with tests for the "A round reopens the finished run" and "Rounds are limited and budgeted" scenarios and "Run in use by another process", and that old run files still load.
- [ ] 2.2 Implement the sync stage: record the last pushed commit when shipping, bring in remote commits, and detect a rewritten branch or a changed plan. Verify with tests on real git repositories for "A person pushed a commit", "Remote branch rewritten" and "Pushed commit changes the plan".
- [ ] 2.3 Implement comment selection and cleaning: unhandled comments, own posts, trusted commenters, hidden content and length limits. Verify with tests for the scenarios of "Which comments are considered" and "Comments are cleaned before any agent sees them".
- [ ] 2.4 Add the `reviewer.triage` prompt and the read-only filter stage with strict parsing, one retry and the fallback to a person, and list the prompt in `docs/configuration.md`. Verify with tests for the scenarios of "Comments are filtered before the coder starts" and "An unclear filter answer goes to a person".
- [ ] 2.5 Build the accepted requests through the shared loop, by request kind, using only the restated text. Verify with tests for the scenarios of "Fixes go through the coder-reviewer loop" and "The coder sees only restated requests".
- [ ] 2.6 Implement the base merge stage with conflicts resolved by the coder and, for tests, the reviewer, and update the base commit after the merge. Verify with tests on real git conflicts for the scenarios of "Base conflicts are resolved by a merge".
- [ ] 2.7 Implement the push: final checks, risk of the round's own changes, the policy with deferred approval and the pull request note, and bringing in commits pushed meanwhile. Verify with tests for the scenarios of "The final checks and policy guard every push" and for "Commit pushed during the round".
- [ ] 2.8 Implement the factory-written replies and the trace events for a round. Verify with tests for the scenarios of "Each handled comment gets a factory-written reply", "Follow-up is traced as metadata" and "Follow-up never merges the pull request".

## 3. The watcher and commands

- [ ] 3.1 Add the per-user watch list, enrolment when a pull request opens, and the reminder to start the watcher. Verify with tests for the scenarios of "Runs enrol when their pull request opens", using a throwaway factory home.
- [ ] 3.2 Add `watch [--once]` with the watcher lock, check interval, settle time, one round at a time, removal of finished pull requests, failure handling and a clean stop, and list it in the README command table. Verify with tests using a fake clock and client for the `pr-watcher` scenarios not covered by tasks 1.1, 2.1, 3.1 and 3.3.
- [ ] 3.3 Make `reject`, `status` and `archive-plan` handle a run in a follow-up round. Verify with CLI tests for "Round rejected", "Comment left for a person" and "Merged while a round waits for a person", including `archive-plan` with no watcher running.
- [ ] 3.4 Write `docs/follow-up.md` (starting the watcher, what a round does, approving, settings, and the remaining risk of untrusted comments with the `trusted` setting), and update the README and `SECURITY.md` where they describe what happens after the pull request opens. Verify with a test in `test/docs.test.ts` that the guide covers `watch`, `approve`, `trusted` and the missing sandbox.
