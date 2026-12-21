# Tasks

## 1. Suggestions from run history

- [x] 1.1 Extract the per-role unit logic from `aggregate()` in `src/trace/report.ts` into an exported `roleUnits(run)` helper that also records each unit's run id, task id, timestamp, harness, model and `role`+`additions` prompt key (design decision 2), and make `aggregate()` use it. Verify the existing `test/trace.test.ts` and `test/control-plane.test.ts` pass unchanged, and add `roleUnits` tests in `test/trace.test.ts` for each role step's unit and first-pass definition, binding and prompt key. (depends: none)
- [x] 1.2 Add `src/trace/suggest.ts` with the result types, sufficiency handling, evidence (numbers, run ids, binding snippet) and rendering (design decisions 1, 6, 7), plus the low first-pass rule with per-binding breakdown. Verify with a new `test/suggest.test.ts` over synthetic `RunData` covering the "Low first-pass rate per role", "Suggestions show their evidence" and "Not enough history and no suggestions" scenarios.
- [x] 1.3 Add the recurring gate failure rule with the gate-to-step map from design decision 3. Verify with `test/suggest.test.ts` cases for the "Recurring gate failure" scenarios (red, review, failures within too few runs) and an unmapped gate. (depends: 1.2)
- [ ] 1.4 Add the prompt change effect rule (design decision 4). Verify with `test/suggest.test.ts` cases for the "Prompt change effect" scenarios (drop reported, small change ignored, core/input change ignored, too few units after the change). (depends: 1.2)
- [ ] 1.5 Add the cheaper model hint rule (design decision 5), including planner cost from `plan.step` events and the count of calls without cost. Verify with `test/suggest.test.ts` cases for the "Cheaper model hint" scenarios, and a check that no rendered suggestion over any fixture contains `policy` or `budgets`. (depends: 1.2)
- [ ] 1.6 Wire `--suggest` into the `report` command in `src/cli.ts` (design decision 8), update the `COMMANDS` usage line, the README command table and a new "Suggestions" section in `docs/configuration.md` (what each rule means, how to act on it, the `risk.promptDir` caveat). Verify with `test/cli.test.ts` cases for the "Suggest option on the report command" scenarios (output starts with the `report --all` text, plain report has no section, run id plus `--suggest` exits 2, help lists `--suggest`) and the "Suggestions are advisory and use metadata only" scenarios (config, prompt files and run directories byte-for-byte unchanged; an evidence file marker never appears in output), using the helpers in `test/support/e2e.ts`; `test/docs.test.ts` must pass. (depends: 1.3, 1.4, 1.5)

## 2. Finish

- [ ] 2.1 Run `npm run ci` and `openspec validate --specs --strict`, and confirm both pass.

## Workflow follow-up

- Archive the change after the pull request is merged.
