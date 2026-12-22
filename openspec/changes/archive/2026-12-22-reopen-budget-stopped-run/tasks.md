# Tasks

## 1. Budgets measured from a baseline

- [x] 1.1 Add `callsBaseline` and `workedBaselineMs` (default 0) to `src/schemas/run.ts` and make `evaluateBudgets` in `src/run/budgets.ts` count calls and working time from them. Verify with tests in `test/run.test.ts` that old runs behave as before and for the "Fresh call allowance", "Fresh time allowance" and "Totals preserved" scenarios.

## 2. Reopening

- [x] 2.1 Add `src/run/reopen.ts` with the budget-stop check (run reason plus a matching `stopped` event) and `reopenRun`, which sets the baselines, adds the gap to `waitedMs`, moves the run to `awaiting_human` with `resumeTo: "building"`, and records the `run.reopened` event. Verify with tests for the "Time-budget stop reopened", "Call-budget stop reopened", "Rejected run refused", "Plan tampering refused", "Run that is not failed" and "Reopen event" scenarios, and that a reopened run continues with `approve`.
- [x] 2.2 Add the `reopen <run>` command to `src/cli.ts` and the command table in `README.md`, and have `status` hint at it for a budget-stopped run. Verify with a CLI test that stops a run on a budget, reopens it and approves it to completion, and `test/docs.test.ts` passes.

## 3. Documentation and finish

- [x] 3.1 Document reopening in `docs/configuration.md` under "Budgets and retries". Verify `test/docs.test.ts` passes.
- [x] 3.2 Run `npm run ci` and `openspec validate --specs --strict`, and confirm both pass. (verify-only)

## Workflow follow-up

- Archive the change after the pull request is merged.
