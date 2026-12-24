# Proposal

## Why

A run stops for good when its pull request opens, but the work does not: people, bots and other agents leave review comments, and the base branch moves and conflicts. Today no command can take a finished run back into the factory, so every one of those has to be resolved by hand.

## Requirements Brief

Confirmed by the requester in the planning conversation.

**Type:** feature.

**Outcome:** after a pull request opens, its review comments and base conflicts are resolved without a person driving each round.

**The watcher**
- A person starts `software-factory watch` once. It covers enrolled runs in all of their repositories.
- Runs are enrolled by default when their pull request opens. Configuration can turn this off or tune it. If the watcher is not running, the factory reminds the person.
- It checks periodically without model calls and drops a run once its pull request is merged or closed.

**When a pull request needs work**
1. The watcher waits for comments to settle (10 minutes), then moves the run from `done` to `building` with the comments as context. It works on one run at a time.
2. It brings in commits people pushed, then merges the base if there is a conflict. It never force-pushes.
3. The factory cleans each comment. A read-only security filter, run by the reviewer role, marks each one: fix, decline with a reason, or needs a person. Only fixes reach the coder, as a short restated request. Suspicious comments are never acted on; they are declined and flagged. If the filter fails or is unclear, the comment goes to a person.
4. The coder-reviewer loop makes the fixes. Behaviour changes get a failing test first; for others, such as renames, the existing tests must pass.
5. The final checks and the risk policy apply, based on that round's changes only. `auto` pushes; otherwise the run waits for `approve`, with a note on the pull request.
6. The factory pushes, replies to each comment from the person's GitHub account, and returns the run to `done`. Reviewers resolve their own threads.

**Limits**
- Three rounds per pull request by default, then it hands over to a person. Each round gets a fresh budget.
- It never merges, and agents never change the approved plan.
- Anyone's comments count by default. Configuration can restrict this to people with write access and GitHub App bots.

**Not in this version:** approval by pull request comment, automatic plan archiving, fixing failing CI, starting at login, running in the cloud, runs whose pull request opened before this feature, and sandboxing agents and test commands (recommended as the next change).

## What Changes

- New `watch [--once]` command: one watcher per user that follows runs across repositories.
- A run enrols itself when its pull request opens, unless `followUp.enabled` is false.
- A finished run with an open pull request can go through a follow-up round: sync, resolve base conflicts, filter comments, fix, check, push, reply.
- A new read-only reviewer phase, triage, filters comments before the coder starts.
- `approve`, `reject`, `status` and `archive-plan` understand a run that is in a follow-up round.
- New `followUp` configuration section, compared for loosening like the other limits.

## Capabilities

### New Capabilities
- `pr-watcher`: enrolling runs and watching their pull requests across repositories.
- `pr-follow-up`: the bounded round that turns review comments and base conflicts into checked, pushed changes and replies.

### Modified Capabilities

None. `done` and `failed` stay terminal for `resume`, and the existing requirements on shipping, approval and archiving hold as written. The new behavior is added in the two new capabilities.

## Impact

- **Code:** new `src/watch/` and `src/follow-up/`; changes to `src/pipeline/task.ts` (shared build loop), `src/orchestrator/drive.ts`, `src/orchestrator/archive-plan.ts`, `src/approval/ship-gate.ts`, `src/workspace/ship.ts`, `src/workspace/git.ts`, `src/schemas/run.ts`, `src/schemas/config.ts`, `src/config/loosening.ts`, `src/prompts/` and `src/cli.ts`.
- **GitHub:** more use of the existing `gh` login: reading comments and mergeability, reading a commenter's permission, posting replies.
- **Files:** a small watch directory under the user's factory home.
- **Dependencies:** none added.
