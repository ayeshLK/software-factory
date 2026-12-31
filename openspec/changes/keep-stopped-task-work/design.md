## Context

A parallel task that ends without being done has its worktree reset by `abandonBuild` or the `finally` block in `src/pipeline/loop.ts`, and the tester's folder is deleted. A sequential task's work stays in the worktree until `approve` puts it in the repository's shared `git stash`, which `status` never mentions and any agent that can run git can read.

## Where uncommitted work is thrown away or set aside

| Place | Covered | Why |
|---|---|---|
| `abandonBuild`, parallel stop while both roles work (`src/pipeline/loop.ts`) | Yes | The work is lost today |
| `finally` of `runWorkItem`, any later parallel stop (`src/pipeline/loop.ts`) | Yes | The work is lost today; includes the retry limit, both budgets and unexpected errors |
| `approveRun` restarting a plan task (`src/orchestrator/drive.ts`) | Yes | Recoverable, but hidden from `status` and readable by agents; also a plain approval of a judgement or conflict stop |
| `resumeInWorkspace` after a killed process (`src/workspace/resume.ts`) | No | Not a stop; already kept in a stash |
| Follow-up round rebuilt or rejected (`src/orchestrator/drive.ts`) | No | Not a plan task; already kept in a stash |
| Follow-up base merge aborted (`src/pipeline/base-merge.ts`) | No | Not a plan task; the merge is made again from its two parents |
| Plan rejected at the gate (`src/orchestrator/drive.ts`) | No | A plan draft, not a task's work |
| Setup leftovers (`src/workspace/setup.ts`), triage writes (`src/run/triage.ts`) | No | Files no agent or command was allowed to leave |
| `revertPaths`, plan restore, verify-only reverts | No | Undoes forbidden edits while a task runs; the gates depend on it |
| `finish --discard` (`src/orchestrator/finish.ts`) | No | A person asked for the deletion; `finish` also deletes the run's snapshots |

## What is saved and what is not

- **Saved:** changed, new and deleted files compared with `HEAD`, with binary contents and modes, plus the accepted tests, also when they are still only in the tester's folder.
- **Not saved:** files git ignores, tester drafts that were never accepted, plan changes the factory reverted, and anything outside the worktree.
- **At `approve`:** the worktree as it is on disk, including edits a person made while the run waited.

## Decisions

- **A patch file in `<common git dir>/factory/snapshots/`, not a stash or ref:** a harness can be denied a folder, while every agent that can run git can read refs and stashes, and a ref could be pushed.
- **One folder outside the run directories:** a single path covers all runs, and `export` and `archive` copy only named parts of a run directory.
- **Build the tree with a throwaway index** (`GIT_INDEX_FILE`, `read-tree HEAD`, `add -A`), as `exportTree` does: the worktree and its index stay untouched if saving fails.
- **Write with `git diff --binary --full-index --no-renames --no-ext-diff --no-textconv --no-color --src-prefix=a/ --dst-prefix=b/ --output=<file>`:** user git settings cannot change the format, and bytes that are not UTF-8 do not pass through a string.
- **Check before discarding:** apply the patch to a second throwaway index at `HEAD` and compare the two trees, because a patch that does not apply is as bad as none.
- **Publish by linking a finished temporary file to its name:** linking fails when the name exists, so nothing is overwritten and no half-written file has a snapshot's name.
- **Accepted tests are laid over the coder's files in the throwaway index:** the tester's file wins as in the merge, and the worktree is not changed. The accepted bytes are used, not what a command may have left on disk.
- **Take the tester's result from its settled promise:** `build.accepted` is set only after the coder also finished, so reading only that would lose accepted tests when the coder's step hits a budget.
- **A failed save sets the same flag that keeps judged work:** otherwise the `finally` block would discard what `abandonBuild` left. It also keeps the tester's folder when that holds unmerged accepted tests.
- **Failure is recorded beside the stop reason, not in it:** the reason decides whether a budget stop can be reopened.
- **`run.snapshots` holds `{ taskId, file, commit, files, at }`** and **`run.unsavedWork` holds `{ taskId, reason, worktree, testsDir?, tests? }`:** `status` needs them, and item 18 will need the commit. A record with the same path as a new one is replaced. `unsavedWork` is cleared once the work is saved, the task is done, or the run is finished.
- **`approve` saves before it changes or records anything:** a refusal must leave the judgement or conflict open for another try. It throws `ApprovalRefusedError`, which the dashboard already answers with 409.
- **`approve` names the snapshot after the task in progress, or the first task not done:** a person's edits can be there when no task had started.
- **A tester's folder that is gone when `approve` tries again is skipped with a message:** refusing for ever would block the run over files that no longer exist.
- **Commands shown:** `less <file>`, and `git -C <worktree> apply --whitespace=nowarn <file>`. Paths are quoted for the shell. The text says that approving starts the task again without the snapshot.
- **Deny the whole folder whenever it exists, in `step()`:** every phase of the build loop goes through it. Checking for the folder and not for files also covers a snapshot that another run adds during a step.
- **Without support for denied reads, go on and record it:** stopping would block all work on that machine. The event is `{ type: "gate", gate: "snapshot-boundary", ok: true, role, data: { mode: "unavailable" } }`.
- **The planner, comment triage and publisher are not denied:** they run outside the build loop, and a resumed Codex planning chat cannot hold a read restriction.
- **`finish` deletes the run's snapshots, with no rule for how the run ended:** a person finishes a run on purpose, and one rule is easier to know than several. Keeping them for failed runs was considered and turned down by the requester.
- **`finish` deletes them after it has saved its record and before it sets `completedAt`, and clears `run.snapshots` and `run.unsavedWork`:** every refusal comes first, and a finish that stops halfway is completed by finishing again.
- **`finish` removes the snapshots folder when it is empty:** that ends the denial, and with it the sandbox for sequential steps.
- **Trace:** `{ type: "snapshot", ok, taskId, data: { files } }`, without `data` on failure. The error text goes to `run.json` and the screen only, because it can hold paths.

## Risks / Trade-offs

- Once the folder exists, sequential steps run in the harness's sandbox, in every run of the repository, and saved sessions are not resumed. A project whose commands need network or paths outside the worktree may notice. Finishing every run that has a snapshot lifts it. Documented.
- A step that started before the first snapshot of the repository was made is not denied it. Only another run going on at the same time can meet this.
- Git's object store may still hold loose copies of the same files, because the factory already stages work for review. This change protects the snapshot file and does not alter that.
- Finishing a failed run deletes what may be the only copy of its unfinished work. The terminal preview lists the files, but the dashboard's dialog does not mention them; `docs/control-plane.md` does.

## Risk

high: it changes the order in which work is saved and discarded, what `approve` does with a person's files, and how agent steps are sandboxed.

## Setup

- install: `npm ci`

## Verification

- build: `npm run build`
- typecheck: `npm run typecheck`
- lint: `npm run lint`
- test: `npm run test`
- license headers: `npm run license:check`
- dependency licenses: `npm run deps:check`

## Red check

- vitest: `npx vitest run {testFiles}`

## Assumptions

- The requester's three yes answers, with no changes asked for, confirm the brief as it was last presented.
- A killed run's stash and the follow-up stashes stay as they are, since that work is not lost and is not a stopped plan task's.
- An unexpected error that ends a parallel task counts as a stop, because its work is discarded in the same place.
- The dashboard shows no snapshot; its approve request saves one and can be refused like the terminal's.
- An agent's earlier session logs are not snapshots and are handled as today.
- Tests need no build first, as `AGENTS.md` says, so the red check has no build step.
