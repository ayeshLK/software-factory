# Tasks

## 1. Count claims from every test file

- [x] 1.1 Add the optional `judgeUnknown` claims map and `existingOnly` result to `checkTraceability`, and make `checkFinalTraceability` read all test files for coverage and only the changed ones for unknown claims. Verify with tests in `test/verify.test.ts` and `test/pipeline.test.ts`: a retained scenario claimed in an untouched file passes; an unknown claim in an untouched file is ignored; an unknown claim in a changed file fails; a scenario claimed nowhere is unclaimed. Replace the earlier test that expected an untouched claim to leave a scenario unclaimed.
- [x] 1.2 Record `existingOnly` on the `final-traceability` event when the ship gate passes. Verify with a ship-gate test in `test/approval.test.ts` that the event lists the scenario id.
- [x] 1.3 Update the "When the final checks block a run" paragraph in `docs/configuration.md` so it says coverage comes from any test file and unknown claims only from the run's. Verify `npm run ci` passes, including `test/docs.test.ts`.

## 2. Finish

- [x] 2.1 Run `npm run ci` and `openspec validate --specs --strict`, and confirm both pass.

## Workflow follow-up

- Archive the change after the pull request is merged.
