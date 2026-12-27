## Why

In run `20261227034756-6ae8` the reviewer rejected 20 attempts. Part of 8 weak locked tests was a tester missing a required assertion buried among coder directions, one rejection made the coder write wrong code against `design.md`, which the reviewer never saw, and six follow-up rejections arrived one finding at a time.

## What Changes

- A plan task can carry directions for one role, as `[coder]` and `[tester]` lines under its task line. Each agent is given only the shared text and its own lines. The reviewer sees both, labelled.
- The planner is told to use the lines, to keep behavior out of them, and to write a scenario for every visible behavior the design decides.
- The tester is told that its lines are as binding as scenarios, and to show where each is asserted.
- The reviewer is given the plan's `design.md` as binding, and is told to report every finding in one reply.
- **BREAKING** behavior: `watch` considers only people with write access and GitHub App bots unless `followUp.comments` is set to `everyone`.

Not in this change: who may add tests (change `tester-owns-tests`), reviewing tests before they are locked, letting the coder report a design conflict, severity levels on review findings, and overriding the design through pull request comments.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `planning`: task directions per role, shown at the plan gate, and planner guidance.
- `verification-gates`: what each agent is given, the reviewer's design input and rejection reasons.
- `role-execution`: what the tester is told.
- `pr-follow-up`: whose comments are considered by default.
- `pr-watcher`: the default follow-up settings.

## Impact

`src/planning` (task parsing, plan contract), `src/pipeline` (run inputs), `src/prompts/core.ts`, `src/approval/plan-gate.ts`, `assets/prompts/tester.verify.md`, `docs/configuration.md`. Plans without tagged lines behave as before, except that the reviewer now receives `design.md`. The comment default changes in `src/schemas/config.ts`, `docs/follow-up.md` and `docs/configuration.md`. No new dependency.
