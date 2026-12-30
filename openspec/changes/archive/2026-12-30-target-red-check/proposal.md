## Why

The red check runs every pinned command over the whole test suite, although only the new tests are in question. In run `20261229071340-0127` red checks took 66 minutes before the pull request. A test that has nothing to do with the task can also make the run "red", so new tests that pass without any implementation can get through.

## What Changes

- A plan may declare one **red check command** in a `## Red check` section of `design.md`, with the placeholder `{testFiles}`. A person approves it at the plan gate and it is pinned, like the other commands.
- With it, the red check runs that command once for each test file of the task, and every one of those files must fail.
- The same command must pass on each of those files once the implementation is there. This shows the command really selects the file.
- When the command cannot be trusted, the factory falls back to the red check it does today.
- Without it, nothing changes. Verification and the final checks always run the full commands.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `planning`: a plan can declare a red check command, and planners are told when to.
- `verification-gates`: how the red check uses it, and when it falls back.

## Impact

Plan format and plan gate, the run record (one optional pinned command), the build loop's three red check sites, planner prompt, `AGENTS.md` (how to run one test file here). No new dependency. Runs approved before this change behave as before.
