# run-finishing Specification

## Purpose

Lets a person mark a done or failed run as finished, so its worktrees and local branches are removed while its history and commits are kept.

## Requirements

### Requirement: Finish command
The factory SHALL provide `finish <run>`, which lists the worktrees and branches it will remove and the approximate space it will free, and removes them only after the person confirms. `--yes` SHALL skip the question. Without a terminal and without `--yes`, it SHALL change nothing and exit with status 1.

#### Scenario: Confirmed
- **GIVEN** a done run whose pull request is merged
- **WHEN** a person runs `software-factory finish <run>` in a terminal and answers `y`
- **THEN** the output names the worktree path and branch before the question, the run is finished, and the exit status is 0

#### Scenario: Declined
- **WHEN** a person runs `software-factory finish <run>` in a terminal and answers anything but `y` or `yes`
- **THEN** the worktree, the branch and `run.json` are unchanged and the exit status is 0

#### Scenario: Yes flag
- **WHEN** `software-factory finish <run> --yes` is run without a terminal for a failed run with a clean worktree and no pull request
- **THEN** no question is asked, the run is finished and the exit status is 0

#### Scenario: No terminal and no flag
- **WHEN** `software-factory finish <run>` is run without a terminal
- **THEN** nothing is changed, the message names `--yes`, and the exit status is 1

#### Scenario: Finish listed in help
- **WHEN** a user runs `software-factory --help`
- **THEN** the `finish` command is listed with its usage and an example

### Requirement: Finishing removes worktrees and local branches
Finishing a run SHALL remove the run's worktree and local branch, and the worktree and local branch that `archive-plan` created for it. It SHALL NOT delete a remote branch, a git stash, the run's directory, or any other worktree or branch, and SHALL leave the run's state as `done` or `failed`.

#### Scenario: Run and archive worktrees removed
- **GIVEN** a done run with a worktree on `factory/<run>` and one on `factory/<run>-archive` in the folder where `archive-plan` creates it, the run's worktree path followed by `-archive`
- **WHEN** the run is finished
- **THEN** both worktrees and both local branches are gone, `git worktree list` shows neither, and the run's state is still `done`

#### Scenario: Everything else is kept
- **GIVEN** a second run, a git stash, and a remote that has the first run's branch
- **WHEN** the first run is finished
- **THEN** the second run's worktree and branch, the stash, the remote branch, and the first run's `events.jsonl` and evidence files still exist

#### Scenario: Worktree already deleted by hand
- **GIVEN** a failed run whose worktree directory was deleted from disk
- **WHEN** the run is finished
- **THEN** it succeeds, the branch is removed and `git worktree list` no longer shows the path

### Requirement: Finish record
Before removing anything, the factory SHALL save in the run's state who finished it, when, whether from the CLI or the dashboard, the pull request's final state (`merged`, `closed` or `none`), each branch's name and last commit, the run branch's commits with their subjects, and the files and lines changed. After the removal it SHALL add the removed paths, the approximate bytes freed and the completion time.

#### Scenario: Record of a merged run
- **GIVEN** a done run with two commits on its branch and a merged pull request
- **WHEN** a person finishes it from the CLI
- **THEN** `run.json` records the person, the time, the CLI as the source, `merged`, the branch and its last commit, both commits with subjects, the number of files, insertions and deletions, the removed worktree path, and a number of bytes freed greater than 0

#### Scenario: Run without a pull request
- **WHEN** a failed run that never opened a pull request is finished
- **THEN** the record's pull request state is `none` and the code host is not asked

#### Scenario: Traced as metadata
- **WHEN** a run is finished
- **THEN** its trace gains one `run.finished` event with who, the source, the pull request state, the number of branches and the bytes freed, and with no commit subject or file path

### Requirement: Commits stay reachable
Before deleting a branch, the factory SHALL create a git ref under `refs/factory/finished/` that points to the branch's last commit, and SHALL record its name with the branch. If the ref cannot be created, nothing SHALL be removed.

#### Scenario: Ref keeps unmerged work
- **GIVEN** a failed run with a commit that is on no other branch
- **WHEN** the run is finished
- **THEN** `refs/factory/finished/<run>` points to that commit, `git branch --list` does not show it, and the record names the ref

### Requirement: Refusals before anything is removed
Finishing SHALL be refused, with the reason and with nothing changed, when the run is not `done` or `failed`, when a live process holds its driver lock, when its pull request is open or its state cannot be read, or when one of its worktrees or branches is not where the factory left it.

#### Scenario: Run still in progress
- **WHEN** a person finishes a run in `building` or `awaiting_human`
- **THEN** it is refused with the run's state in the message, and the worktree, branch and `run.json` are unchanged

#### Scenario: Run in use
- **GIVEN** a done run whose driver lock is held by a live process
- **WHEN** a person finishes it
- **THEN** it is refused with a message that the run is already running, and nothing is changed

#### Scenario: Pull request open
- **GIVEN** a done run whose pull request is open
- **WHEN** a person finishes it, with or without `--yes` and `--discard`
- **THEN** it is refused with the pull request's address in the message, and nothing is changed

#### Scenario: Pull request state unreadable
- **WHEN** the code host cannot say whether the run's pull request is open
- **THEN** finishing is refused with the reason, and nothing is changed

#### Scenario: Worktree on another branch
- **GIVEN** a done run whose worktree was switched to a detached commit or another branch
- **WHEN** a person finishes it
- **THEN** it is refused with the worktree's path in the message, and nothing is changed

#### Scenario: Archive branch checked out elsewhere
- **GIVEN** a done run whose `factory/<run>-archive` branch is checked out, with no changes, in a folder other than the run's worktree path followed by `-archive`
- **WHEN** a person finishes the run, with or without `--discard`
- **THEN** it is refused with that folder in the message, and the folder, the branches, the run's worktree and `run.json` are unchanged

