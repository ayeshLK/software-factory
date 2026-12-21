# Tasks

## 1. Plan format

- [x] 1.1 Parse the `(verify-only)` marker in `src/planning/tasks.ts` (either order with `(depends: ...)`), add `verifyOnly` to `PlanTaskSchema` and carry it through `buildPlan`. Verify with tests in the planning test file for the "Marked task parsed" and "Unmarked task" scenarios.
- [x] 1.2 Mark verify-only tasks in the plan gate summary in `src/approval/plan-gate.ts`. Verify with a plan-gate test for the "Plan with a verification-only task" scenario.
- [x] 1.3 Add the planner guidance to `PLAN_CONTRACT` in `src/prompts/core.ts` and to `assets/prompts/planner.openspec.md`. Verify with a prompt test for the "Planner guidance" scenario, and that the existing prompt snapshot or hash tests are updated.

## 2. Pipeline

- [x] 2.1 Make `runTask` handle verify-only tasks as in design decision 3: no agent steps, pinned commands decide, immediate escalation on failure. Verify with tests in `test/pipeline.test.ts` for the "Commands pass" and "Commands fail" scenarios, asserting zero agent calls and no retries, and a final-check test for the "Marker cannot skip tests for real work" scenario.

## 3. Docs and finish

- [x] 3.1 Document the marker and the guidance in `docs/configuration.md` (or the planning docs) and the README if tasks are described there. Verify `test/docs.test.ts` passes.
- [ ] 3.2 Run `npm run ci` and `openspec validate --specs --strict`, and confirm both pass.

## Workflow follow-up

- Archive the change after the pull request is merged.
