# Design

## Context

`createWorkspace` adds a worktree and a `factory/<run>` branch per run, and `archivePlan` adds a second pair named `<run>-archive`. Only `archivePlan` ever removes one, when it fails before pushing. Run state, trace and evidence live in `.git/factory/runs/<run>` and are small. `reopen` and follow-up rounds reuse the run's worktree. `archivePlan` does not: it needs only the repository, the change name and the base branch.

## Goals / Non-Goals

**Goals:** a safe, explicit way to free a run's disk space, from the CLI and the dashboard, without losing its history or its commits.

**Non-Goals:** automatic or bulk cleanup; deleting remote branches, run directories, stashes or tester folders; a restore command; finishing runs that are not done or failed.

## Decisions

### D1. A record on the run, not a new state
`RunSchema` gains an optional `finished` object:

```ts
finished?: {
  by: string; via: "cli" | "dashboard"; at: string;      // when the person asked
  pullRequest: "merged" | "closed" | "none";
  branches: { name: string; commit: string; ref: string }[];
  commits: { sha: string; subject: string }[];           // run branch, baseCommit..tip, oldest first
  diff: { files: number; insertions: number; deletions: number };
  removed: string[];                                     // worktree paths
  freedBytes: number;
  completedAt?: string;                                  // set only once the removal is complete
}
```

A run is **finished** when `finished.completedAt` is set. `reopen` and follow-up rounds refuse as soon as `finished` exists, because an interrupted finish may already have removed the worktree. `state` stays `done` or `failed`, so reports still show how the run ended.

Alternative: a `finished` state. Rejected: it hides the outcome and adds a column and transitions everywhere.

### D2. One module does the work
`src/orchestrator/finish.ts`, used by both the CLI and the server:

```ts
class FinishRefusedError extends Error {}
type FinishDeps = Pick<DriveDeps, "repo" | "home" | "store" | "prClient" | "clock">;
interface FinishPreview {
  worktrees: { path: string; bytes: number; dirty: boolean }[];
  branches: string[];
  freedBytes: number;
  alreadyFinished: boolean;   // finished, and nothing is left to remove
  planNotArchived: boolean;
}
inspectFinish(deps, runId, options?: { discard?: boolean }): Promise<FinishPreview>
finishRun(deps, runId, options: { by: string; via: "cli" | "dashboard"; discard?: boolean }): Promise<{ run: Run; alreadyFinished: boolean }>
```

Both throw `FinishRefusedError` for a refusal. `inspectFinish` changes nothing. `finishRun` takes the driver lock with `acquireRunLock(store, runId, via)` (a held lock throws the existing `RunBusyError`), and repeats every check under it, so an answer given to an old preview cannot remove something new. Git commands run in the run's recorded `workspace.repo`, so `finish` also works when started inside the worktree it removes.

### D3. What belongs to a run
Only these are candidates: the recorded `workspace.path` and `workspace.branch`, the branch `<workspace.branch>-archive`, and the archive worktree at `<workspace.path>-archive`, which is where `archive-plan` creates it. Worktrees are looked up in `git worktree list --porcelain`. A path that git does not list is never deleted. A run without a workspace has nothing to remove and is finished normally.

It is refused when the run's worktree is not on its branch, since a detached commit could be lost, or when the run's branch is checked out in any other worktree. It is also refused when the archive branch is checked out anywhere but `<workspace.path>-archive`. A matching branch name does not show that the factory made a folder, so such a checkout is refused even when it is clean, and with `--discard`. The message names the folder. Paths are compared after resolving symbolic links.

### D4. Order
1. Check the state, then look for what is left. If the run is finished and nothing is left, stop: already finished.
2. Check the pull request with `prClient.state(url, workspace.repo)`, only when the run has a URL; the `PullRequestClient` interface does not change. Then read the worktrees and branches, after that call, and check them and their uncommitted changes (`git status --porcelain`, which omits ignored files). A branch that no longer points to the commit saved by an unfinished finish is refused.
3. Create the refs with `git update-ref`: `refs/factory/finished/<run>` and `refs/factory/finished/<run>-archive`. They cannot collide with the existing `refs/factory/<run>/round-<n>`. A saved ref is never moved. An archive branch recreated after a completed finish gets its own ref, `refs/factory/finished/<run>-archive-<short commit>`.
4. Save the record without `completedAt`, and remove the run's watcher enrolment with `removeEnrolment`.
5. For each worktree, add its path and size to the record, then run `git worktree remove`, with `--force` only under `--discard`, and save. Then delete each branch only if it still points to the saved commit (`git update-ref -d <ref> <commit>`), and remove its configuration section.
6. Append the `run.finished` event unless the trace already has one, then set `completedAt` and save. An interruption between the two therefore neither loses nor repeats the event.

