# Proposal

## Why

The elapsed-time budget is measured from the moment a run was created, so every hour the run spends waiting for a person counts against it. Run `20261222020551-6307` (`dashboard-run-decisions`) stopped for a person at 03:57 after about 1h52m of work, and was approved at 06:50. The factory computed 4h44m elapsed against the 2h budget and ended the run as `failed` the instant it was approved. `failed` is terminal, so six finished tasks could not be continued. The budget exists to stop runaway automation, not to punish a person for taking a break.

## What Changes

- The elapsed-time budget counts working time only: time the run spends in `awaiting_human` or `awaiting_plan_approval` is not counted.
- The run records how long it has waited, so the calculation survives restarts. A run that was already waiting when this change ships is handled with a fallback to the time of its last update.
- The default allowance rises from 2 hours to 4 hours, because a run of eight or more tasks needs more than 2 hours of working time. Configured values are unchanged.
- The message when the budget is exhausted says it is working time and reports it.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `run-lifecycle`: a new requirement defines that elapsed time excludes waiting for a person, and states the default.

## Impact

- `src/run/state.ts` (waiting accounting on transitions), `src/schemas/run.ts` (two optional fields), `src/run/budgets.ts`, `src/schemas/config.ts` (default), `docs/configuration.md`, and the run and config tests.
- No new dependency. Existing run files stay valid: the new fields are optional.
