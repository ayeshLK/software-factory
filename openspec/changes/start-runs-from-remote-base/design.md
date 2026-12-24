# Design

## Context

`createWorkspace` in `src/workspace/git.ts` already takes `fromRemote`: it fetches `origin <base>` and starts from `origin/<base>`, otherwise it prefers the local branch. Only the plan-archive flow passes it, because that flow must see the merged pull request. `startRun` does not, so `run` starts from whatever the local branch holds. See proposal.md for why that is a problem.

The run's workspace already stores `baseCommit` and `baseBranch`, and ship, risk, pull request text and traceability read `baseCommit`, so a fresher base improves all of them without further change. `ship` already assumes the remote is named `origin`.

## Goals / Non-Goals

**Goals**
- A run whose `origin` is reachable always starts from the remote's tip.
- Starting a run never hangs on the network or waits for input.

**Non-Goals**
- Updating the user's local branches, or any other repository state outside the run's worktree and branch.
- Keeping a long-running run current. That would be a separate change, for example bringing the base into the branch before the final checks.
- Changing the archive flow. It needs the remote tip and keeps failing if it cannot read it.

## Decisions

**Resolve the base in one place.** A helper in `src/workspace/git.ts` returns the commit to start from and how it was found (`origin` or local), plus the number of local commits left out and a fixed reason when it fell back (`no-remote`, `unreachable`, or `missing` when `origin` is readable but has no such branch yet; the last two are announced alike). `createWorkspace` uses it for `run`; the `fromRemote` path used by the archive flow keeps its current strict behaviour. Alternative: make `fromRemote` the default and let it fall back. Rejected, because it would make the archive flow fall back to a stale base silently.

**Fetch only the base branch, with a time limit and no prompting.** `git fetch -q origin <base>` runs with a fixed 30 second limit and `GIT_TERMINAL_PROMPT=0`; when `GIT_SSH_COMMAND` is unset it is set to `ssh -o BatchMode=yes`, so a passphrase or host prompt fails fast instead of waiting. A failure or timeout is not an error: the run starts from the local branch and says so. Alternative: a configurable timeout. Rejected for now; there is no evidence yet that a fixed limit is wrong.

**Fetching only updates the remote-tracking ref.** It does not move any local branch or the checked-out branch, which keeps the existing promise that the user's working tree, index and branches are not touched.

**Local commits are left out, loudly.** When the local base has commits that `origin/<base>` lacks, they are counted with `git rev-list --count origin/<base>..<base>` and reported. The pull request targets the remote branch, so including them would make it contain work the run did not do. Alternative: refuse to start. Rejected; it blocks people who commit locally on purpose.

**One trace event, `run.base`,** written when the run starts, with `source`, `commit`, `leftOut` and, when it fell back, `reason`. Commit ids and fixed words only, so the trace stays metadata.

## Risks / Trade-offs

- **Start-up gains a network call.** Normally about a second; bounded at 30 seconds when the network is bad. Offline use works, with one line of output.
- **A fallback can still start from a stale base.** It is announced and recorded, so the person sees it, but it is not prevented.
- **Existing end-to-end tests use repositories with a bare remote.** Their local and remote branches match, so the result is unchanged, but the fixtures need checking when the change is applied.
- **`origin/<base>` can be ahead of what a person expects.** That is the point, but a run now includes work merged since the last pull. The pull request shows only the run's own commits.

## Open Questions

None.
