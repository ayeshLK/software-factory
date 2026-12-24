## MODIFIED Requirements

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