#### Scenario: Branch checked out elsewhere
- **GIVEN** a done run whose branch is checked out in the user's main working tree
- **WHEN** a person finishes the run
- **THEN** it is refused with that path in the message, and nothing is changed

### Requirement: Uncommitted changes are protected
Finishing SHALL be refused when one of the run's worktrees has changed or untracked files that git does not ignore. The message SHALL name the worktree and the CLI's `--discard` option, which SHALL allow the removal. Files that git ignores SHALL NOT cause a refusal.

#### Scenario: Uncommitted changes refused
- **GIVEN** a failed run whose worktree has an untracked file
- **WHEN** a person runs `software-factory finish <run> --yes`
- **THEN** it is refused, the message names the worktree and `--discard`, and the file still exists

#### Scenario: Uncommitted changes discarded
- **GIVEN** the same run
- **WHEN** a person runs `software-factory finish <run> --yes --discard`
- **THEN** the run is finished and its worktree is gone

#### Scenario: Ignored files do not block
- **GIVEN** a done run whose worktree has an ignored `node_modules` directory and no other changes
- **WHEN** the run is finished without `--discard`
- **THEN** it succeeds and the directory is gone

### Requirement: An interrupted finish can be completed
A finish that stopped after saving its record SHALL be completed by finishing the run again, keeping the first record's person, time, commits and change size. A run SHALL count as finished only when the removal has completed. Finishing a finished run again SHALL remove what `archive-plan` has left since, or say that it is already finished.

#### Scenario: Completed on the second try
- **GIVEN** a run whose finish removed the worktree but failed before it deleted the branch
- **WHEN** a person finishes the run again
- **THEN** the branch is removed, the run is finished, and the record keeps the first person, time, commits and change size

#### Scenario: Already finished
- **GIVEN** a finished run with nothing left to remove
- **WHEN** a person finishes it again
- **THEN** the output says it is already finished, the exit status is 0 and `run.json` is unchanged

#### Scenario: Plan archived after finishing
- **GIVEN** a finished run for which `archive-plan` has since created a worktree and branch
- **WHEN** a person finishes the run again
- **THEN** that worktree and branch are removed, and the record holds both branches

### Requirement: A finished run stays closed
The factory SHALL NOT start a follow-up round for a run that has a finish record, and SHALL remove the run from the watched pull requests when it is finished.

#### Scenario: Watcher drops the run
- **GIVEN** a done run that is enrolled for watching and whose pull request is merged
- **WHEN** the run is finished
- **THEN** it is no longer enrolled

#### Scenario: Follow-up refused
- **WHEN** a follow-up round is started for a finished run
- **THEN** it is refused with a message that the run is finished, and the run is unchanged

### Requirement: History still readable after finishing
`status`, `report` and `export` SHALL work for a finished run. `status` SHALL mark it as finished in the list and, for one run, SHALL show who finished it, when, the space freed and each branch's saved ref.

#### Scenario: Status of a finished run
- **WHEN** a person runs `software-factory status <run>` for a finished run
- **THEN** the output shows its state, who finished it and when, and the ref that holds its last commit, and does not suggest `reopen`

#### Scenario: Status list
- **GIVEN** a finished and an unfinished done run
- **WHEN** a person runs `software-factory status`
- **THEN** only the finished run's line contains `finished`

#### Scenario: Report and export
- **WHEN** a person runs `report <run>` and `export <run> --out <dir>` for a finished run
- **THEN** both succeed, and the exported run state includes the finish record

### Requirement: Unarchived plan warning
When a done run has a merged pull request and an OpenSpec plan that `archive-plan` has not archived, `finish` SHALL say so before asking for confirmation and SHALL NOT refuse for that reason. `archive-plan` SHALL still work after the run is finished.

#### Scenario: Warned and finished
- **GIVEN** a done run with a merged pull request and an unarchived OpenSpec plan
- **WHEN** a person runs `software-factory finish <run> --yes`
- **THEN** the output names `software-factory archive-plan <run>` and the run is finished

#### Scenario: Archive after finishing
- **GIVEN** that finished run
- **WHEN** a person runs `software-factory archive-plan <run>`
- **THEN** the archive pull request is opened

### Requirement: Finishing deletes saved work
Finishing a done or failed run, from the terminal or the dashboard, SHALL delete the run's snapshots and any tester's folder that a failed save left. The terminal preview SHALL list them before asking for confirmation. Snapshots of other runs SHALL be kept, and the snapshots folder SHALL be removed once it is empty. A finish that is refused or not confirmed SHALL delete none of them.

#### Scenario: Snapshots deleted
- **GIVEN** a failed run with two snapshots, the only ones in the repository
- **WHEN** the run is finished in the terminal
- **THEN** the preview lists both paths, both files and the snapshots folder are gone, and `status` lists no snapshot for the run

#### Scenario: Finished from the dashboard
- **GIVEN** a done run with a snapshot
- **WHEN** the run is finished with the dashboard's finish request
- **THEN** the snapshot is gone

#### Scenario: Another run's snapshot
- **GIVEN** two runs that each have a snapshot
- **WHEN** the first run is finished
- **THEN** the second run's snapshot is unchanged

#### Scenario: Finish refused or not confirmed
- **GIVEN** a failed run with a snapshot
- **WHEN** its finish is refused because the worktree has uncommitted changes, or the person answers no
- **THEN** the snapshot is unchanged and `status` still lists it

#### Scenario: Tester's folder left by a failed save
- **GIVEN** a failed run whose worktree and tester's folder were left because saving failed
- **WHEN** the run is finished with `--discard`
- **THEN** the preview lists the tester's folder, both are gone, and `status` no longer says that work was not saved
