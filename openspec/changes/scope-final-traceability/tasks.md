# Tasks

## 1. Scope the final check

- [x] 1.1 Make `listTestFiles` and `checkFinalTraceability` accept an optional `baseCommit` and read only changed or new test files when it is given; pass `ws.baseCommit` from the ship gate. Verify with a test in `test/pipeline.test.ts` in which an old file with unknown claims is ignored and a claim in an untouched file leaves its scenario unclaimed.
- [x] 1.2 Report the files behind each unknown id in the traceability problem text. Verify with a unit test in `test/verify.test.ts` for two files claiming unknown ids.

## 2. Make a block actionable

- [x] 2.1 Record the branch fingerprint on the final-traceability event when the final checks block a run. Verify that the event carries it in a ship-gate test.
- [x] 2.2 Refuse `approveAndContinue` for a run blocked at shipping whose branch still matches the fingerprint, and print the fix-or-reject hint when blocked. Verify with tests for refusal, for approval after a commit, and for the printed hint.
- [x] 2.3 Document the recovery steps for a blocked final check in `docs/` where blocked runs are described. Verify `npm run ci` passes, including `test/docs.test.ts`.

## 3. Finish

- [x] 3.1 Run `npm run ci` and `openspec validate --specs --strict`, and confirm both pass.

## Workflow follow-up

- Archive the change after the pull request is merged.
