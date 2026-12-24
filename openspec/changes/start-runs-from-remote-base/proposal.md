# Proposal

## Why

A run starts from the local copy of the base branch, and nothing keeps that copy current. Pull requests are merged on GitHub, so a local `master` that nobody pulled falls behind. Run `20261224003833-73e0` started on Dec 24 from a local `master` seven commits behind `origin/master`, so its branch lacked #52 to #57 and its pull request conflicted in eight files. Earlier runs were hit the same way. The spec already says a run starts "from the tip of the project's base branch"; a stale local branch is not that tip. The plan-archive flow already starts from the fetched remote branch for this reason, and `run` does not.

## What Changes

- When the repository has an `origin` remote, a run starts from `origin/<base>` as fetched at the start of the run, whatever the local branch of the same name holds. This covers a local base that is behind, ahead or diverged.
- The local base branch and the checked-out branch are never changed.
- When local commits on the base branch are not on `origin/<base>`, the run still starts from the remote tip and says how many local commits are left out.
- With no `origin` remote the run starts from the local branch, as today.
- When `origin` cannot be reached, or the fetch exceeds a fixed time limit, the run starts from the local branch and says that the base may be behind. The fetch never prompts, so it cannot hang waiting for input.
- The trace records the base commit and whether it came from `origin` or the local branch (a commit id and fixed words, no text).

Out of scope: bringing a run up to date when the base branch moves during the run, the plan-archive flow (it already uses the remote tip and must have it), and any change to the local branch.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `workspace-shipping`: the project base branch requirement now says which tip a run starts from when a remote exists, what happens when it cannot be read, and what is recorded.

## Impact

- `src/workspace/git.ts` (resolving the base and fetching it with a time limit), `src/orchestrator/drive.ts` (start of a run: message and trace event), tests for a repository whose remote is ahead of its clone, `docs/configuration.md` (the "Base branch" section).
- No schema change: the base commit is already stored on the run's workspace.
- Safety is unchanged: the factory still never merges, approves or touches the user's branches. Starting from the remote tip means a run no longer carries unpushed local commits into its pull request.
- Existing repositories without a remote, and offline use, behave as before apart from one line of output when `origin` exists but is unreachable.
