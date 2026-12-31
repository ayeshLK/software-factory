# work-snapshots Specification

## Purpose

Keep the uncommitted work of a plan task that stops, so that a person can read it and get it back, without letting any later agent see it.

## Requirements

### Requirement: A snapshot holds a task's uncommitted work
A snapshot SHALL be one patch file that turns the worktree's last commit into the task's uncommitted work: changed, new and deleted files, with binary contents and executable modes exact. Files that git ignores SHALL be left out. Saving SHALL change neither the worktree nor its index, and SHALL create no git ref or stash. With nothing uncommitted, no snapshot SHALL be made.

#### Scenario: Every kind of change
- **GIVEN** a worktree with a changed file, a new file, a deleted file, a new binary file and a file made executable
- **WHEN** a snapshot is saved and applied to a clean checkout of the same commit
- **THEN** the checkout has exactly the same files, contents and modes

#### Scenario: Text that is not UTF-8
- **GIVEN** a changed text file with bytes that are not valid UTF-8
- **WHEN** a snapshot is saved and applied to a clean checkout of the same commit
- **THEN** the file's bytes are identical

#### Scenario: Ignored files
- **GIVEN** a new file that `.gitignore` matches
- **WHEN** a snapshot is saved
- **THEN** the patch does not mention the file

#### Scenario: Worktree left alone
- **GIVEN** a worktree with staged and unstaged changes
- **WHEN** a snapshot is saved
- **THEN** `git status --porcelain` reads the same as before, and `git stash list` and the repository's refs are unchanged

#### Scenario: Nothing to save
- **WHEN** a snapshot is asked for in a clean worktree
- **THEN** no file is written and no snapshot is recorded

### Requirement: Snapshots are numbered local files
Snapshots SHALL be kept at `factory/snapshots/<run>/<task>-<n>.patch` in the repository's common git directory, readable and writable by their owner only. `<n>` SHALL start at 1 and be one above the highest number the folder holds for the task. An existing snapshot SHALL NOT be overwritten.

#### Scenario: Second stop of a task
- **GIVEN** a task whose first stop saved `<task>-1.patch`
- **WHEN** the task is approved and stops again with other work
- **THEN** the new work is in `<task>-2.patch` and `<task>-1.patch` is unchanged

#### Scenario: Owner only
- **WHEN** a snapshot is saved
- **THEN** the file's mode is 0600 and its run folder's mode is 0700

### Requirement: Work is saved before a stop discards it
When a task built in parallel ends without being done and its work is not kept in place, the factory SHALL save a snapshot before it restores the worktree. The snapshot SHALL hold the coder's files and every test accepted so far, as it was accepted, including accepted tests not yet merged; where both wrote a path, the test SHALL win. Tester files that were not accepted SHALL be left out.

#### Scenario: Retry limit after the merge
- **GIVEN** a parallel task whose tests were merged and whose reviewer rejects every attempt
- **WHEN** the retry limit is reached
- **THEN** the snapshot holds the coder's files and the accepted tests, and the worktree is clean at its last commit

#### Scenario: Budget stop
- **WHEN** a parallel task with uncommitted work stops on the call budget or the time budget
- **THEN** a snapshot of the work is saved and the worktree is clean

#### Scenario: Accepted tests not merged yet
- **GIVEN** a parallel task whose tests were accepted while the coder still worked
- **WHEN** the coder's step ends on the time budget
- **THEN** the snapshot holds the coder's files and the accepted tests

#### Scenario: Tests never accepted
- **GIVEN** a parallel task whose tests are returned until the retry limit is reached
- **WHEN** the task stops
- **THEN** the snapshot holds the coder's files, if there are any, and none of the tester's

#### Scenario: Judgement and conflict stops
- **WHEN** a parallel task stops for a judgement or a conflict with the design
- **THEN** its work stays in the worktree as before and no snapshot is made at the stop

### Requirement: Work that cannot be saved is not discarded
Before discarding anything, the factory SHALL check that the saved patch reproduces the work. When saving or this check fails, the factory SHALL leave the worktree as it is and, when accepted tests are not merged yet, the tester's folder too. The stop message and `status <run>` SHALL say that the work was not saved, why, and where the files are. The run SHALL stop for the same reason as it would have.

#### Scenario: Save fails at the retry limit
- **GIVEN** a snapshots folder that cannot be written
- **WHEN** a parallel task reaches its retry limit
- **THEN** the run waits for a person with the retry limit as its reason, the coder's files and the accepted tests are still in the worktree, and the stop message and `status` name the worktree and the failure

#### Scenario: Save fails with tests not merged
- **GIVEN** a snapshots folder that cannot be written, and tests accepted while the coder still worked
- **WHEN** the task stops on the time budget
- **THEN** the worktree and the tester's folder are both left, and the stop message and `status` name both

