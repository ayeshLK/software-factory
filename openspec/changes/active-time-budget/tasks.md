# Tasks

## 1. Count working time

- [ ] 1.1 Add `waitedMs` and `waitingSince` to `RunSchema`, account for waiting in `transition` (design decisions 1 and 2), add `workedMs` and use it in `evaluateBudgets` with the new message. Verify with tests in `test/run.test.ts` for the "Run waits for a person for hours", "Working time exceeds the allowance" and "Run already waiting before this rule" scenarios, and that a run file without the new fields still loads.
- [ ] 1.2 Raise the default `maxElapsedMs` to four hours in `src/schemas/config.ts` and update `docs/configuration.md` (working time only, new default, example values). Verify with a config test for the "Default allowance" scenario, and that `test/docs.test.ts` and `test/config-layers.test.ts` pass.

## 2. Finish

- [ ] 2.1 Run `npm run ci` and `openspec validate --specs --strict`, and confirm both pass. (verify-only)

## Workflow follow-up

- Archive the change after the pull request is merged.
