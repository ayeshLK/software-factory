# release-management Specification

## Purpose

Defines how releases of the package are prepared, reviewed, published to GitHub and npm, and what protects publishing, so that no merge or stored credential can publish by itself.

## Requirements

### Requirement: Preparing and publishing are separate manual acts
Preparing a release SHALL open or update a release pull request and SHALL NOT create a tag, a GitHub release or an npm publication. Publishing SHALL be a different workflow started manually. Merging the release pull request SHALL NOT publish anything.

#### Scenario: Release pull request merged
- **WHEN** the maintainer merges the release pull request
- **THEN** no tag, GitHub release or npm version appears until the publish workflow is run and approved

#### Scenario: Nothing releasable
- **WHEN** the prepare workflow runs and no commit since the last release changes behavior
- **THEN** no release pull request is opened

### Requirement: Versions and notes come from conventional commits
The release version and the changelog SHALL be derived from conventional commit messages on the default branch. Features and fixes SHALL appear in the release notes. Documentation, tests and maintenance commits SHALL NOT trigger a release by themselves.

#### Scenario: Fix after a release
- **WHEN** a commit with a fix type lands after the last release
- **THEN** the next release pull request raises the patch number and lists the fix in the changelog

#### Scenario: Only maintenance commits
- **WHEN** every commit since the last release is documentation or maintenance
- **THEN** the prepare workflow opens no release pull request

### Requirement: Versions stay below 1.0.0 until declared
The first release SHALL be 0.1.0. Below 1.0.0 a feature or a breaking change SHALL raise the minor number and a fix SHALL raise the patch number. Version 1.0.0 SHALL be released only when the maintainer declares it in a commit message.

#### Scenario: Breaking change before 1.0.0
- **WHEN** a breaking change lands while the version is below 1.0.0
- **THEN** the next release raises the minor number and stays below 1.0.0

#### Scenario: Declaring 1.0.0
- **WHEN** a commit on the default branch carries an explicit release-as footer for 1.0.0
- **THEN** the next release pull request proposes version 1.0.0

### Requirement: Publishing needs a reviewed release from the default branch
The publish workflow SHALL run only from the default branch, SHALL require the maintainer to confirm the release was reviewed, and SHALL publish only a merged release pull request that has an approval from someone other than its author, or that an administrator merged. It SHALL name any administrator-only merge in a warning.

#### Scenario: Run from another branch
- **WHEN** the publish workflow is started from a branch other than the default branch
- **THEN** it fails before building anything

#### Scenario: Confirmation missing
- **WHEN** the publish workflow is started without the confirmation
- **THEN** it fails before building anything

#### Scenario: Release pull request not reviewed
- **WHEN** the release pull request was merged without an approval and not by an administrator
- **THEN** the publish workflow fails and publishes nothing

### Requirement: Publishing re-verifies and waits for approval
The publish workflow SHALL rerun the same checks as pull-request CI on the release commit before publishing. Publishing to GitHub and npm SHALL run in a protected environment limited to the default branch that requires the maintainer's approval.

#### Scenario: Checks fail on the release commit
- **WHEN** any CI check fails on the release commit
- **THEN** nothing is published

#### Scenario: Approval not given
- **WHEN** the maintainer has not approved the publish step
- **THEN** no GitHub release or npm version is created

### Requirement: npm publishing stores no npm credential
Publishing to npm SHALL use short-lived identity from the workflow run (trusted publishing) and SHALL attach a provenance attestation. No long-lived npm token SHALL be stored in the repository or its environments after the first version exists.

#### Scenario: Published version
- **WHEN** a release is published
- **THEN** the npm package version shows a provenance link to the workflow run and commit

#### Scenario: Credential search
- **WHEN** the repository's secrets and environments are listed
- **THEN** none of them holds an npm token

### Requirement: The first npm version is a manual placeholder
Because trusted publishing can only be configured for a package that exists, the first version of the package SHALL be a minimal placeholder published once by the maintainer from their own account, and SHALL be marked deprecated. Every real release SHALL come from the publish workflow.

#### Scenario: Before the placeholder
- **WHEN** the package does not yet exist on npm
- **THEN** the publish workflow is not expected to succeed, and the release documentation says why

#### Scenario: After setup
- **WHEN** the placeholder exists and the trusted publisher is configured
- **THEN** the next release is published by the workflow with no manual npm step

### Requirement: The release credential has minimal reach
The credential used to open release pull requests SHALL be limited to this repository with only contents and pull-request write access, SHALL NOT be able to change workflow files, SHALL expire within a set period, and SHALL be readable only by the prepare job on the default branch. The prepare workflow SHALL fail with a clear message if it is missing.

#### Scenario: Pull request from a branch or fork
- **WHEN** a workflow runs for a pull request
- **THEN** it cannot read the release credential

#### Scenario: Credential expired or missing
- **WHEN** the prepare workflow runs without a valid credential
- **THEN** it fails with a message saying the credential is required and publishes nothing

### Requirement: The package is publishable and complete
The package SHALL not be marked private, SHALL declare its source repository and public access, and SHALL contain only the built output, assets, license and readme. A changelog SHALL be maintained by the release pull requests, and release documentation SHALL describe the steps, the placeholder bootstrap and credential rotation.

#### Scenario: Packed archive
- **WHEN** the package is packed
- **THEN** it contains the built output, assets, license and readme, and starts the installed command

#### Scenario: Maintainer follows the documentation
- **WHEN** the maintainer follows the release documentation from a clean state
- **THEN** every manual step they must take is listed, including those outside the repository

### Requirement: Release configuration is checked in CI
CI SHALL verify that the release configuration keeps the first version at 0.1.0 and the below-1.0.0 bump rules, so that a configuration change cannot release 1.0.0 by accident.

#### Scenario: Setting removed
- **WHEN** a change removes the initial version or the below-1.0.0 rule from the release configuration
- **THEN** CI fails
