# Proposal

## Title

Keep test requests and refuse code without a coder

## Why

A person who answers a judged stop can lose what the reviewer asked for, or cause the tester to work where it can see the implementation. Both came from the review of pull request #103. The first drops work the reviewer wanted; the second goes against "Requested tests are written without sight of the implementation".

## What Changes

- When the tester still cannot be isolated after `--fault test` or `both`, the run saves the reviewer's requests, the person's note, the failing output and the judge's note apart from each other, over any number of such stops.
- `--fault code` is refused in a follow-up round that changes only tests, with a message that names the accepted answers. The stop message and `status` no longer offer it there.
- A `code` answer that an earlier version already saved for such a round is never given to the tester.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `verification-gates`: what a stop over read isolation keeps, and who gets it later.
- `approval-policy`: which answers a round with no coder accepts.

## Impact

- Code: `src/pipeline/loop.ts`, `src/pipeline/judgement.ts`, `src/orchestrator/drive.ts`, `src/run/triage.ts`, `src/run/coder-report.ts`.
- Documentation: `docs/configuration.md`.
- State files saved by earlier versions still load. No configuration, dependency or command line flag changes.

## Requirements Brief

**Request type:** bug fix, two cases. Confirmed by the requester.

**Outcome:** an answer to a judged stop never loses the reviewer's test requests, and never shows the implementation to the tester.

**Expected behaviour**

1. If the tester still cannot be isolated after `test` or `both`, the run stops again without running the tester. It saves the reviewer's requests, the person's note, the failing output and the judge's note separately.
2. This holds over any number of such stops. A later `test` or `both` gives the tester the requests and the note, in the private copy. A new note replaces the saved one.
3. A note only reaches the roles it was given to. One given with `test` is not passed to the coder by a later `code`; one given with `both` is.
4. The stop message shows the reviewer's requests and does not present the note as one of them.
5. In a round with no coder, `--fault code` is refused before anything is recorded. The run, its work and its requests stay as they were. The message names `--fault test`, `--fault both` and plain `approve`. `both` is still accepted and acts as `test`.
6. In such a round the stop message and `status` offer only `--fault test|both`.
7. If an earlier version already saved a `code` answer for such a round, resuming does not send it to the tester. The work is checked and reviewed again.

**Not included**

- Accepting tests a person committed by hand, reviewing tests before they are fixed, answering a judged stop from the dashboard, the other open parts of the judge work, and any change to who may write or change tests.
- The ordinary tester steps of a tests-only round. The first step, and retries after failed checks or review comments, still run in the live worktree, including a retry after `--fault test`. This gap against the same rule is known and left open.
- Keeping the person's note at other repeat stops, such as when the tester runs out of retries.

**Verification:** build, typecheck, lint, test, license headers and dependency licenses as separate commands.
