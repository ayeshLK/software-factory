## Risk

high. Locked tests can now be revised after a review, by the tester, on a request written by a reviewer that has seen the implementation.

## Context

The coder's core layer says "You may add your own unit tests". Accepted tests are restored if the coder changes them, and a review rejection goes only to the coder. A parallel build already gives the tester a private copy with the worktree read-denied.

## Goals / Non-Goals

**Goals:** tests are the tester's alone, and a review finding about them reaches the role that can fix it.

**Non-Goals:** reviewing tests before they are locked; returning tests on a coder report or a failing check.

## Decisions

- **Tests are the tester's alone, in any build.** The run owner's rule. It is in the core layer. Updates and deletions by the coder are already restored and fail the attempt. New test files are deleted without failing it, which would spend a retry on something already undone; recreating a test the tester deleted still fails. Merge resolution is excluded.
- **Missing tests go to the tester.** Since the coder adds none, the reviewer lists them in `tests`, apart from `comments`, and the factory routes them. This pulls the return path of screened item 7 forward, for review findings only.
- **The tester still does not see the implementation.** It works in a private copy with the worktree and the harnesses' saved sessions read-denied, since a saved review holds the diff, and gets the requests but not the diff or comments. Without that boundary the run stops instead. The requests come from a reviewer that saw the code, so each must be for a named part of the spec: the core layer says so and the factory checks the name, dropping the rest. The wording of what to assert is still the reviewer's and cannot be verified. A defect outside the spec goes to the coder as a comment, with no new test.
- **The tests stay fixed until the work is accepted, but not before review.** Only the tester changes them, claims must not be lost, and the reviewer judges the result again.
- **Once per task.** A second request stops for a person, so reviewer and tester cannot trade rounds up to the retry limit.

## Risks / Trade-offs

- The rule also stops the coder adding helpers or fixtures under test paths → the tester writes what its tests need.
- A request could describe the implementation and steer the tests towards it → the spec-only rule, the checked reference, a single round, and the requests are kept in evidence for a person.
- The tester could weaken a test while revising → claims are checked and the reviewer sees the merged diff.
- Lint or type errors and failing locked tests still go to the coder only → left to the later change.

- A coder can still create a test in a directory Git ignores, which the removal does not see → as before this change; left as a known limit.

## Verification

- ci: `npm run ci`
