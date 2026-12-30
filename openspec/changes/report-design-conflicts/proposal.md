# Proposal

## Title

Let the coder contest reviews against the design

## Why

In an earlier run the reviewer asked for a change that `design.md` ruled out. The coder complied and the wrong code was approved, because it had no way to say that the design said otherwise. The reviewer now gets the design, but it can still ask for something that contradicts it, and nobody is told.

## What Changes

- The coder can leave the code and reply `CONFLICT: design.md, "<line>"` when a review comment contradicts the approved design. The factory checks that the line is there.
- The reviewer reconsiders once per report, with the line quoted. If it withdraws, the run goes on. If it insists, the run stops for a person and keeps the work.
- `approve --keep-design` drops the contested request for good on that task. `approve --take-review` has the coder make the change.
- The pull request lists each reported conflict and how it ended, including departures from the design.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `verification-gates`: the coder's report, the reconsideration, and what a settled conflict means for later steps.
- `approval-policy`: how a person settles a conflict, the pull request's list, and what stays out of the trace.
- `role-execution`: what the coder and the reviewer are told.

## Impact

- `src/pipeline` (loop, prompts, a new `conflict.ts`), `src/prompts/core.ts`, `assets/prompts`, `src/schemas/run.ts`, `src/orchestrator/drive.ts`, `src/cli.ts`, `src/run/coder-report.ts`, `src/approval/ship-gate.ts`, `src/workspace/ship.ts`, and the documentation.
- Two new flags on `approve`. The new run-record fields are optional, so stored runs still load.
- No new dependency. An accepted report replaces that attempt's review, so it adds no reviewer call by itself.

## Requirements Brief

Confirmed by the user on 2026-12-29.

**Type:** feature.

**Outcome:** a review request that contradicts the approved design no longer gets built just because the coder has no way to object. The reviewer reconsiders once, then a person decides.

**Expected behaviour**

1. **Reporting:** when answering review comments, the coder can leave the code unchanged and reply `CONFLICT: design.md, "<line>"`. The quote must match a whole line of `design.md`, ignoring surrounding spaces and the list marker. If it doesn't match, or the coder changed code, the report is ignored and the attempt continues as today.
2. **Reconsidering:** once the checks pass, the reviewer reviews the work again with the line quoted. It says whether it withdraws or insists, and lists the contested request separately from any other changes. If it withdraws, the run goes on and any other changes go to the coder. If it insists, or its reply is unusable, the run stops, shows the design line and the request, and keeps the work.
3. **`approve --keep-design`:** drops only the contested request; other changes still go to the coder. If the coder reports a conflict on the same line again in that task, the factory drops the request without stopping.
4. **`approve --take-review`:** the coder makes the change. Later reviews of that task are told the departure and the accepted request, so they don't reject it. The pull request records the departure.
5. **Other answers:** `reject` works as today. Plain `approve`, including from the dashboard, restarts the task from its last commit.
6. **Refused answers:** both new flags are refused if the run didn't stop on a conflict or its worktree changed while it waited. `--fault` is refused at a conflict stop.
7. **Pull request:** lists every reported conflict that matched a design line and how it ended: withdrawn, design kept, review taken or task restarted.
8. **Limits:** the coder still can't change locked tests or the plan. The quoted line and request never enter the run trace.

**Out of scope:** answering a conflict from the dashboard, follow-up rounds, amending the plan, showing the reviewer its earlier comments, and parsing any free text beyond the `CONFLICT` line.

**Assumptions**

- The person's decision still applies if the task is restarted later.
- A departure doesn't raise the pull request's risk level.
- The dashboard may show the line and request as part of the stop reason, as it does for other stops.
