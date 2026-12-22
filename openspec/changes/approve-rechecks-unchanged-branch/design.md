# Design

## Context

`approveAndContinue` in `src/orchestrator/drive.ts` throws when every task is done and `unchangedSinceBlocked` is true (the branch fingerprint recorded by the last blocked `final-traceability` event still matches). `BLOCKED_HINT` says approving alone will not help. The fingerprint exists because of that refusal.

## Goals / Non-Goals

**Goals:**
- A person can re-run the final checks without inventing a commit.
- The person is told when nothing changed, so a repeat failure is not a surprise.

**Non-Goals:**
- Limiting how often a run can be re-checked. Each approval is a person's decision, and a re-check costs only the pinned commands plus one publisher call.
- Changing the final checks themselves.

## Decisions

1. **Warn, then run.** In `approveAndContinue`, the unchanged case calls `deps.out` with a warning and carries on. It keeps `unchangedSinceBlocked` and the recorded fingerprint, which now only drive the warning. Alternative: remove the fingerprint entirely. Rejected: the warning is useful and the fingerprint is already recorded.
2. **Hint text.** `BLOCKED_HINT` lists the options: fix the branch and approve; or approve unchanged to run the checks again (after upgrading the factory or repairing the environment); or reject.
3. **No new state.** The re-run is the existing ship gate; a second block records a new fingerprint and the same hint.

## Risks / Trade-offs

- A person may approve repeatedly and get the same failure → the warning and the hint say so, and each run of the checks is cheap. Rejecting the run stays available.
