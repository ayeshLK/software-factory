# Proposal

## Why

A run on the factory's own repository finished every task, then stopped at the ship gate with `tests claim scenario ids that are not in the plan: a-b/c, d-e/f, slugify-text/...`. The final traceability check read every test file in the worktree, including unchanged files whose fixtures contain `scenario: <id>` text, while the per-task checks read only the files a task changed. Approving the stopped run could not help: every task was already done, so the same check ran again on the same files and failed the same way. The block message said what failed, never where or what a person can do about it.

## What Changes

- The final traceability check reads only test files this run changed or added (compared with the run's base commit), the same scope the per-task checks already use.
- A traceability failure names the files that make each unknown claim, so a person can find the culprit.
- A run blocked by the final checks records a fingerprint of the branch (head commit and uncommitted changes). Approving it while the fingerprint is unchanged is refused with an explanation, because re-running would repeat the failure.
- The message printed when the final checks block a run tells the person what they can do: fix the branch and approve, or reject the run.

Out of scope, noted for a follow-up change: a bounded repair round in which the reviewer role writes missing tests and the coder fixes a red suite after the final check, so that these failures need no person.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `verification-gates`: the scenario traceability requirement states which test files the final check reads, and that failures name the files claiming unknown ids.
- `approval-policy`: the final checks requirement states that a block explains the recovery options and that approving an unchanged, blocked branch is refused.

## Impact

- `src/verify/traceability.ts`, `src/approval/ship-gate.ts`, `src/orchestrator/drive.ts` and the traceability, ship-gate and approve tests.
- The trace gains one metadata field (the branch fingerprint) on the final-traceability event. No run schema or state changes. No new dependency.
