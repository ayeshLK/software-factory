# plan-archival Specification

## Purpose

Defines how an approved plan is archived once its pull request has merged, as a separate and explicitly requested step with its own pull request, so the main specs change only after the code they describe has landed.

## Requirements

### Requirement: Archive only after the pull request has merged
The factory SHALL provide a command that archives a run's plan, and SHALL run it only for a run in the done state that has a recorded pull request, and only when that pull request is merged.

#### Scenario: Pull request is merged
- **WHEN** a person runs the command on a done run whose pull request is merged
- **THEN** the plan is archived and a second pull request is opened

#### Scenario: Pull request is still open
- **WHEN** the command is run and the pull request is open
- **THEN** the factory reports an error naming the state, and nothing is archived

#### Scenario: Pull request was closed without merging
- **WHEN** the command is run and the pull request was closed unmerged
- **THEN** the factory reports an error saying so, and nothing is archived

#### Scenario: State cannot be read
- **WHEN** the pull request's state cannot be determined
- **THEN** the factory reports an error and archives nothing

#### Scenario: Run not eligible
- **WHEN** the run is not in the done state, or has no recorded pull request
- **THEN** the factory refuses and says why

### Requirement: Archive on a fresh branch from the updated base
The factory SHALL perform the archive on a new branch and worktree cut from the base branch as fetched from the remote, and SHALL NOT reuse the run's original branch.

#### Scenario: Original pull request was squash-merged
- **WHEN** the original pull request was squash-merged
- **THEN** the archive branch contains the merged work and none of the original run commits

### Requirement: Archive pull request is opened, never merged
The factory SHALL open a pull request containing the archive without asking anyone to approve it, and SHALL NOT merge it.

#### Scenario: Archive succeeds
- **WHEN** the plan has been archived on the new branch
- **THEN** a pull request is opened without an approval request and left for a person to merge

### Requirement: Repeatable and planner-aware
The command SHALL report, without error, when the plan is already archived, and SHALL report that there is nothing to archive when the planner keeps its plan as a record.

#### Scenario: Already archived
- **WHEN** the change is no longer active on the base branch and an archived copy exists
- **THEN** the factory reports that the plan is already archived and changes nothing

#### Scenario: Built-in planner
- **WHEN** the run used the built-in planner
- **THEN** the factory reports there is nothing to archive and exits successfully
