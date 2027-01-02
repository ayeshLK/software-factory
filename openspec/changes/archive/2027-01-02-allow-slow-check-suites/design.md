# Design

## Context

- `runCommands` in `src/verify/commands.ts` falls back to 600,000 ms. An optional `verifyTimeoutMs` is passed down from `CliEnv` and `DriveDeps` to every caller, but nothing sets it, not even a test.
- A failed task verification goes to `judgeFailure` in `src/pipeline/loop.ts`, which can only answer "unsure" for a timeout. `stopKeepingWork` then saves the task's state in a `judgement` record with a fingerprint of the worktree.
- `approve --fault` carries on from that record. A plain `approve` drops it, saves the work in a snapshot and starts the task again.

## Decisions

### The setting

- **The limit is the budget `budgets.maxCommandMs`**, because it then sits beside `maxStepMs`, merges the same way, and gets the plan gate line and trace event by joining the `budgets` keys in `LARGER_IS_LOOSER`.
- **Its range is that of `maxStepMs`**, because Node turns a timer delay above 2147483647 into 1 ms.
- **`src/schemas/config.ts` exports the default as `DEFAULT_MAX_COMMAND_MS`**, and `runCommands` uses it as its fallback, so the number is written once.
- **The unused `verifyTimeoutMs` goes away from `CliEnv`, `DriveDeps`, the watcher and `WorkItemInput`**, because an override beside the budget could bypass it. Code that has `budgets` or the configuration reads `maxCommandMs` from it; `shipGate` keeps its optional `verifyTimeoutMs` input, which `drive.ts` fills from the configuration.
- **The limit is not saved with the run**, so that a raised value applies as soon as the run is continued.
- **Commands are still stopped with `SIGKILL` at once**, because only the limit changes, not how a command ends.

### Naming a timeout

- **`CommandResult` gains an optional `limitMs`, set by `runCommands`**, so the text that names a timeout needs nothing but the result.
- **`src/verify/commands.ts` exports `timedOutText(result)`**, which gives `<name> timed out after <limit> ms (budgets.maxCommandMs sets the limit)`, so every stop uses the same words. Without a `limitMs` it gives `<name> timed out`.
- **The setup reason is `the setup command ` followed by that text**, which keeps the start of today's reason.
- **The text holds only the command's name and the limit**, so it is safe for the trace and the run's reason.

### The stop

- **"Only timed out" means at least one command failed and every failed one has `timedOut`**, whatever the claim check or the test-file check says, because those problems are found again once the checks finish.
- **The stop comes before the judge, the tester retry of a round with no coder, and the stop after a person's `test` answer**, because none of them can act on a timeout.
- **A base merge is left out**, because its work is undone whenever it stops and cannot be kept.
- **Protected tests are put back before the state is saved**, because a command killed midway may have rewritten one, and the repeated check has no coder step whose checks would notice.
- **The stop uses the `judgement` record with `fault: "unsure"` and a new optional `timedOut: true`**, because the saved state, the fingerprint and `--fault` then work unchanged. `unsure` never counts as an overruled judge.
- **No `judge` gate event is written for it**, because no judge ran.
- **The trial of corrected tests before the coder is ignored when it only timed out**, because the verification that follows in the same attempt makes the same check and stops. This costs one more run of the checks.
- **Messages for this stop are built where today's are**, in `stopKeepingWork` and `showRunState`. `showSavedWork` must not print "Approving starts the task again" for it.

### Approving

- **A plain approval of an unchanged timeout stop saves the answer `recheck`**, a new value beside `code`, `test` and `both`, because everything that protects answered work (no stash, state restored) already depends on an answer being there. It is saved by `approveRun`, so the dashboard gets it too.
- **No `judge-answer` event is written for `recheck`**, because nobody named a fault.
- **On `recheck` the loop restores the saved state and goes straight to the pinned commands**, as it does when a person keeps the design in a conflict.
- **Retries are renewed like for every approval**, and the repeated check starts an attempt of its own.
- **A changed worktree falls back to today's plain approval**, because edits made while the run waited were never checked against the protected tests. An error that stopped there would leave only rejection as a way out.

### What may be set aside

- Only the uncommitted work in the worktree recorded in the run's own state (`workspace.path`) is set aside, and only when its fingerprint differs from the one saved at the stop. Nothing else is removed, and committed work is never touched.
- A plan task's work is first saved as a snapshot under `factory/snapshots/<run>/` in the common git directory; `status <run>` prints the command that applies it. A follow-up round's work goes to a git stash, as today; `git stash list` shows it.
- When the snapshot cannot be written, the approval is refused and nothing changes.

## Risk

medium: it changes how runs stop and continue and how long commands may run, but the default limit, the pinned commands and every human approval stay as they are.

## Verification

- build: `npm run build`
- typecheck: `npm run typecheck`
- lint: `npm run lint`
- test-1: `npm run test -- --shard=1/2`
- test-2: `npm run test -- --shard=2/2`
- license: `npm run license:check`
- deps: `npm run deps:check`

## Setup

- install: `npm ci`

## Red check

- test: `npx vitest run {testFiles}`

## Assumptions

- The user confirmed the name `budgets.maxCommandMs`, the restart on a changed worktree, and the plain wording at the other stops.
- When the user file does not set the limit, a higher project value is not listed. This is the existing rule for every budget.
- Loosened settings are listed at the plan gate only. A value raised after approval is not listed again, as for every budget.
- A command that hangs after a test failed looks like a timeout. The person sees its output in the evidence and can answer `--fault code`.
- In a task without a declared interface, a red check command that times out still counts as a failing test, as today.
- A run killed during the repeated check is resumed as any interrupted attempt is: its work is stashed and the task starts again.
- With an unchanged worktree, a plain approval no longer starts the task again at this stop. The user was told and accepted this.
- Commands are still not held to `maxElapsedMs`, so a high limit can make a run exceed it before the next agent step notices.
