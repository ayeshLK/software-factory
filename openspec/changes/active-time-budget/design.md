# Design

## Context

See proposal.md for the motivation. `evaluateBudgets` (`src/run/budgets.ts`) computes `now - createdAt` and compares it with `budgets.maxElapsedMs`. Every state change goes through the pure `transition` (`src/run/state.ts`); `awaiting_human` and `awaiting_plan_approval` are the states where nothing runs until a person acts. Runs are stored as JSON validated by `RunSchema`.

## Goals / Non-Goals

**Goals:**
- A person's waiting never consumes the budget.
- Old run files keep working.

**Non-Goals:**
- Excluding time spent in an interactive planning chat: the `planning` state does not tell chat time from planner time, so it still counts.
- Letting a person renew an exhausted budget or reopen a run stopped by one (separate change).
- A separate budget for waiting.

## Decisions

1. **Two optional fields on the run**: `waitedMs` (integer, default 0) and `waitingSince` (ISO time, present only while waiting). `transition` sets `waitingSince` when entering a waiting state and, when leaving one, adds `now - (waitingSince ?? updatedAt)` to `waitedMs` and clears `waitingSince`. Alternative: derive waiting from trace events. Rejected: the trace is not the run's source of truth and may be redacted or missing.
2. **Fallback for legacy runs.** A run that entered waiting before these fields existed has no `waitingSince`, so its last `updatedAt` stands in for the time it started waiting. `updatedAt` can be later than the true start if the run was saved while waiting, so the fallback can only under-count waiting, never over-count it.
3. **One helper.** `workedMs(run, now)` returns `now - createdAt - waitedMs - (waiting now ? now - waitingSince : 0)`, never below zero. `evaluateBudgets` uses it, and the message reads `time budget exhausted (<worked>ms of working time > <limit>ms)`.
4. **Default 4 hours.** The previous default left about eight minutes of headroom for a seven-task run. Configured values are unchanged, and the "loosened configuration" comparison between project and user files compares configured numbers, so it is unaffected.
5. **`rejectRun` is not touched.** It ends the run directly and the waiting figure no longer matters.

## Risks / Trade-offs

- A person who leaves a run waiting for days and then approves it gets a full allowance again → intended; the budget bounds working time.
- A higher default means a runaway run may work longer before stopping → the call budget (60 by default) is the tighter bound in practice and is unchanged.
- Planning chat time still counts → noted as a non-goal; revisit if chats run long.
