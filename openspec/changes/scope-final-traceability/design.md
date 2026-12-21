# Design

## Context

See proposal.md for the motivation. The ship gate (`src/approval/ship-gate.ts`) re-runs the pinned commands and calls `checkFinalTraceability`, which today lists every test file in the worktree. Per-task checks already use files changed since the task started. A failed final check moves the run to `awaiting_human` with `resumeTo: "building"`. `approveAndContinue` (`src/orchestrator/drive.ts`) resets only tasks that are not done, so for a run with all tasks done it changes nothing.

## Goals / Non-Goals

**Goals:**
- Every final-check failure that a person can fix says where and how, and cannot be "approved" into a loop.
- The final check judges only what the run produced.

**Non-Goals:**
- A repair round where agents fix a red suite or write missing tests after the final check. That touches the safety invariants (who may write acceptance tests) and is a separate change.
- Parsing claims by language to skip string literals.

## Decisions

1. **Scope by base commit.** `listTestFiles` gets an optional `baseCommit`: `git diff --name-only <base>` plus untracked, unignored files. Without it the whole tree is listed, so other callers are unchanged. The ship gate passes the workspace's `baseCommit`. Alternative: filter unknown claims by origin while still reading all files. Rejected because it leaves cross-plan id collisions able to satisfy a scenario.
2. **Name the files.** `Traceability.unknown` stays a list of ids; a new `unknownFiles` map gives the files per id, and the problem text includes it. The fingerprint and message are built outside the traceability module.
3. **Fingerprint in the trace, not the run schema.** On a blocked final check the gate appends the fingerprint (head commit plus a hash of `git status --porcelain` output) to the `final-traceability` event data. `approveAndContinue` compares it with the current branch when the run is blocked at shipping and every task is done; a match throws an error explaining that nothing changed. Alternative: a new field on the run. Rejected to keep the run schema and states unchanged.
4. **Refusal is an error, not a state change.** The run stays `awaiting_human`; rejecting remains available.
5. **Message.** The block output in `shipNow` adds a fixed two-line hint: fix and commit on the run's branch then approve, or reject.

## Risks / Trade-offs

- A stray `scenario:` text inside a file the run itself changes still blocks → the message now names the file, so the person can reword it.
- A fingerprint match is a heuristic for "nothing changed": a person who fixes something outside the worktree (the pinned command's environment, for instance) is refused → they can make a trivial commit, or the check can be relaxed later.
- Claims in files the run did not change no longer count → intended, since the reviewer role writes this run's acceptance tests.

## Open Questions

- Should the follow-up repair round live in this repository's roadmap now, or wait until runs hit it again?
