# Design

## Context

See proposal.md for the motivation. `parseTasks` (`src/planning/tasks.ts`) reads `(depends: ...)` from the end of a task line; `PlanTaskSchema` carries `id`, `description` and `dependsOn`. `runTask` (`src/pipeline/task.ts`) always runs reviewer verify, red gate, coder, green gate and review, then ticks the task through `markTaskDone` and `commitTask`. The ship gate already runs the pinned commands and the full traceability check on the final branch.

## Goals / Non-Goals

**Goals:**
- A task that changes nothing can be in a plan without making the run impossible to finish.
- Planners stop producing such tasks by default.

**Non-Goals:**
- Rescuing runs whose approved plan already has such a task (hash-protected).
- A repair round for failed final checks (separate change).
- Detecting verification-only tasks automatically from their wording.

## Decisions

1. **Explicit marker, not detection.** `(verify-only)` at the end of the line, in either order with `(depends: ...)`. Guessing from words like "run npm run ci" would misfire on real work and cannot be reviewed. The marker is visible in `tasks.md`, which a person approves.
2. **Schema.** `PlanTaskSchema` gets `verifyOnly: z.boolean().default(false)`, set by `buildPlan` from the parsed task. Existing plans parse unchanged.
3. **Pipeline branch.** `runTask` handles `task.verifyOnly` before the loop: run the pinned commands with the same timeout, record a `verification` gate, then on success tick, commit and complete exactly like an ordinary task (with `attempts: 1`); on failure escalate immediately with the failure output as evidence. No call budget is consumed and no retry. Alternative: let the loop run with agents skipped. Rejected because the retry accounting and red gate would still apply.
4. **No bypass of tests.** The marker only controls how the task itself is judged. The final traceability check still requires every plan scenario to be claimed, so work hidden behind the marker is caught there.
5. **Guidance.** The core `PLAN_CONTRACT` and the OpenSpec planner prompt say: do not add a final task that only runs the project's checks; the factory runs the pinned commands before shipping; mark a task `(verify-only)` only if it changes nothing. The OpenSpec tasks instruction that suggests a final integration group is not changed; the factory prompt overrides it for the factory's planner.
6. **Plan gate.** The task list in the plan summary appends `  [verify-only]` to marked tasks.

## Risks / Trade-offs

- A planner marks real work `(verify-only)` → the work is not done, so scenarios stay unclaimed and the final check blocks; the plan gate also shows the mark.
- The prompt guidance is advisory → the marker makes the remaining cases safe instead of stuck.
- Runs already stuck on such a task stay stuck → documented; they need a new plan.
