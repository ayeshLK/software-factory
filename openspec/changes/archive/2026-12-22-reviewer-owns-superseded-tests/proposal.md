# Proposal

## Why

When a plan removes or changes behavior, existing tests that check the old behavior become wrong, and nobody is allowed to fix them. The reviewer writes tests only for the current task's scenarios, and the coder may add tests only in new files. Run `20261222020551-6307` (`dashboard-run-decisions`) removed the "Read-only control plane" requirement and asked for an `api()` helper, and four older tests still asserted the old read-only page. The coder implemented the task, those tests failed, and it was stuck through three approvals until the time budget ended the run. The reviewer is also the only role that may write tests before the code exists, and it never sees that the plan removes anything, because removed requirements are dropped when the plan is parsed.

## What Changes

- The plan keeps the requirements it removes (name and reason), and the role prompts show them.
- The reviewer's VERIFY rules say that tests the plan supersedes must be updated or deleted by the reviewer, along with their scenario claims, and that tests for behavior the plan keeps must not be weakened.
- The coder may nominate a failing existing test it believes the plan supersedes, without editing it. The factory then asks the reviewer to decide, once per attempt. If the reviewer changes or deletes it, that change becomes part of the protected acceptance tests. If the reviewer declines, the coder must make the test pass.
- A deleted acceptance test is protected like an edited one: the coder cannot bring it back.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `verification-gates`: superseded tests belong to the reviewer, the coder can only nominate them, and deleted acceptance tests stay deleted.
- `planning`: the plan records the requirements it removes, and roles are shown them.

## Impact

- `src/planning/format.ts`, `src/schemas/plan.ts`, `src/pipeline/prompts.ts`, `src/pipeline/task.ts`, `src/prompts/core.ts`, and the planning, prompt and pipeline tests and docs.
- No new dependency. The plan hash is unchanged, since only parsing changes. Old runs and plans keep working: the new plan field defaults to empty.
