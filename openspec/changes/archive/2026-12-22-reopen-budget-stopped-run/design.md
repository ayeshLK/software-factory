# Design

## Context

Only `step()` in `src/pipeline/task.ts` stops a run on a budget: it logs a `stopped` event with `data.reason` set to the breach message and saves `stopOnBreach(...)`, which moves the run to `failed` with the same message as `run.reason`. Other ways to `failed` have other reasons: `rejectRun` ("rejected by a person: ..."), the plan-tamper stop ("an agent modified the approved plan ..."), and the planning and ship paths. `failed` has no outgoing transitions in `src/run/state.ts`. Budgets are evaluated by `evaluateBudgets` from `run.calls` and `workedMs(run, now)`.

## Goals / Non-Goals

**Goals:**
- A person can continue a run that stopped only because of a limit.
- Nothing but a budget stop can be reopened.

**Non-Goals:**
- Reopening rejected runs, plan tampering or failures with other causes.
- Changing the configured budgets (they stay in the config files).
- Skipping the person: reopening only makes the run approvable.

## Decisions

1. **Identify a budget stop from two facts.** The run is `failed`, its `reason` matches `^(agent call|time) budget exhausted \(`, and the trace holds a `stopped` event whose `data.reason` equals it. Either fact alone could be forged by a different failure's text or a stray event; together they only arise from `stopOnBreach`. The kind (`calls` or `time`) comes from the prefix.
2. **Reopen is its own function, not a table transition.** `failed` stays terminal in the transition table, so no ordinary code path can leave it. A new `reopen` in `src/run/reopen.ts` builds the new run record directly: `state: "awaiting_human"`, `resumeTo: "building"`, `reason: "reopened after the <kind> budget stopped it"`, and it is the only code that does so. A person then runs `approve`, which already renews task retries, stashes interrupted work and drives.
3. **Renew by baselines, keep the totals.** The run gains `callsBaseline` and `workedBaselineMs` (default 0). `evaluateBudgets` compares `run.calls - callsBaseline` and `workedMs(...) - workedBaselineMs` with the limits. Reopening sets `callsBaseline = run.calls` and the working-time baseline to the time worked when the run stopped. Resetting `calls` itself was rejected: the report and the trace use the totals.
4. **The gap is not work.** The time between the stop (`updatedAt` of the failed run) and the reopening is added to `waitedMs`, and the wait for the approval then starts at the reopening (`waitingSince`), as for any `awaiting_human` run.
5. **Guards and messages.** Each refusal names why: not failed; a person rejected it; an agent changed the plan; failed for another reason (with that reason). No refusal changes the run.
6. **Trace.** A `run.reopened` event with `data: { budget: "calls" | "time" }`. No reason text beyond the kind.
7. **CLI.** `reopen <run>` prints that the run is reopened with a fresh budget and that `approve <run>` continues it. `status` on a failed run stopped by a budget adds the hint to `reopen`. The README command table lists the command.

## Risks / Trade-offs

- A person can reopen again and again, defeating the budget as a runaway guard → each reopening is an explicit, traced decision, and a run still cannot go beyond its budgets unattended. A limit that is too low for a project is better raised in the config.
- A run reopened after its configuration changed uses the new limits → intended: the person can raise them first, and the baselines are relative so it works either way.
- Old runs have no baselines → they default to 0, so their behavior is unchanged until reopened.
