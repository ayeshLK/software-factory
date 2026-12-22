# Tasks

## 1. Roles know what the plan removes

- [x] 1.1 Parse removed requirements into `plan.removed` in `src/planning/format.ts` and `src/schemas/plan.ts`, and add the "REQUIREMENTS THIS PLAN REMOVES" section to `planContext` in `src/pipeline/prompts.ts` only when there are any. Verify with tests in `test/planning-format.test.ts` and `test/prompts.test.ts` for the "Plan removes a requirement", "Plan removes nothing" and "Roles see what is removed" scenarios.
- [x] 1.2 Add the reviewer VERIFY and coder core rules (design decision 2) to `src/prompts/core.ts`. Verify with prompt tests that both appear in the core layer and cannot be replaced by a prompt file.

## 2. Protect deletions and route nominations

- [x] 2.1 Make the `acceptance` map hold deletions and make the tamper check and restore handle them (design decision 4). Verify with tests in `test/pipeline.test.ts` for the "Reviewer retires a superseded test", "Coder cannot edit an existing test" and "Coder restores a deleted test" scenarios.
- [x] 2.2 Add the nomination round to `src/pipeline/task.ts` (design decisions 3 and 5), with the `supersede` gate event, and adapt `test/support/pipeline.ts` so a `PHASE: SUPERSEDE` step counts as a reviewer step. Verify with pipeline tests for the "Reviewer retires the nominated test", "Reviewer declines" and "Nomination of a protected or non-test file" scenarios.

## 3. Documentation and finish

- [x] 3.1 Document who owns superseded tests, the `SUPERSEDED:` line and the removed-requirements section in `docs/configuration.md` (prompts section). Verify `test/docs.test.ts` passes.
- [x] 3.2 Run `npm run ci` and `openspec validate --specs --strict`, and confirm both pass. (verify-only)

## Workflow follow-up

- Archive the change after the pull request is merged.
