# Design

## Context

See proposal.md for the motivation. In `runTask` (`src/pipeline/task.ts`) the reviewer's VERIFY step writes tests; the changed test files are kept in an `acceptance` map (path to content) and protected: after the coder's step any change is restored. The coder's role may write anything except the plan, but its core prompt limits it to new test files; a changed existing test is not protected unless it is in `acceptance`. `parsePlanDir` drops `## REMOVED Requirements`, and `planContext` builds the requirement and scenario text shown to every role. Step output reaches the pipeline as `StepResult.output`.

## Goals / Non-Goals

**Goals:**
- Someone independent of the coder always decides whether an old test is obsolete.
- The factory notices a miss and routes it to that someone instead of looping.

**Non-Goals:**
- Detecting superseded tests by parsing test output (framework-agnostic by design).
- Letting the coder edit or delete any test.
- A second reviewer step on every attempt.

## Decisions

1. **The plan keeps removals.** `parseSpec` also collects `### Requirement:` blocks under `## REMOVED Requirements` with their `**Reason**:` text into `plan.removed` (`{ name, reason }[]`, default empty). `planContext` appends a "REQUIREMENTS THIS PLAN REMOVES" section only when there are some. The plan hash is over files, so it does not change.
2. **Core rules, not role prompt files.** The rules go in the core layer so no prompt file can remove them. Reviewer VERIFY: tests that check removed or changed behavior are yours to update or delete; remove claims of ids that are not in the plan; do not weaken tests for behavior the plan keeps. Coder: you may not edit existing tests; if a failing test you did not write checks removed or changed behavior, add a line `SUPERSEDED: <path>` to your reply and leave it alone.
3. **Nomination protocol.** After a coder step that passes the plan and privilege checks, the pipeline reads `SUPERSEDED: <path>` lines from its output (at most five). A path counts only if it is an existing, tracked test file (`isTestFile`) that is not already in `acceptance`. If any count, one reviewer step runs with a `PHASE: SUPERSEDE` prompt naming them and the removed requirements, with the VERIFY privileges (tests only). Its changes are checked like the VERIFY step's (non-test changes reverted), added to `acceptance`, and the attempt goes on to the pinned commands. The reviewer may leave them unchanged. Alternative: let the coder delete the test. Rejected: the coder would be judging its own work.
4. **Deletions are protected.** `acceptance` stores `string | null` (null = deleted). The tamper check treats "exists again" and "content differs" as tampering and restores by deleting or rewriting. The coder prompt lists only existing protected files.
5. **The coder's edits to existing tests are enforced.** Today only the acceptance tests are restored, and "new files only" is a prompt instruction. The pipeline now also restores any test file that exists in `HEAD` and is not in `acceptance`, if the coder changed or deleted it, and fails the attempt with feedback that names the files and says to nominate them. New test files, even uncommitted ones from an earlier attempt, are allowed. This tightens current behavior: a task that needs an old test adapted now goes through the nomination step.
6. **Budget and trace.** The step goes through `step()`, so it counts as a call and is recorded. A `supersede` gate event records the nominated and changed paths (paths only).

## Risks / Trade-offs

- A coder could nominate a test to get rid of it → the reviewer decides, may decline, and the retire is recorded in the trace and shown in the diff the reviewer later reviews.
- The reviewer may delete a test that still matters → the prompt says not to weaken tests for behavior the plan keeps, and the final traceability check still needs every plan scenario claimed.
- The new restriction could stop a legitimate coder edit to an old test → the feedback tells the coder the way out, and the reviewer round resolves it within the same attempt budget.
- A coder that does not use the marker still loops → the rule is in the core prompt, and the verification feedback names the failing test, so a person sees it at escalation.
