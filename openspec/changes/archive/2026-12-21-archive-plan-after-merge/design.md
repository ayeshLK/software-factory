# Design

## Context

See proposal.md for the motivation. Today `finalizeAndShip` (`src/orchestrator/drive.ts`) calls the planner's `finalize` (OpenSpec: `openspec archive <change> -y`) and commits before the ship gate. The run states, `PullRequestClient` (create only), and `createWorkspace` (starts from the local base branch) are as described in the specs. The built-in planner's `finalize` is a no-op. A run is `done` once its pull request is opened, and `done` is terminal.

## Goals / Non-Goals

**Goals:**
- The run never moves the plan, so plan loading works for the whole run.
- Archiving happens only after the code pull request is merged, in its own pull request.
- Run states and the run schema stay unchanged.

**Non-Goals:**
- A new run state or sub-state for merged or archived.
- Polling for the merge, or a CI trigger.
- Reworking after a rejected ship.
- Settling whether pinned commands run on the archive branch.

## Decisions

1. **Explicit command, `archive-plan <run>`.** The factory cannot observe a merge a person makes, so a person asks for the step. Alternatives: polling (adds a long-lived process, against the explicit-states goal) and a merge-triggered CI job (needs write credentials on a trigger the repository's rules restrict). The name avoids the existing `archive <run>`, which keeps a redacted copy of a trace.
2. **No stored merge state.** The command checks the pull request when it runs, via a read-only `state` method on `PullRequestClient` backed by `gh pr view <url> --json state`. Anything other than `MERGED` is an error that names the state. A stored flag would be a cache of someone else's decision.
3. **Eligibility.** The run is `done` and has `pullRequestUrl`. A run with no remote has no pull request to wait for and is refused.
4. **Fresh branch from the fetched base.** `git fetch` the base, then create the worktree and branch `factory/<run>-archive` from `origin/<base>` (a start-ref option on workspace creation). The original branch is not reused, because the squash merge makes it diverge. The old worktree may have been pruned.
5. **Idempotent.** If the change is absent from the active changes directory and an archived copy exists, report "already archived" and stop. If neither exists, report that the change is not on the base branch.
6. **Planner-aware.** The archive uses the planner's `finalize`; the built-in planner's no-op reports "nothing to archive".
7. **Policy.** The archive pull request goes through the existing risk computation and policy table. No exception is added. The opening step is shared with the ship gate where possible, but the plan-traceability check does not apply (there is no new code).
8. **Trace.** The command appends an event with the archive pull request URL. The trace stays metadata only.
9. **`status` hint.** A `done` run whose plan is not yet archived shows a one-line hint. The hint is derived from the trace and does not call the network.
10. **No fallback load path.** The run never moves the plan, so plan loading is unchanged.

## Risks / Trade-offs

- A person forgets to run the command → merged changes stay listed as active; the `status` hint keeps it visible.
- `gh` is missing or not signed in → the command errors with the cause and archives nothing.
- A run that archived under the old flow, stopped, and is still pending → it is not repaired by this change; the change dir can be copied back by hand.
- Opening a pull request without running pinned commands on the archive branch → accepted for now; revisit in a later run.

## Migration Plan

None for stored data, since no run state or schema changes. Runs created before this change that already archived are not affected by the new command (they report "already archived" if the base has the archive).
