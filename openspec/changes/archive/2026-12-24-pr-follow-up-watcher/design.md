# Design

## Context

See proposal.md for motivation. What shapes the approach:

- `done` has no outgoing transitions (`src/run/state.ts`). `reopen` (`src/run/reopen.ts`) is the precedent for leaving a terminal state through one dedicated function.
- Runs live in each repository's `.git/factory/runs`; nothing lists them across repositories. `factoryHome()` is the per-user directory.
- `runTask` (`src/pipeline/task.ts`) holds the whole coder-reviewer loop but is tied to a plan task: scenario claims, ticking `tasks.md`, one commit per task. It runs the pinned commands before the reviewer sees the diff.
- `shipGate` runs the final checks, computes risk from `baseCommit..HEAD`, asks the channel and creates the pull request.
- `PullRequestClient` can only create a pull request and read its state, through `gh`.
- A Claude coder has unrestricted `Bash` and the pinned commands run unsandboxed, though secret environment variables are withheld. A Claude `read-only` step has only Read, Glob and Grep.

## Goals / Non-Goals

**Goals:**
- One implementation of the build loop, used by plan tasks and follow-up rounds.
- Every stage of a round can be interrupted and continued without repeating a push or a reply.
- Untrusted text reaches as few agents as possible, and nothing an agent writes is posted publicly.

**Non-Goals:**
- Sandboxing. It affects every run and is its own change.
- Changing how a plan task is built, verified or shipped.

## Decisions

1. **A user-level watch list, one file per run.** `<factoryHome>/watch/runs/<hash>.json` holds `{ repo, runId }` and nothing else; run state stays in the run. Separate files avoid concurrent rewrites of a shared list. Scanning known repositories was rejected: there is no list of them.
2. **One foreground watcher.** `watch` is handled before the CLI looks for a repository, as `serve` parses its own options, and works from any directory. It ticks every minute, checks each run at its own repository's interval, and prints the enrolled runs when it starts. `watcher.lock` holds a pid and a heartbeat; it is stale when the process is gone or the heartbeat is over two minutes old. Starting automatically was rejected for this version: the requester asked for an explicit start.
3. **A per-run lock.** `drive.lock` in the run directory, with the same staleness rule, is taken by the watcher, `approve`, `resume` and `reject`.
4. **Entering a round is one dedicated function.** `startFollowUp` in `src/run/follow-up.ts` moves done to building and sets the budget baselines as `reopenRun` does; the time spent done counts as waiting. The transition table keeps `done` terminal. The run returns through building, shipping, done; ending a waiting round (merged, closed or rejected) is a second dedicated function in the same file.
5. **Round state on the run.** An optional `followUp` in `RunSchema` holds the rounds used, handled comment ids, last pushed commit, open items for a person, and `active` with the round's stage (`sync`, `merge`, `triage`, `build`, `ship`, `reply`), start commit, conflict files and decisions. Each stage is saved before the next starts, and each reply is recorded as it is posted. To cover a stop between posting and recording, replies carry a hidden marker with the comment id and are looked up before posting. Cleaned comment text and filter answers are stored under `follow-up/` in the run directory, not in `run.json` or the trace.
6. **`drive` branches on `followUp.active`.** In building and shipping it runs the round's stages instead of tasks, so `resume` and `approve` work through the existing path.
7. **Shared build loop.** The loop in `runTask` is extracted so that the work item supplies its prompts, whether tests are written first, whether scenario claims are required, and what happens on success. Plan tasks keep today's behavior, and the existing pipeline tests must pass unchanged. A round is one work item covering all accepted requests, with one commit whose message is fixed text. Its tests need not claim scenarios, but a claim of an unknown id still fails.
8. **Request kinds.** The filter labels each accepted request `behavior`, `test` or `other`. The reviewer's test phase runs if any is `behavior` or `test`; the must-fail check applies if any is `behavior`. With only `test` requests the coder is skipped and the change goes to the commands and the review.
9. **Plan tampering in a round** restores the plan and waits for a person, instead of failing the run as it does for a plan task: the pull request is already open.
10. **Sync by fetch and merge.** The last pushed commit must be an ancestor of the remote branch, otherwise the branch was rewritten. New remote commits are fast-forwarded or merged; a conflict there goes to a person. Before pushing, the factory fetches again and, if the remote moved, brings it in and repeats the final checks.
11. **Merge the base, do not rebase.** This avoids a force-push and keeps comments attached to their lines. The merge happens only when the host reports a conflict. A failed attempt aborts the merge and starts it again, so a half-merged tree is never repaired in place. After a merge, `workspace.baseCommit` becomes the merged base commit, so diffs against it still show only the run's work.
12. **The filter is `reviewer.triage`.** A new prompt key with a core rule that states the JSON format, a prompt asset, and `read-only` privilege. It gets the plan, and the cleaned threads as delimited data. Each answer has a decision, a reason code and, for fixes, a restated request of at most 1000 characters. At most 20 comments go into one round; the rest wait for the next.
13. **Reason codes, not free text, in replies.** A read-only agent can still read files outside the worktree, so publishing its words would let a hostile comment leak them. Replies are factory text per code (`already-done`, `incorrect`, `out-of-scope`, `preference`, `suspicious`). The filter's explanation stays local and is shown by `status`.
14. **Risk of a round** uses the paths and lines changed after the round's sync, without what the base merge brought in, plus the conflict files compared with the base. Retries and concerns are the round's own. The planner's declared risk is not applied again, as for `archive-plan`: a person already approved the original change.
15. **The watcher never prompts.** The ship step takes a "defer" option: when people are needed it saves `awaiting_human` with `resumeTo: "shipping"` and posts the note. `approve` in a terminal runs the checks again and asks as usual.
16. **Host access** extends `PullRequestClient` with reading follow-up facts (state, mergeability, threads, reviews, comments), reading a login's permission, and posting a reply. All use `gh`, page through results, and pass text as arguments or input, never through a shell. Merging stays impossible.
17. **Own posts** are recognised by the marker together with the `gh` login, so another account cannot hide a comment by copying the marker.
18. **`archive-plan`** first settles a run that waits in a follow-up round: if the pull request is merged, the run returns to done and archiving goes on. This keeps archiving possible when no watcher is running.
19. **Reject** keeps unpushed commits at `refs/factory/<run>/round-<n>`, resets the branch to the last pushed commit, and removes the run from the list.

