# Proposal

## Why

Run `20261222020551-6307` finished all 8 tasks and was then blocked at the ship gate, because no test claimed one of the plan's 46 scenarios (`metadata-only/process-log-is-not-served`). A plan never records which task must prove which scenario, so the reviewer has to guess, the per-task check cannot notice a miss, and full coverage is first checked when the plan is frozen and no agent is left to write the test.

## Requirements Brief

Confirmed by the user on 2026-12-22.

**Type:** improvement to the factory's planning and verification, prompted by incident INC-2026-12-22-01.

**Outcome:** a scenario without an owner is caught before a person approves the plan, and a missed test is caught while the reviewer can still write it.

**Expected behaviour**

1. **Marker:** a task line can end with `(covers: ...)`, listing scenario ids or requirement ids. A requirement id covers all of its scenarios.
2. **Plan check:** a plan is rejected, not just warned about, if a scenario has no owner, a `covers` id is unknown, or a verify-only task has `covers`. The planner gets the exact ids to fix. The check runs again at approval, because a person may have edited the plan.
3. **Plan gate:** the summary shows what each task covers.
4. **Reviewer:** the prompt lists the task's own scenarios. If any has no claim in any test file, the tests go back to the reviewer, within the existing retry limit.
5. **Ship gate:** the check stays as strict as it is now. If a scenario is unclaimed, the message says to commit a test and gives the claim line to paste.

**Out of scope:** the ship-gate repair round, `amend-plan`, any change to the rule that tests must fail first, and the outdated "Human amends the plan" scenario.

**Assumptions:** listed in `design.md`.

## What Changes

- Task lines accept a `(covers: ...)` marker, next to `(depends: ...)` and `(verify-only)`.
- Planner validation and plan approval reject a plan with incomplete or invalid scenario ownership. **BREAKING** for a plan still awaiting approval during the upgrade: it needs markers first. Builds already approved are unaffected.
- The planner's core rules describe the marker and require every scenario to be covered.
- The plan gate summary shows each task's coverage.
- The reviewer is given its task's scenarios, and its tests are accepted only when each one is claimed.
- A ship-gate block on unclaimed scenarios prints how to fix it.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `planning`: tasks declare the scenarios they cover, and a plan must cover every scenario.
- `verification-gates`: a task's acceptance tests must claim every scenario the task covers.
- `approval-policy`: approval re-checks coverage, the plan gate shows it, and a block on unclaimed scenarios explains the fix.

## Impact

- **Code:** `src/planning/` (task parser, plan format, both planners), `src/schemas/plan.ts`, `src/approval/plan-gate.ts`, `src/verify/` (approval, traceability), `src/pipeline/` (prompts, task), `src/prompts/core.ts`, `src/orchestrator/drive.ts`.
- **Tests:** the shared fixture plans under `test/fixtures/plans/` gain markers.
- **Docs:** `docs/configuration.md`.
- **Dependencies:** none added.
