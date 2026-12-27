# repository-quality-gates Specification

## Purpose

Defines which automated checks must pass before a change lands on the default branch, how those checks are kept safe and reproducible, which checks only inform, and how repository protection is recorded and applied.

## Requirements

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

### Requirement: Supported platforms are tested
Every supported Node version SHALL be tested on Linux with the full CI command, and one supported Node version SHALL also be tested on macOS. The supported range declared in the package SHALL match the versions the tooling can run on. Windows SHALL be documented as unsupported.

#### Scenario: Declared range matches tooling
- **WHEN** a development tool requires a newer minimum Node version than the declared range
- **THEN** the declared range is raised or the tool is changed before the change merges

#### Scenario: Unsupported platform documented
- **WHEN** a reader looks for supported platforms in the README
- **THEN** Linux and macOS are listed as supported and Windows is listed as unsupported with the alternative to use

### Requirement: Published package is smoke-tested
CI SHALL pack the package, install the packed archive into an empty directory and run the installed command with its help option, and SHALL fail if the command does not run.

#### Scenario: Missing file in the package
- **WHEN** a file the command needs at runtime is not included in the packed archive
- **THEN** the smoke test fails

### Requirement: Static and supply-chain scanning on pull requests
Every pull request SHALL be scanned for code and workflow security issues, SHALL have its dependency changes reviewed for known vulnerabilities, and SHALL have its workflow files linted. These scans SHALL run on every pull request regardless of the files it changes, so that a required check is never left pending.

#### Scenario: Vulnerable dependency added
- **WHEN** a pull request adds or upgrades a dependency with a known high-severity vulnerability
- **THEN** the dependency review fails and the pull request cannot merge without the administrator bypass

#### Scenario: Documentation-only pull request
- **WHEN** a pull request changes only documentation
- **THEN** every required scan still runs and reports a result

#### Scenario: Unpinned action
- **WHEN** a workflow references an action by a mutable tag or branch
- **THEN** workflow linting reports it

### Requirement: Informational checks do not block merges
Whole-tree dependency audits and repository-hygiene scoring SHALL run on a schedule and SHALL NOT be required for a pull request to merge. A failing scheduled run SHALL be visible as a failing status on the repository without any new issue or message being created.

#### Scenario: New advisory on an unrelated dependency
- **WHEN** a new advisory affects a dependency that a pull request does not touch
- **THEN** the pull request is not blocked by it and the scheduled audit reports it

#### Scenario: Status visible in the README
- **WHEN** a scheduled check fails on the default branch
- **THEN** its badge in the README shows the failure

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

### Requirement: Dependency updates are automated and reviewable
The repository SHALL receive automated update proposals for npm packages and for pinned actions on a weekly schedule. Non-security proposals SHALL be grouped, SHALL wait a cooldown period after a version is published, and SHALL NOT merge automatically. Security updates SHALL be proposed immediately. The number of open proposals SHALL be limited.

#### Scenario: Minor updates to development tools
- **WHEN** several development dependencies have minor or patch updates
- **THEN** they arrive together in one proposal

#### Scenario: Major version
- **WHEN** a dependency publishes a new major version
- **THEN** it arrives as its own proposal

#### Scenario: Fresh release
- **WHEN** a dependency version was published within the cooldown period
- **THEN** no non-security proposal is made for it yet

#### Scenario: Green proposal
- **WHEN** an update proposal passes all required checks
- **THEN** it still waits for the maintainer to merge it

### Requirement: Repository protection is recorded in the repository
The intended protection for the default branch SHALL be stored in the repository as machine-readable configuration. It SHALL require a pull request with no approvals and the aggregate check, and SHALL forbid force-push and deletion. The repository administrator role SHALL be able to bypass it through a pull request only.

#### Scenario: Bypass through a pull request
- **WHEN** the maintainer merges a pull request whose required check has failed
- **THEN** the merge is allowed as a recorded bypass and a direct push to the default branch is still rejected

### Requirement: Repository settings change only with approval
Applying the recorded protection, and enabling any repository security setting, SHALL happen only after the maintainer explicitly approves. The protection SHALL be applied only after the required checks exist and have passed once. Settings a check depends on, such as the dependency graph, SHALL be enabled before that check is required.

#### Scenario: Protection before checks exist
- **WHEN** the required check has never run in the repository
- **THEN** the protection is not applied

#### Scenario: Check depends on a setting
- **WHEN** a required check cannot run until a repository setting is enabled
- **THEN** the setting is enabled, with approval, before the protection that requires the check is applied

#### Scenario: No approval given
- **WHEN** the maintainer has not approved applying the protection
- **THEN** the repository's settings are unchanged

### Requirement: Real harnesses are not part of CI
CI SHALL NOT invoke the Claude Code or Codex command-line tools and SHALL NOT require credentials for them. Runs against real harnesses SHALL remain a manual, documented procedure.

#### Scenario: CI on a clean runner
- **WHEN** CI runs on a runner with no harness installed or logged in
- **THEN** every check completes using stubbed harnesses

### Requirement: Security reporting route
The repository SHALL publish a security policy that tells reporters how to report a vulnerability privately, and SHALL state which versions are supported.

#### Scenario: Reporter looks for a contact
- **WHEN** someone opens the repository's security policy
- **THEN** it names a private reporting route and does not ask for public issues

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

### Requirement: Test runs remove their temporary files
A run of the test suite SHALL place the temporary files of its tests, including the throwaway user data directory, in a single folder named `software-factory-tests-` plus a random suffix inside the system temp directory, and SHALL remove that folder when the run ends, whatever the test result. When `SOFTWARE_FACTORY_KEEP_TEST_TMP` is `1`, the run SHALL keep the folder and print its path. A failure to remove the folder SHALL be reported as a warning and SHALL NOT change the test result.

#### Scenario: Tests share one temporary folder
- **WHEN** a test asks for the system temp directory or the user data directory during a run
- **THEN** both are inside that run's single `software-factory-tests-` folder

#### Scenario: Passing run
- **WHEN** a run whose tests create temporary folders without removing them ends with every test passing
- **THEN** neither the run's folder nor any folder the tests created remains in the system temp directory, and the run exits with code 0

#### Scenario: Failing run
- **WHEN** a run whose tests create temporary folders without removing them ends with a failing test
- **THEN** neither the run's folder nor any folder the tests created remains in the system temp directory, and the run exits with a non-zero code

#### Scenario: Folder kept on request
- **WHEN** a run ends with `SOFTWARE_FACTORY_KEEP_TEST_TMP` set to `1`
- **THEN** the run's folder and the files the tests created in it remain, and the run's output contains the folder's path

#### Scenario: Removal fails
- **WHEN** the run's folder cannot be removed at the end of a run
- **THEN** a warning containing the folder's path is printed and the cleanup finishes without an error

#### Scenario: Variable is documented
- **WHEN** a contributor reads `CONTRIBUTING.md`
- **THEN** it names `SOFTWARE_FACTORY_KEEP_TEST_TMP` and says that it keeps a test run's temporary folder
