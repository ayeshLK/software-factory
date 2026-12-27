# Design

## Context

- Both harness adapters fall back to 600,000 ms when a step request has no `timeoutMs`. `DriveDeps` has an optional `stepTimeoutMs` that is passed down to the build loop, triage and the publisher, but nothing sets it, and `draftPullRequestText` never uses it.
- `assets/prompts/coder.md` says to run the verification commands "yourself and fix failures. Stop when they pass." On this repository that includes a suite of 3 to 6 minutes.
- `runCommand` in `src/platform/index.ts` sends `SIGKILL` to the process group on a timeout or an abort. Agent steps, git and the verification commands all use it.

## Decisions

**The limit is a budget, `budgets.maxStepMs`.** It sits beside `maxElapsedMs`, merges the same way, and joins the `budgets` keys in `LARGER_IS_LOOSER`, which gives the plan gate line and the trace event. Unlike the call and elapsed-time budgets it does not stop the run: a step that reaches it fails, as today. `src/schemas/config.ts` exports the default as `DEFAULT_MAX_STEP_MS`.

**The upper bound is 2147483647.** Node turns a larger timer delay into 1 ms, so an oversized value would time out every step at once.

**The `stepTimeoutMs` plumbing goes away.** The build loop, triage and the publisher already receive `budgets`, so they read `budgets.maxStepMs`. This removes an unused override that could bypass the budget. The adapters keep their own fallback, which planning relies on.

**Planning keeps the fixed limit.** Planning runs before the plan gate, so a looser project value would take effect before anyone saw it.

**The guidance lives in the core layer.** No prompt file can remove it there. `CoreContext` gains an optional `stepLimitMs`; `assemble` passes it on, and the coder text falls back to `DEFAULT_MAX_STEP_MS` without it. The build loop passes `budgets.maxStepMs`, which covers task, follow-up and merge-resolution coder steps, and `prompts show` passes the resolved configuration's value. The wording:

> This step may take at most 10 minutes; the factory stops it then and the attempt fails. Run only the tests for your change, and any tests named in the feedback. Do not run the full test suite: the factory runs the verification commands itself after this step and trusts only their exit status. A quick build, typecheck or lint is fine.

This replaces the last sentence of today's coder rule ("The factory runs the verification commands itself and trusts only their exit status."). Seconds are rounded down, with a minimum of 1.

**`coder.md` keeps naming the commands.** The two sentences about running them become: "The factory runs the verification commands ({{verification_commands}}) after your step, so leave the full run to it." The variable stays in parentheses because existing tests check it there.

**The grace period is an option of `runCommand`.** `stopGraceMs` is unset by default, which keeps today's immediate `SIGKILL`. Only the calls in the two adapters that run an agent step pass it, with a shared constant of 5,000 ms; their `--version` calls do not. On a timeout with a grace period:

1. Send `SIGTERM` to the group and start the grace timer.
2. When the timer fires, send `SIGKILL` to the group.
3. When the command closes first, clear the timer and send `SIGKILL` to the group anyway, because a child that ignored `SIGTERM` and holds no output pipe would otherwise survive. An empty group is not an error.
4. An abort during the grace period sends `SIGKILL` at once. The result stays `timedOut`.

**The grace period is not configurable.** A step can therefore last up to 5 seconds past its limit.

## Risk

medium: it touches a budget, the core coder prompt and how every agent step is stopped. The default limit is unchanged, the pinned verification commands still decide whether work is accepted, and commands other than agent steps are stopped as before.

## Verification

- build: `npm run build`
- typecheck: `npm run typecheck`
- lint: `npm run lint`
- test: `npm run test`
- license: `npm run license:check`
- deps: `npm run deps:check`

## Setup

- install: `npm ci`

## Assumptions

- Whether `SIGTERM` makes Claude Code or its sandbox remove placeholder files is unproven. The tests cover the signals only, and leftover files stay a separate item.
- That coder steps no longer reach the limit in a normal run can only be confirmed by watching real runs.
- When the user file does not set the limit, a higher project value is not listed. This is the existing rule for every budget, confirmed by the user.
- Loosened settings are listed at the plan gate only. A configuration changed after approval is not listed again when the run resumes; this already holds for every budget.
- The tester and reviewer prompts do not state the limit, because every observed timeout was a coder step.
- Planning steps also get the 5-second grace period, because they use the same adapter call. Their limit does not change.