Without `--discard`, git itself refuses to remove a worktree that gained changes after the check in step 2. It also refuses one with submodules; the finish then stops, and `--discard` completes it. `git branch -d` cannot be used, because squash merges leave the branch unmerged in git's eyes.

On a repeated finish the first record's `by`, `via`, `at`, `commits` and `diff` are kept. Branches are merged by name, and paths and bytes are added.

Space is the sum of file sizes under the worktree without following symbolic links, so it is approximate.

### D5. Hidden refs
A commit id alone would not be enough, because git eventually deletes unreachable commits, and removing a worktree also removes its reflog. A ref keeps the commits, stays out of `git branch`, and lets a person restore them with `git branch <name> <ref>`. `docs/control-plane.md` documents that command.

### D6. CLI
`finish <run> [--yes] [--discard]`, with both flags accepted only for this command. It does not read the configuration. It prints the preview (paths, branches, approximate size, the unarchived-plan warning, and which worktrees lose uncommitted changes under `--discard`) and asks one `[y/N]` question on `env.stdin`. `ApprovalChannel` is not used, because it is for plan and ship approvals. A refusal exits with status 1.

The unarchived-plan condition is the one `status` uses today, in `describe`; share it rather than copy it. For the CLI it also requires a merged pull request.

### D7. Dashboard
`startControlPlane` takes an optional `finish: (runId: string, name: string) => Promise<Run>`, injected like `launch`, so the server needs no home directory or pull request client. `serve` passes one built on `finishRun`, and passes `env.prClient` when tests set it. Without it, the endpoint answers 501. The endpoint reuses the token, origin, content type, body and name checks of the decision endpoints. `FinishRefusedError` and `RunBusyError` become 409.

`summarizeRun` gains `finishedAt`, taken from `finished.completedAt` and undefined otherwise.

In `boardLogic`:
- `groupRuns` sorts finished runs last.
- `cardActions(run)` also returns `finish`.
- `finishWarning(run, events)` returns the unarchived-plan text or an empty string.

The existing decision dialog is reused with an explanatory paragraph. For Finish, it loads the run's detail and events to compute the warning. If that request fails, the dialog still works without the warning. The confirm button is disabled while the request runs, as today.

Finished cards get `data-finished` and a `Finished` chip. They use `--muted` for text and `--surface` as background with a dashed border, not reduced opacity, so contrast stays at least 4.5:1.

## Risks / Trade-offs

- **Deleting is irreversible for uncommitted and ignored files.** Uncommitted changes need `--discard`. Ignored files, such as `node_modules` or a local `.env` in the worktree, are deleted without a separate question.
- **Refs keep objects in the repository.** They are compressed and small next to a worktree with dependencies.
- **A closed pull request can be reopened on the host after finishing.** The factory will not follow it up; the refs and the remote branch still hold the work.
- **Failed runs often have uncommitted work,** so the dashboard will refuse some of them and point to the CLI. That is intended.

## Risk

high: it deletes worktrees and local branches, and adds an endpoint that does so. The checks, the driver lock, the saved refs and the explicit confirmation limit the damage.

## Verification

- build: `npm run build`
- typecheck: `npm run typecheck`
- lint: `npm run lint`
- test: `npm run test`
- license: `npm run license:check`
- deps: `npm run deps:check`
- specs: `openspec validate --specs --strict`

## Setup

- install: `npm ci`

## Assumptions

- Runs stuck in `planning` or `building` cannot be finished until they reach done or failed.
- Hidden refs are kept for every deleted branch, merged or not, and nothing prunes them.
- An open `archive-plan` pull request does not block finishing: its branch is already pushed, and its last commit is kept in a ref.
- Files that git ignores in a worktree can be deleted without asking.
- Finishing needs access to the code host when the run has a pull request, because an unreadable state is refused.
- Declining the question is a normal outcome, so it exits with status 0.
- The dashboard shows the finish record only as the grey `Finished` card; `status <run>` shows its details.
- Branches are deleted for every finished run, including failed ones and those with a closed pull request, as the user asked.
