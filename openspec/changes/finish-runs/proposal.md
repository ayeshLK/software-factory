# Proposal

## Why

Every run gets its own git worktree and branch, and nothing removes them when the run ends. On this repository 25 worktrees hold 2.4 GB, while the run history worth keeping is 3.2 MB. The factory cannot safely guess when a worktree is no longer needed, because follow-up rounds and `reopen` reuse it, so a person needs a way to say that a run is finished.

## Requirements Brief

Confirmed by the user on 2026-12-25.

**Type:** improvement

**Outcome:** a person can mark a done or failed run as finished, which frees its disk space and keeps its history.

**Behaviour**

1. **CLI:** `software-factory finish <run>` shows what it will remove and asks for confirmation. `--yes` skips the question.
2. **Dashboard:** unfinished Done and Failed cards get a **Finish** button with a confirmation dialog.
3. **Order:** it first saves the metadata and a hidden git ref for each branch. It then removes the run's worktree and local branch, plus any `-archive` ones. If it is interrupted, running it again completes the cleanup. The metadata is: who, when and from where; branch names and last commits; commit list and change size; the pull request's final state; paths removed and space freed.
4. **It refuses when** the run is active or not done or failed; its pull request is open or its state cannot be read; or a worktree has uncommitted changes. Only the CLI can override the last one, with `--discard`.
5. **Afterwards** the run cannot be reopened or get follow-up rounds, and the watcher drops it. `status`, `report` and `export` still work.
6. **Board:** finished runs stay in their Done or Failed column, greyed out, labelled "Finished" and below the unfinished ones. They have no Finish button, but their details can still be opened.
7. **Unarchived plan:** it warns but does not block.

**Not included:** automatic or bulk cleanup, deleting remote branches, deleting run history or git stashes, and a restore command.

**Assumption:** runs stuck in `planning` or `building` cannot be finished until they reach done or failed.

## What Changes

- A new `finish <run> [--yes] [--discard]` command.
- A new `POST /api/runs/<run>/finish` endpoint, and a Finish button and dialog on Done and Failed cards.
- Run state gains an optional record of the finish. The run's state stays `done` or `failed`.
- Finished runs refuse `reopen` and follow-up rounds.
- The board shows finished cards in grey, labelled, below the others in their column.

## Capabilities

### New Capabilities

- `run-finishing`: marking a done or failed run as finished, what is recorded, what is removed, and when it is refused.

### Modified Capabilities

- `control-plane`: the finish endpoint and button, finished cards, and their order.
- `run-lifecycle`: a finished run cannot be reopened.

## Impact

- **Code:** a new `src/orchestrator/finish.ts`; changes to `src/schemas/run.ts`, `src/run/reopen.ts`, `src/run/follow-up.ts`, `src/trace/events.ts`, `src/cli.ts` and `src/control-plane/`.
- **Data:** deletes worktrees and local branches when a person asks for it. Commits stay reachable through `refs/factory/finished/`. Existing `run.json` files stay valid.
- **Docs:** `README.md` and `docs/control-plane.md`.
- **Dependencies:** none.
