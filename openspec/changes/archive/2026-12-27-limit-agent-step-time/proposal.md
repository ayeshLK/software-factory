# Limit agent step time

## Why

Eight coder steps in three recent runs hit the fixed 10-minute step limit. Each one cost an attempt and up to 10 minutes of working time. Most of that time went into builds and tests: the built-in coder prompt tells the coder to run every verification command until it passes, although the factory runs the same commands again right after the step. The coder is never told how long it has, the limit cannot be changed, and a step that reaches it is killed with no chance to clean up.

## What Changes

- A new budget, `budgets.maxStepMs`, sets how long one agent step may take. The default is the current 10 minutes. It applies to every agent step after plan approval.
- A project value above the user's is listed at the plan gate, like the other budgets.
- The publisher step now follows the limit. Today it ignores the value it is given.
- The coder's core prompt states the limit and tells the coder to run only the tests for its change. The built-in coder role prompt no longer tells it to run the verification commands.
- `prompts show coder` shows the configured limit.
- An agent step that times out gets `SIGTERM` first, and `SIGKILL` only if something is still running after 5 seconds.

## Impact

- Affected specs: `run-lifecycle` (three added requirements), `approval-policy` (one added), `role-execution` (two added).
- Affected files: `src/schemas/config.ts`, `src/config/loosening.ts`, `src/orchestrator/drive.ts`, `src/pipeline/loop.ts`, `src/run/triage.ts`, `src/workspace/pr-text.ts`, `src/approval/ship-gate.ts`, `src/prompts/core.ts`, `src/prompts/assemble.ts`, `src/prompts/show.ts`, `src/cli.ts`, `assets/prompts/coder.md`, `src/platform/index.ts`, `src/harness/claude.ts`, `src/harness/codex.ts`, `docs/configuration.md`, and new tests.
- Existing configurations stay valid. No new dependency and no CI change.

## Requirements Brief

Confirmed by the user on 2026-12-27.

**Type:** improvement.

**Outcome:** coder steps stop reaching the time limit in a normal run, and a step that does reach it gets a chance to exit cleanly.

**Expected behaviour**

1. The coder's fixed core prompt states the actual limit for every coder step, including follow-ups and merge resolution. It says to run only the tests for the change, plus any tests named in the feedback, and never the full suite. A quick build, typecheck or lint is still allowed. The contradicting line in `coder.md` is replaced, and `prompts show coder` prints the configured limit.
2. `budgets.maxStepMs` defaults to 600000. Values too large for a Node timer are rejected. It covers coder, tester, reviewer, comment triage and publisher steps.
3. A project value above the user's is listed at the plan gate and recorded in the trace. As with the other budgets, nothing is listed when the user file does not set the limit. Prompt files cannot change the limit.
4. Planning steps keep the fixed 10 minutes, because planning runs before the plan gate.
5. A timed-out agent step gets `SIGTERM` to its process group, then `SIGKILL` after 5 seconds if anything is still running. It still counts as timed out, even if it exits cleanly.

**Out of scope**

- Removing the files a killed step leaves behind (a separate item).
- Making the test suite faster.
- Changing how Ctrl-C, verification commands or dashboard processes are stopped.
