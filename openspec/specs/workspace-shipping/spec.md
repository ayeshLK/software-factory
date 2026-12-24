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
The factory SHALL start each run from the tip of the project's base branch and target that branch with the pull request, determined from the explicit setting, else the remote's default branch, else a local main or master, regardless of which branch is checked out. When the repository has an `origin` remote the tip is `origin/<base>` fetched at the start of the run, whatever the local branch holds; the local branch is never changed. Otherwise it is the local branch.

#### Scenario: Feature branch checked out
- **WHEN** a run starts while an unrelated feature branch is checked out
- **THEN** the run's branch starts from the base branch and the pull request contains none of the feature branch's commits

#### Scenario: Non-main default branch
- **WHEN** the remote's default branch is not main
- **THEN** that branch is used as the base

#### Scenario: Explicit setting
- **WHEN** the configuration names a base branch
- **THEN** that branch is used, and a nonexistent one is rejected before the run starts

#### Scenario: Local base is behind the remote
- **WHEN** a run starts and the local base branch is behind `origin/<base>`
- **THEN** the run's branch starts from the tip of `origin/<base>` and the local base branch is unchanged

#### Scenario: Local base has commits the remote lacks
- **WHEN** a run starts and the local base branch is ahead of, or has diverged from, `origin/<base>`
- **THEN** the run's branch starts from the tip of `origin/<base>`, those local commits are not in the run or its pull request, and the output says how many were left out

#### Scenario: No remote
- **WHEN** a run starts in a repository with no `origin` remote
- **THEN** the run's branch starts from the local base branch

#### Scenario: Remote cannot be read
- **WHEN** a run starts and fetching from `origin` fails or exceeds its time limit
- **THEN** the run's branch starts from the local base branch and the output says that `origin` could not be reached and the base may be behind

#### Scenario: Base is recorded
- **WHEN** a run starts
- **THEN** the trace records the base commit and whether it came from `origin` or the local branch, as a commit id and fixed words with no text

### Requirement: Commit per task
The factory SHALL create one commit for each task that completes its gates, with a message that references the task.

#### Scenario: Task completes
- **WHEN** a task passes all gates
- **THEN** its changes are committed on the run branch

#### Scenario: Task fails
- **WHEN** a task is abandoned after retries
- **THEN** its uncommitted changes are not included in any commit

### Requirement: Pull request on ship
When all tasks are done and the final checks have passed, the factory SHALL push the branch and open a pull request that summarizes the plan, the verification results and the effective risk, and the pull request SHALL carry the approved plan unarchived.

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

### Requirement: Pull request text is drafted by the publisher
After the final checks pass and before the ship request is made, the factory SHALL ask the publisher for a pull request title and description, giving it the plan and the repository's own conventions (such as AGENTS.md, CONTRIBUTING.md and a pull request template) as data. The facts in the description (verification results and effective risk) SHALL be written by the factory, not the publisher.

#### Scenario: Draft follows the repository
- **WHEN** a repository documents its pull request title convention and a run reaches shipping
- **THEN** the pull request opens with the publisher's title and a description that includes the factory's verification and risk facts

#### Scenario: Facts are not the model's
- **WHEN** the publisher's description claims a verification result
- **THEN** the pull request still shows the results the factory measured

### Requirement: Pull request text is validated
The factory SHALL accept a drafted title only if it is one line, not empty, at most 100 characters, without surrounding spaces and without a breaking-change marker, and only if it matches the project's `pullRequest.titlePattern` when one is set. A draft with a breaking-change marker in the description SHALL be rejected too. An invalid draft SHALL be sent back once with the problem named.

#### Scenario: Invalid title is sent back once
- **WHEN** the first draft fails validation
- **THEN** the publisher is asked once more with the reason, and a valid second draft is used

#### Scenario: Breaking-change marker
- **WHEN** a draft title contains `!` before the colon or the description contains `BREAKING CHANGE`
- **THEN** the draft is rejected, because only a person may declare a breaking change

#### Scenario: Title pattern
- **WHEN** `pullRequest.titlePattern` is set and the drafted title does not match it
- **THEN** the draft is rejected with the pattern named

### Requirement: Pull request text falls back
If the publisher step fails, is out of budget, or its second draft is invalid, the factory SHALL open the pull request with the title `chore: <plan name>` and the factory-written description, and SHALL say in the description and the run output that the text was not drafted. A failed publisher SHALL NOT stop shipping.

#### Scenario: Publisher fails
- **WHEN** the publisher step fails or stays invalid
- **THEN** the pull request opens with the fallback title and a note that the text was not drafted

### Requirement: The factory alone opens the pull request
Only the factory SHALL push the branch and create the pull request, after the final checks pass. The run trace SHALL record whether the publisher ran, how many drafts it took, whether the fallback was used and the length of the title, and SHALL NOT record the text.

#### Scenario: Trace holds metadata only
- **WHEN** a run ships
- **THEN** the trace has a pull-request-text event with the outcome, draft count and title length, and no title or description text

### Requirement: Archive pull request title is fixed
The factory SHALL title the archive pull request `docs(openspec): archive <change>` and SHALL NOT ask an agent for it.

#### Scenario: Archive title
- **WHEN** the factory opens the archive pull request for a plan named `add-thing`
- **THEN** its title is `docs(openspec): archive add-thing`

### Requirement: A run's worktree is set up before its first task
When the approved plan pins a setup command, the factory SHALL run it once in the run's worktree after approval and before the first task, with the allow-listed environment and the verification time limit. If it fails, times out, or leaves a change to a tracked file or an untracked file that git does not ignore, the run SHALL stop for a person, and approving again SHALL run it again.

#### Scenario: Setup succeeds
- **WHEN** the plan is approved and its setup command exits successfully without leaving files behind
- **THEN** the setup is recorded as done in the run and the first task starts

#### Scenario: Setup fails
- **WHEN** the setup command exits with an error or times out
- **THEN** the run stops for a person with a fixed reason and the output goes to an evidence file

#### Scenario: Setup leaves files behind
- **WHEN** the setup command changes a tracked file or creates an untracked file that is not ignored
- **THEN** the run stops for a person with a reason saying so, and nothing it left is committed

#### Scenario: Resume after setup
- **WHEN** a run whose setup is recorded as done resumes or is approved after a later stop
- **THEN** the setup command is not run again

#### Scenario: Approve after a failed setup
- **WHEN** a person approves a run that stopped because its setup failed
- **THEN** the setup command runs again before the first task

#### Scenario: No setup declared
- **WHEN** the approved plan pins no setup command
- **THEN** no setup runs and the first task starts as before

#### Scenario: Setup output stays out of the trace
- **WHEN** a setup command runs
- **THEN** the trace holds only the gate's outcome and a fixed reason, never the command's output or any file content

#### Scenario: Setup is not run for a follow-up round
- **WHEN** a follow-up round reuses a run's worktree
- **THEN** the setup command is not run again
