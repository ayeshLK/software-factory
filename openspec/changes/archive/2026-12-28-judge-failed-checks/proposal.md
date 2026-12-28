## Why

A check that fails after the coder's step always goes to the coder, which may not change tests. When a test is at fault, the coder spends the task's attempts on something it cannot fix, then the run stops.

## What Changes

- Every failed check after a coder step is judged by the reviewer, which names the fault: code, test, both, or cannot tell.
- A code fault goes to the coder. A test fault goes to the tester in a private copy. Both: tester first. Cannot tell: the run stops and a person says who is at fault (`approve <run> --fault code|test|both`, with an optional `--note`), and the task carries on with its work kept.
- Blaming a test needs quoted lines, and a changed assertion must pass a blind check by a second model that never sees the code.
- The tester may fix a test that cannot run, or change an assertion that contradicts the spec. Changed lines are listed in the pull request and raise its risk.
- The judge and review findings each have one tester round per task.

Not in this change: reviewing tests before they are locked; keeping work for other kinds of stop; answering from the dashboard; judging a merge of the base branch.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `verification-gates`: who a failed check goes to, and what the tester may change.
- `role-execution`: what the judge is and is told.
- `approval-policy`: a changed assertion raises risk and is listed.

## Impact

`src/pipeline` (loop, verdict, run inputs), `src/prompts/core.ts`, a new `assets/prompts/reviewer.judge.md`, `src/approval` (risk, ship gate), `docs/configuration.md`. No new dependency.
