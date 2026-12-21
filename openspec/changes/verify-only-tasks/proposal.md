# Proposal

## Why

A run on the factory stopped three times at its last task, "Run `npm run ci` and `openspec validate --specs --strict`, and confirm both pass" (run `20261221144036-9f50`, `tuning-suggestions`). Every task goes through the reviewer-writes-failing-tests, coder-makes-them-pass pipeline, and a task that changes nothing has nothing to test. The reviewer wrote no tests, then a circular meta-test (that every box in `tasks.md` is ticked, which the factory only does after the task passes), then a test that passed without any implementation, and each approval renewed the same impossible attempts. The planners produce such tasks because the OpenSpec tasks guidance recommends a final integration-check group, and nothing in the plan contract tells them the factory already runs the pinned commands at the end.

## What Changes

- A task line may end with the marker `(verify-only)`. The factory runs no reviewer or coder step for it. It runs the pinned commands, and the task passes only if they pass. It cannot be repaired by an agent, so a failure waits for a person at once instead of burning retries.
- The plan contract and both planner prompts tell the planner not to add tasks that only run the project's checks, because the factory runs the pinned commands itself before shipping, and to use the marker for the rare task that truly changes nothing.
- The plan gate marks verify-only tasks in the summary the person approves.
- Scenario coverage is unchanged: every plan scenario must still be claimed by a test before shipping, so the marker cannot be used to skip tests for real work.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `planning`: the plan contract allows verification-only tasks, and planners are told when to use them.
- `verification-gates`: a verification-only task is judged by the pinned commands alone, with no agent steps and no retries.

## Impact

- `src/planning/tasks.ts`, `src/schemas/plan.ts`, `src/planning/format.ts`, `src/pipeline/task.ts`, `src/approval/plan-gate.ts`, `src/prompts/core.ts` and `assets/prompts/planner.openspec.md`, plus tests and docs.
- A run whose approved plan already contains such a task is not changed: the plan is hash-protected, so it needs a new plan.
