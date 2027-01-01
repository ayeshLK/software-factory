# Tasks

## 1. Command time limit

- [ ] 1.1 Add `budgets.maxCommandMs`, use it for every run of a pinned command, list a looser project value, remove the unused `verifyTimeoutMs` plumbing as the design says, and describe the setting in `docs/configuration.md` (budgets section, less-strict section, and the setup section's words on the time limit). Verified by tests that resolve configurations and run commands of a few seconds under short limits. Not in this task: a limit per command, a command-line flag, a change to `maxStepMs` or `maxElapsedMs`, or new wording for timeouts. (interface: src/schemas/config.ts exports DEFAULT_MAX_COMMAND_MS) (covers: command-time-limit-setting, pinned-commands-follow-the-command-time-limit, a-looser-command-time-limit-is-visible)
  - [tester] Set the limit through the project configuration file, and keep every command and limit to a few seconds at most.
  - [tester] For the red check, use stub adapters whose `canDenyRead` answers true, so that the task is built in parallel.
  - [tester] For the final checks, use a command that is fast while the tasks are built and slow afterwards, for example one that counts its own runs in a file outside the worktree.
- [ ] 1.2 Name the command, the limit and the setting wherever a timed-out command stops a run outside a task's verification: setup, red check, verification-only task, final checks of a run and of a follow-up round. Verified by tests that read the stop reason in each place. Not in this task: any change to what the run does at these stops, or to the text given to agents. (interface: src/verify/commands.ts exports timedOutText, runCommands) (covers: a-command-that-ran-out-of-time-is-named-plainly)
  - [tester] `test/setup-command.test.ts` expects the exact reason `the setup command install timed out`; this task supersedes it, so update that assertion.

## 2. Timeout stop

- [ ] 2.1 Stop for a person without a judge when a task's or follow-up build's verification failed only by running out of time, keep the work and the protected tests, and show the reason and the answering commands in the stop message and `status`. Verified by tests that run the build loop with a command slower than a short limit. Not in this task: what a plain approval does, which task 2.2 changes, and any change to base merges. (covers: a-verification-that-only-timed-out-stops-for-a-person, a-failed-check-is-judged-before-it-is-sent-on)
  - [coder] The stop messages already describe the approval that task 2.2 builds.
  - [tester] Count the judge, coder and tester steps of the stub adapters to show which steps ran.
- [ ] 2.2 Make a plain approval of a timeout stop run the checks again on the kept work with the current limit, keep `--fault` working there, set changed work aside as the design says, and describe the stop and its answers in `docs/configuration.md` (the sections on failed checks and on where a stopped task's work is) and in the `approve` help text. Verified by tests that stop a run on a timeout, change the limit in the configuration file and approve. Not in this task: new approve flags, new dashboard controls, or recovery of a run killed during the repeated check. (covers: approving-a-timeout-stop-runs-the-checks-again, a-fault-can-be-named-at-a-timeout-stop, work-changed-during-a-timeout-stop-is-set-aside-not-checked)
  - [tester] For the dashboard scenario, post to the approve endpoint with a launch stub, then run `resume --no-prompt` yourself.
