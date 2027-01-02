# Proposal

## Title

Let slow check suites finish and name timeouts

## Why

Every pinned command is stopped after a fixed 10 minutes, and no setting changes that. This repository's own test suite takes about 595 seconds on the owner's machine, so runs stopped for a person although every test passed. Each time the run also asked a model who was at fault, which cannot be told from a timeout, and a plain approval then threw the finished work back to the start of the task.

## Requirements Brief

Confirmed by the user on 2027-01-01. Request type: improvement.

**Outcome.** A slow suite can be given enough time. A check that runs out of time says so, and approving the run picks up where it stopped.

**Setting**
- `budgets.maxCommandMs` is the longest time one command may run. Default 600000; a whole number from 1 to 2147483647.
- It applies to setup, the red check, task verification (also of verify-only tasks and follow-up builds), and the final checks of a run and of a follow-up round.
- It is read each time the run continues, so a person can raise it and then approve.
- A project value above the user's is listed at the plan gate. Neither a plan nor a prompt file can change it.

**A verification that only timed out**
- The run stops without a judge step, also on the last allowed attempt. The reason names each timed-out command, the limit, the setting and how to answer.
- A plain `approve`, in the terminal or the dashboard, keeps the work and the protected tests and runs the checks again with the current limit before any agent step. When they pass, the run goes on to review. When they only time out again, it stops the same way. A real failure is judged as now.
- Approving renews the retries, as today, so a timeout never uses one up.
- `--fault code|test|both` works as now.
- When any command failed for another reason, everything behaves as now.

**Edge cases**
- A timeout together with a missing scenario claim stops for the timeout; the claim is handled once the checks finish.
- Corrected tests are tried before the coder. When that trial only times out, it is not sent to the coder; the verification that follows decides.
- A follow-up round with no coder stops the same way and offers `--fault test|both`.
- A merge of the base branch in a follow-up gets the new limit and otherwise behaves as now.
- When the worktree changed while the run waited, a plain `approve` saves it in a snapshot, starts the task again from its last commit, and says so.

**Wording elsewhere.** Setup, the red check, verify-only tasks and both final checks also name the limit and the setting when a command ran out of time. What the run does there is unchanged.

**Not included.** A different limit per command, how the planner lists checks, the limit on how much output is kept, the existing time budgets (`maxStepMs`, `maxElapsedMs`), and this repository's own `.software-factory/config.json`.

## What Changes

- Add the budget `budgets.maxCommandMs`, and use it wherever the factory runs a pinned command.
- List a project value higher than the user's at the plan gate and in the trace.
- Stop for a person, without a judge, when a task's verification failed only by running out of time.
- Make a plain approval of that stop run the checks again on the kept work.
- Name the command, the limit and the setting wherever a pinned command ran out of time.
- Document the setting and the stop in `docs/configuration.md`.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `run-lifecycle`: the setting, its range, and where it applies.
- `approval-policy`: the looser project value at the plan gate, and how a person answers a timeout stop.
- `verification-gates`: a timed-out verification is not judged, and timeouts are named plainly.

## Impact

- Configuration: one new optional setting. Existing files keep today's limit.
- Code: `src/schemas/config.ts`, `src/config/loosening.ts`, `src/verify/commands.ts`, `src/pipeline/`, `src/approval/`, `src/orchestrator/drive.ts`, `src/workspace/setup.ts`, `src/run/coder-report.ts`, `src/schemas/run.ts`, `src/watch/watcher.ts`, `src/cli.ts`.
- Run state: optional additions to the saved judgement record. Runs saved by earlier versions still load.
- Documentation: `docs/configuration.md`.
