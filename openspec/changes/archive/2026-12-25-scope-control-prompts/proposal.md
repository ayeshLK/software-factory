## Why

Run `20261224150516-2d79` spent about six hours on task 1.1 and never finished it. The plan asked for a process-group kill. The coder also built a descendant-tracking subsystem (`process-tree.ts`, environment markers, `/proc` scans) that the plan never names, and committed unrelated empty config files. The reviewer then rejected ten times, each time finding a new hole in the mechanism the coder had invented, so the loop never converged.

The core prompts allow this. The reviewer's prompt says only to reply with a verdict, although the spec already says the reviewer checks for scope creep. The coder's prompt says nothing about staying inside the task. The planner's task lines do not say what a task leaves out when the spec invites over-building.

## What Changes

- The reviewer's core prompt tells it to judge the diff against the task and its covered scenarios, to reject only for a missing behavior, a defect or security problem in the changed code, or work the plan does not name, and to put any other hardening or style point in `concerns`. Each rejection names the task line, scenario or file it rests on.
- The coder's core prompt tells it to do the task and nothing else: no file, module or mechanism the plan does not name, no hardening the task does not ask for, and no unrelated file in the diff.
- The planner's core prompt tells it to end a task's description with "Not in this task: ..." when the requirements or design invite over-building.
- Docs describe the three rules.

Out of scope: a gate that checks the diff against the task's files, escalating to a person after reviews that do not converge, and the red check and time limits. Each of those is a separate change.

## Capabilities

### New Capabilities

### Modified Capabilities
- `verification-gates`: the reviewer is told to reject only for the task and its scenarios.
- `role-execution`: the coder is told to stay within its task.
- `planning`: the planner is told to state what a task does not do.

## Impact

- `src/prompts/core.ts` (reviewer, coder and planner core text), `test/prompts.test.ts` or a new test file, `docs/configuration.md`.
- Prompt files cannot remove the text, because it is in the core layer.