#### Scenario: Patch does not reproduce the work
- **WHEN** the written patch does not give back the same files
- **THEN** saving fails, and no file is left at a snapshot's name

### Requirement: Approving saves the work it sets aside
When a person approves a stop and a plan task starts again, the factory SHALL save the worktree's uncommitted changes as a snapshot of that task, say where it is, and start the task from the last commit with a clean worktree. It SHALL NOT add a git stash. When saving fails, the approval SHALL be refused with the reason, and the run, its worktree and any open judgement or conflict SHALL stay as they were.

#### Scenario: Sequential task approved
- **GIVEN** a task without an interface that stopped at its retry limit with its work in the worktree
- **WHEN** the run is approved
- **THEN** the work is in a snapshot, the output names it, `git stash list` is empty, and the task starts from a clean worktree

#### Scenario: Approval refused
- **GIVEN** the same stop and a snapshots folder that cannot be written
- **WHEN** the run is approved from the terminal or the dashboard
- **THEN** the approval is refused with the reason, no approval is recorded, the run still waits for a person, and the files are still in the worktree

#### Scenario: Earlier save failed
- **GIVEN** a parallel task that stopped with its worktree and tester's folder left because saving failed
- **WHEN** the folder can be written again and the run is approved
- **THEN** one snapshot holds the coder's files and the accepted tests, the tester's folder is removed, and `status` no longer says that work was not saved

#### Scenario: Killed run resumed
- **WHEN** a run whose process was killed during a sequential task is resumed
- **THEN** the unfinished work is stashed as before and no snapshot is made

### Requirement: The person is told where the work is
`software-factory status <run>` SHALL list every snapshot of the run with its task, path, the commit it applies to, a command that shows it and a command that gets it back. The stop message SHALL list the same for tasks that are not done, before it says how to approve or reject. A snapshot whose file is gone SHALL be listed as missing, without commands.

#### Scenario: Stop message
- **WHEN** a run stops for a person and a snapshot was saved
- **THEN** the message shows the snapshot's path, commit and both commands above the line that names `approve` and `reject`

#### Scenario: Failed run
- **WHEN** a run fails on a budget and a snapshot was saved
- **THEN** both the final message and `status` show the snapshot

#### Scenario: Commands work
- **GIVEN** a snapshot in a repository whose path has a space
- **WHEN** the command that gets the work back is run in a shell as printed
- **THEN** the run's worktree holds the saved work

#### Scenario: File deleted by a person
- **GIVEN** a run whose snapshot file was deleted
- **WHEN** `status` is run
- **THEN** it succeeds and says that the file is missing

### Requirement: Agents are kept from snapshots
Once the repository's snapshots folder exists, every coder, tester and reviewer step in the build loop, of any run and any phase, SHALL start with reads of the whole folder denied, beside any other denied path. Such a step SHALL start a new session. When its harness cannot deny reads, the step SHALL run without the denial, and the trace SHALL record this once per task for each role. No agent input SHALL name a snapshot.

#### Scenario: Retry after a stop
- **GIVEN** a run with a snapshot
- **WHEN** its task is approved and built again
- **THEN** each coder, tester and reviewer step is denied the snapshots folder, and none of their inputs names it

#### Scenario: Another run
- **GIVEN** a snapshot of one run
- **WHEN** a sequential task of another run in the repository is built
- **THEN** each of its steps is denied the snapshots folder

#### Scenario: Session not resumed
- **GIVEN** `retrySession` set to `resume` for the coder and an existing snapshots folder
- **WHEN** the coder retries
- **THEN** the step starts a new session with the denial

#### Scenario: Harness cannot deny reads
- **GIVEN** a snapshots folder and a harness that cannot deny reads
- **WHEN** a sequential task is built
- **THEN** its steps run without the denial, and the trace has one `snapshot-boundary` gate event for each role

#### Scenario: No snapshots
- **WHEN** a sequential task is built in a repository without a snapshots folder
- **THEN** its steps have no denied path

### Requirement: Snapshots stay local and out of the trace
A snapshot SHALL NOT be pushed, merged, or copied by `export` or `archive`. The trace SHALL record each attempt to save one with the task, the outcome and the number of files only.

#### Scenario: Trace holds counts
- **WHEN** a snapshot is saved or saving fails
- **THEN** the trace has a `snapshot` event with the task, whether it worked and the file count when it did, and holds no path, error text or file content

#### Scenario: Export and archive
- **GIVEN** a failed run with a snapshot
- **WHEN** the run is exported and archived
- **THEN** neither copy has the snapshot's file or its contents under another name
