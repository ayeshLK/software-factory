# Spec Delta

## MODIFIED Requirements

### Requirement: Required checks gate the default branch
A change SHALL reach the default branch only through a pull request whose single aggregate check has passed. The aggregate check SHALL fail if any build, test, static-analysis or workflow-lint check it depends on fails, is cancelled or is skipped, and, on a pull request, if the dependency review or the pull-request-title check does the same (neither runs on other events).

#### Scenario: A required check fails
- **WHEN** any check the aggregate depends on fails on a pull request
- **THEN** the aggregate check fails and the pull request cannot merge without the administrator bypass

#### Scenario: A dependency check is skipped
- **WHEN** a check the aggregate depends on does not run on a pull request
- **THEN** the aggregate check fails instead of passing

#### Scenario: Matrix changes
- **WHEN** a Node version or operating system is added to or removed from the test matrix
- **THEN** the set of required checks in the repository protection does not need to change

#### Scenario: Title check fails
- **WHEN** a pull request title is not a conventional title
- **THEN** the aggregate check fails and the pull request cannot merge without the administrator bypass

### Requirement: Workflows run with least privilege
Workflows SHALL request read-only repository access by default and grant additional permissions only to the jobs that need them. Workflows triggered by pull requests SHALL NOT use repository secrets and SHALL NOT run with the target repository's write access on code from the pull request. The release credential MAY be used only by manual workflows that run from the default branch. Third-party actions SHALL be pinned to a full commit identifier with the human-readable version recorded beside it.

#### Scenario: Pull request from a fork or bot
- **WHEN** a pull request comes from a fork or from the dependency-update bot
- **THEN** every workflow that runs on it can complete without any secret

#### Scenario: Action updated
- **WHEN** a pinned action has a newer release
- **THEN** the dependency-update bot proposes a change to the pinned identifier and its version comment

#### Scenario: Superseded run
- **WHEN** a new commit is pushed to a pull request while its checks are still running
- **THEN** the older runs are cancelled

#### Scenario: Release credential in a pull request workflow
- **WHEN** a workflow triggered by a pull request references the release credential
- **THEN** workflow linting or review rejects it

## ADDED Requirements

### Requirement: Merges use squash with conventional titles
Merges to the default branch SHALL be squash merges only, and the squashed commit title SHALL be the pull request title. Pull request titles SHALL follow the conventional commit format. Dependency-update pull requests SHALL use conventional prefixes: updates to development tools and actions SHALL NOT trigger a release, and updates to the runtime dependency SHALL be fixes.

#### Scenario: Merge method
- **WHEN** a pull request is merged
- **THEN** it is squashed into one commit whose title is the pull request title

#### Scenario: Non-conventional title
- **WHEN** a pull request title lacks a conventional type prefix
- **THEN** the title check fails until the title is edited

#### Scenario: Development tool or action update
- **WHEN** the dependency-update bot opens a pull request for a development tool or an action
- **THEN** its title carries a prefix that triggers no release

#### Scenario: Runtime dependency update
- **WHEN** the dependency-update bot opens a pull request for the runtime dependency
- **THEN** its title carries a fix prefix, so merging it produces a patch release