## Risks / Trade-offs

- A stranger's comment can lead to code that runs on the user's machine → cleaning, the filter, restated requests and the reviewer reduce this but cannot remove it, because the filter is a model and the commands run before the review. The documentation says so and points to the `trusted` setting. A sandbox is the recommended next change.
- Strangers can cause agent calls on a public repository → the settle time, 20 comments per round, the round limit and the round budget bound the cost.
- Refactoring `runTask` could change how plan tasks run → it is a task of its own, with the existing pipeline tests as the guard.
- Factory replies are terse → accepted, to avoid publishing agent text.
- Replies come from the user's own GitHub account → each says it was written by software-factory.

## Migration Plan

The new run and configuration fields are optional, so existing runs load unchanged. Runs whose pull request is already open are not enrolled. To roll back, set `followUp.enabled` to false or stop the watcher.

## Risk

high: it runs agents and pushes to open pull requests unattended, takes in untrusted text from the internet, and changes the run state model and the shared build loop.

## Verification

- build: `npm run build`
- typecheck: `npm run typecheck`
- lint: `npm run lint`
- test: `npm run test`
- license: `npm run license:check`
- deps: `npm run deps:check`

## Assumptions

- GitHub is the only host, reached through the user's existing `gh` login, and the user's machine is on.
- The watcher checks every five minutes by default.
- Comments that need no action, such as praise or status reports, get no reply; the brief did not mention them. Questions that ask for no change are left for a person.
- A comment is handled once. Editing it later does not reopen it; a new reply in its thread counts as a new comment.
- Every round that calls an agent counts towards the round limit, even when the filter finds nothing to do.
- A comment left for a person does not hold up the other comments in the round.
- The pull request's title and description are not updated by follow-up rounds.
- Decline reasons are short fixed texts, not explanations written by the agent, for the safety reason in decision 13.
- Rejecting a waiting round returns the run to done, because its pull request is still open.
