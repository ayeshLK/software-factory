# Design

## Context

See `proposal.md` for the motivation. What shapes the approach:

- `parsePlanDir` (`src/planning/format.ts`) is used both to validate a new plan and to re-load an approved one, through each planner's `load`, on every pass of `drive()`. A rule placed there would break builds already in progress.
- `parseTasks` (`src/planning/tasks.ts`) already strips trailing `(depends: ...)` and `(verify-only)` markers in any order.
- `checkTraceability` (`src/verify/traceability.ts`) already accepts `required` ids, but only the final check passes them. When `required` is given, it skips the "at least one valid claim" rule.
- The red check in `src/pipeline/task.ts` passes when any pinned command fails. A test for behavior that already exists is therefore accepted if another test of the same task fails.

## Goals / Non-Goals

**Goals:** explicit ownership in the plan, checked by code at the earliest point where someone can still fix it.

**Non-Goals:** judging whether a test really proves its scenario (the red check and the review do that), and re-checking a task's coverage after the coder step. The final check still catches a claim that is lost later.

## Decisions

### D1. An explicit marker, not a text match
Tasks end with `(covers: <id>, ...)`. The incident report suggested checking that each scenario's title or id appears in some task description (A-lite). Rejected: the incident plan's tasks name almost none of their 46 scenarios by title, so nearly the whole plan would have been refused. A mention also doesn't tell the reviewer what to test.

Requirement ids are accepted as shorthand, because planners already write tasks around requirements. Scenario ids contain a `/` and requirement ids do not, so the two cannot be confused.

### D2. Parse leniently, validate separately
- `parseTasks` returns the raw ids as `covers: string[]`. An empty marker or `none` gives an empty list.
- `PlanTaskSchema` gains `covers`, defaulting to `[]`, holding the ids as written.
- New module `src/planning/coverage.ts`:
  - `coveredScenarios(plan, task)` expands requirement ids, ignores unknown ids and removes duplicates, in plan order.
  - `coverageProblems(plan)` returns the problems for unowned scenarios, unknown ids and verify-only tasks with `covers`.
- `parsePlanDir` does not call `coverageProblems`, so loading an approved plan is unchanged.

### D3. Where coverage is enforced
- `validate` in both planners appends `coverageProblems` to `structural` when the plan parses. The existing retry loop returns them to the planner, in chat and headless modes.
- `planGate` checks before it asks anyone.
- `approvePlan` checks the files again before committing, because a person may have edited them. As with other invalid plans today, it throws and the run stays `awaiting_plan_approval`.

Rejecting was chosen over warning: a warning would leave the approver to spot one gap among dozens of scenarios.

### D4. The planner rule lives in the core layer
`PLAN_CONTRACT` in `src/prompts/core.ts` describes the marker, how ids are formed (`<requirement-slug>/<scenario-slug>`: lower case, every run of other characters becomes `-`), and that uncovered plans are rejected. It tells the planner to:
- assign a scenario to the task that completes its behavior
- cover scenarios restated under a modified requirement too
- pair a scenario that already holds with new behavior in the same task, so the task's tests can still fail first
- give every ordinary task at least one scenario; this is guidance, not a validation rule

The rule ships in the same task as enforcement, so a planner is never judged by a rule it was not told.

### D5. Per-task check
`verifyPrompt` adds a "SCENARIOS THIS TASK MUST PROVE" list when the task covers any. In the verify step, the existing check of the task's own tests stays as it is. In addition, every covered scenario must be claimed in some test file of the working tree, using `listTestFiles` and `readClaims` as the final check does. Missing ids fail the existing `acceptance-tests-valid` gate and become the reviewer's feedback.

Claims in the whole tree count, so a scenario carried forward with an existing test does not need a duplicate.

### D6. Ship-gate message
`ShipGateResult`'s `blocked` variant carries the `unclaimed` ids. `shipNow` prints the advice before `BLOCKED_HINT` when there are any, with one claim line per id using a `//` comment and a note to use the test language's comment syntax. `shipGate`'s decision does not change.

## Risks / Trade-offs

- [Planners get ids wrong] → The problem names the exact id. The prompt explains how ids are formed, and requirement ids shorten the list.
- [Validation uses up the planner's two attempts] → All coverage problems are reported at once. After that the run waits for a person, as it does today.
- [An old test claims a scenario whose behavior the plan changes, so the reviewer may skip it] → Same trust as the final check today. The reviewer still sees the full list.
- [Test files in this repository that contain a literal claim line for a fixture scenario are read as claims and block the run's own final check] → Tests build such text by concatenation, as `docs/configuration.md` advises.

## Migration Plan

Nothing to migrate for approved or finished runs. A plan awaiting approval during the upgrade fails with the ids to cover. Add the markers to its `tasks.md`, then `resume`. Reverting the change is safe: older versions leave the marker in the task description.

## Risk

medium: changes the plan format and the checks every new run passes through, so a mistake could reject valid plans or stall tasks. It does not touch authentication, stored data, CI or the ship decision, and approved plans load as before.

## Verification

- build: `npm run build`
- typecheck: `npm run typecheck`
- lint: `npm run lint`
- test: `npm run test`
- license: `npm run license:check`
- deps: `npm run deps:check`
- specs: `openspec validate --specs --strict`

## Assumptions

- Two or more tasks may cover the same scenario. The first of them to run must provide its test.
- A task without `covers` is allowed when every scenario has an owner elsewhere. It keeps today's rule of at least one valid claim.
- Builds already approved carry on unchanged. A plan still awaiting approval during the upgrade needs markers added first.
- An existing test that already claims a scenario counts, as it does at the ship gate.
- The factory version running this change does not know the marker yet, so this change's own `tasks.md` names its scenarios in the task text instead.
- Fixture plans under `test/` count as test files, so the reviewer updates them, not the coder.
