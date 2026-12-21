# Design

## Context

See proposal.md for the motivation. `checkFinalTraceability` (`src/verify/traceability.ts`) lists test files with `listTestFiles(cwd, rules, baseCommit)`, reads their claims, and passes one claims map to `checkTraceability`, which derives unclaimed, unknown and unverified from that single map. Scoping that map to changed files (previous change) fixed stray text but dropped claims from existing tests.

## Goals / Non-Goals

**Goals:**
- Coverage may come from any test file; unknown claims are judged only where the run wrote them.
- Make reliance on existing tests visible.

**Non-Goals:**
- Preventing every cross-plan id collision.
- Changing the per-task checks, which already read only the task's changed files.
- The repair round for failed final checks (separate change).

## Decisions

1. **Two claim sets, one check.** `checkFinalTraceability` reads claims from every test file (`all`) and from the changed ones (`run`). `checkTraceability` gets an optional `judgeUnknown` map: ids not in the plan are taken from it when given, otherwise from the main map, so per-task callers are unchanged. Unclaimed and unverified use the full map. Alternative: two separate functions. Rejected: the problem text and result shape would diverge.
2. **Existing-only list.** `Traceability.existingOnly` holds required ids claimed only by files outside the run's changed set. The ship gate puts it, joined, in the `final-traceability` event data. Metadata only, no file contents.
3. **No fingerprint or approval change.** The blocked-run fingerprint from the previous change is untouched.

## Risks / Trade-offs

- An old test claiming `a/b` could satisfy a new plan's unrelated `a/b` scenario → ids are `<requirement>/<scenario>` slugs, so a collision needs the same names; the plan is human-approved and the trace lists existing-only coverage so a person can spot it.
- Claim text in unchanged files could mask an unclaimed scenario if it happens to match a plan id → same mitigation.
