## Title

Save a stopped task's work before discarding it

## Why

A task built in parallel that stops at the retry limit, or on the time or call budget, has its worktree reset and its files lost. One run threw away work with 1,399 of 1,400 tests passing; another lost 8 files that had passed all 7 checks. The only way back was to recover the files by hand from session logs or git's object store, and the person had to decide on the stop without seeing the code.

## Requirements Brief

Request type: improvement. Confirmed by the requester on 2026-12-30.

- **Outcome:** a stopped plan task's uncommitted work can always be recovered.
- **Saved:** changed, new and deleted files compared with the last commit, including binary files and file modes, and the tests accepted so far, also those not yet merged into the worktree.
- **Not saved:** files git ignores, tester drafts that never passed their checks, and changes to the approved plan that the factory reverted.
- **When:** before a parallel task's work is discarded at a stop, and before `approve` restarts a stopped task (in place of today's `git stash`).
- **Format:** one patch file per stop in `.git/factory/snapshots/<run>/`, checked to reproduce the work before anything is discarded. A later stop never overwrites an earlier one.
- **Afterwards:** the worktree is restored as today, so a retry starts clean.
- **Messages:** the stop message and `status <run>` give the path, the commit it applies to, a command that shows it and one that gets it back, before the approve and reject choices.
- **Save fails:** nothing is discarded; the message and `status` say where the files are and why. `approve` tries again and is refused if it fails again.
- **Finish:** deletes the run's snapshots, for done and failed runs, from the terminal and the dashboard. The terminal preview lists them first. (Changed by the requester while reviewing the plan: finishing is a deliberate act, so no special cases.)
- **Agents:** the snapshots folder is denied to every coder, tester and reviewer step in the repository. Where the harness cannot deny reads, work goes on and the trace records it. The planner, comment triage and publisher are not denied.
- **Private:** never pushed or merged, not in `export` or `archive`, and no file contents in the run trace.
- **Out of scope:** accepting saved work or sending it to review (item 18), saved review comments across a killed resume, which stops keep their work in place (judgement and conflict stops), and the dashboard.

## What Changes

- A stopped parallel task's work is saved as a patch before the worktree is reset. If that fails, nothing is reset.
- `approve` saves a snapshot in place of a `git stash` entry when it restarts a plan task, and is refused when it cannot.
- The stop message and `status <run>` list snapshots, or say where unsaved work was left.
- Coder, tester and reviewer steps are denied the snapshots folder once it exists. Sequential steps then run in the harness's sandbox, and `retrySession: resume` starts a fresh session.
- `finish` deletes the run's snapshots, after listing them in its preview.

## Impact

- Specs: new `work-snapshots`; changed `verification-gates` and `approval-policy`; added to `run-finishing`.
- Code: new `src/workspace/snapshot.ts`; `src/pipeline/loop.ts`, `src/orchestrator/drive.ts`, `src/run/coder-report.ts`, `src/schemas/run.ts`, `src/orchestrator/finish.ts`, `src/cli.ts`.
- Docs: `docs/configuration.md`, `docs/control-plane.md`.
- No new dependencies. Runs saved by earlier versions still load.
