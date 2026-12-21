# workspace-shipping Specification

## Purpose

Defines how a run's work is isolated and delivered in git, so every run is reviewable as ordinary branches, commits and a pull request.

## Requirements

### Requirement: Isolated worktree per run
The factory SHALL perform each run in its own git worktree on its own branch and SHALL NOT modify the user's current working tree.

#### Scenario: Run starts
- **WHEN** a run starts in a git repository
- **THEN** a worktree and branch dedicated to that run are created

#### Scenario: Dirty main working tree
- **WHEN** the user's working tree has uncommitted changes
- **THEN** the run does not touch them

#### Scenario: Not a git repository
- **WHEN** a run is started outside a git repository
- **THEN** the factory reports that a repository is required

### Requirement: Project base branch
The factory SHALL start each run from the tip of the project's base branch and target that branch with the pull request, determined from the explicit setting, else the remote's default branch, else a local main or master, regardless of which branch is checked out.

#### Scenario: Feature branch checked out
- **WHEN** a run starts while an unrelated feature branch is checked out
- **THEN** the run's branch starts from the base branch and the pull request contains none of the feature branch's commits

#### Scenario: Non-main default branch
- **WHEN** the remote's default branch is not main
- **THEN** that branch is used as the base

#### Scenario: Explicit setting
- **WHEN** the configuration names a base branch
- **THEN** that branch is used, and a nonexistent one is rejected before the run starts

### Requirement: Commit per task
The factory SHALL create one commit for each task that completes its gates, with a message that references the task.

#### Scenario: Task completes
- **WHEN** a task passes all gates
- **THEN** its changes are committed on the run branch

#### Scenario: Task fails
- **WHEN** a task is abandoned after retries
- **THEN** its uncommitted changes are not included in any commit

### Requirement: Pull request on ship
When all tasks are done and the approval policy has been satisfied, the factory SHALL push the branch and open a pull request that summarizes the plan, the verification results and the effective risk, and the pull request SHALL carry the approved plan unarchived.

#### Scenario: Ship succeeds
- **WHEN** the run reaches shipping with all tasks done
- **THEN** a pull request exists with the plan summary, verification results and risk

#### Scenario: No remote
- **WHEN** the repository has no remote
- **THEN** the factory leaves the branch in place and reports that no pull request could be opened

#### Scenario: Plan stays in place
- **WHEN** the run ships
- **THEN** the approved plan is still under the active changes directory, no delta spec has been merged into the main specs, and shipping stopped for a person can be continued

### Requirement: Resume maps to the worktree
Resuming a run SHALL reuse the run's worktree and branch.

#### Scenario: Resume
- **WHEN** a run is resumed
- **THEN** work continues in the same worktree and branch
