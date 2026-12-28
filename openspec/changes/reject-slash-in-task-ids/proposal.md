## Why

The factory uses a task's ID in file names: gate evidence, verification output, the judge's reasons, the saved judgement and the coder report. An ID such as `api/1` passes the plan checks today, and the run crashes when one of those files is saved, after agent time has been spent.

## What Changes

- A plan with a `/` or `\` in a task ID fails its checks, with a message that names the task.

Not in this change: any other character rule, requirement and scenario IDs, and how file names are built.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `planning`: which task IDs a plan may use.

## Impact

`src/planning/format.ts`, `docs/configuration.md`. A plan using such an ID now fails at once instead of crashing later. No new dependency.
