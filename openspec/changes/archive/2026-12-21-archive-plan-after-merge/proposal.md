# Proposal

## Why

With the OpenSpec planner, a run archives its plan (moving the change into `changes/archive/` and merging its delta specs into `openspec/specs/`) before the pull request exists. If shipping then stops for a person, `approve` cannot continue: the plan is no longer where the run looks, and every section reads as missing. More fundamentally, the main specs are updated before the code that justifies them has been reviewed or merged, so a rejected or abandoned pull request still leaves the branch claiming the specs changed.

## What Changes

- A run no longer archives its plan. The pull request carries the approved plan in `openspec/changes/<change>/`, unmoved, and the plan stays loadable for the whole life of the run.
- New command `archive-plan <run>`, run by a person after merging the pull request. It checks the pull request's state, and only when it is merged it archives the plan on a fresh branch cut from the updated base branch and opens a second pull request through the same client.
- `archive-plan` works only on a run in `done` that has a recorded pull request URL. It refuses with an error when the pull request is open, closed unmerged, or its state cannot be read.
- `archive-plan` is safe to repeat: a plan that is already archived is reported, not an error. The built-in planner keeps its plan as a record, so there is nothing to archive and the command says so.
- The archive pull request goes through the same risk computation and policy table as any other pull request; whether a person is asked follows the user's policy. The factory still never merges.
- Run states are unchanged. `done` still means the first pull request is open.

## Capabilities

### New Capabilities
- `plan-archival`: archiving an approved plan after its pull request has merged, as a separate, explicitly requested step with its own pull request.

### Modified Capabilities
- `workspace-shipping`: "Pull request on ship" now says the pull request carries the plan unarchived, and the run does not archive it.
- `approval-policy`: the archive pull request is subject to the same effective-risk computation and policy table.

## Impact

- `src/orchestrator/drive.ts` (`finalizeAndShip` stops finalizing), `src/planning/*` (planner `finalize` is used only by the new command), `src/cli.ts` (new command and `status` hint), `src/workspace/git.ts` (a workspace cut from the fetched remote base), `src/workspace/ship.ts` (`PullRequestClient` gains a read-only state query).
- Docs: README command table and `docs/configuration.md`.
- The factory stays without network calls of its own: the pull request state is read through `gh`, as `gh pr create` is today.
- Out of scope: new run states, polling or watching for the merge, a CI trigger, making a rejected ship reopen work, and the verification commands for the archive branch (decided in a later run).
