# Proposal

## Why

A run that exhausts its call or time budget is `failed`, and `failed` is terminal. The work is not lost: the branch, the approved plan and the trace are all intact, and the run stopped only because a limit set in advance was reached, not because anything went wrong. Run `20261222020551-6307` stopped this way after 1h52m of real work (the time budget then also counted waiting for a person, fixed in #41), and the only options left were to finish the work by hand or start a new run that would redo the approved plan. A person who is willing to spend more time or calls has no way to say so.

## What Changes

- A new command, `reopen <run>`, moves a run that was stopped by a call or time budget from `failed` to `awaiting_human`, so the usual `approve <run>` continues it.
- Reopening starts a fresh allowance: calls and working time are counted from the moment of reopening, while the run's totals in the trace and report stay as they were.
- Only budget stops can be reopened. A run that was rejected, stopped because an agent changed the approved plan, or failed for any other reason cannot, and `reopen` says why. The decision is made from the run's recorded stop reason together with a matching `stopped` event in its trace.
- Reopening is recorded in the trace as a `run.reopened` event naming the budget kind, with no text.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `run-lifecycle`: a budget-stopped run can be reopened, reopening renews the allowance, and it is traced.

## Impact

- `src/schemas/run.ts` (two baseline fields, default 0), `src/run/budgets.ts`, a new `src/run/reopen.ts`, `src/cli.ts` (the command, a hint in `status`), `README.md` command table, `docs/configuration.md`, tests.
- Safety is unchanged: reopening never touches the plan, its hash, the acceptance tests or the branch, never ships anything, and never approves anything. A person still has to `approve` to continue, and the ship gate still needs its named approvers.
- Existing runs keep working: the new fields default to 0.
