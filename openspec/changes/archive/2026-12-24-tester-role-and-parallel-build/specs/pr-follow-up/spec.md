## MODIFIED Requirements

### Requirement: Base conflicts are resolved by a merge
When the pull request conflicts with its base, a round SHALL merge the base into the branch. The coder SHALL resolve conflicts in files that are not tests and the tester SHALL resolve those in test files. The result SHALL pass the pinned commands and the reviewer's review before it is committed.

#### Scenario: Source file conflict
- **WHEN** a source file conflicts with the base
- **THEN** the coder resolves it and the branch contains a merge commit of the base

#### Scenario: Test file conflict
- **WHEN** a test file conflicts with the base
- **THEN** the tester resolves it and a change to it by the coder is rejected

#### Scenario: Conflict markers left behind
- **WHEN** a resolution leaves conflict markers in a file
- **THEN** the attempt fails and the merge is tried again within the retry limit

#### Scenario: Plan conflict
- **WHEN** a file of the approved plan conflicts
- **THEN** the run awaits a person and no agent edits the plan

### Requirement: The coder sees only restated requests
The coder and the tester's and the reviewer's steps SHALL receive the filter's short restatement of each accepted request and SHALL NOT be given the original text of any comment.

#### Scenario: Comment text withheld
- **WHEN** a comment with a distinctive marker string is accepted as a fix and restated without it
- **THEN** no coder prompt contains the marker string

### Requirement: Fixes go through the coder-reviewer loop
Accepted requests SHALL be built with the same privileges, protected tests, plan check, retries, pinned commands and reviewer verdict as a plan task. A request that changes behavior SHALL have a test that fails before the coder starts. For other requests the pinned commands SHALL pass without a new test.

#### Scenario: Behavior change
- **WHEN** an accepted request changes behavior
- **THEN** the tester writes a test that fails before the coder runs and passes after

#### Scenario: Rename
- **WHEN** the accepted requests change no behavior
- **THEN** the coder runs without a new test and the pinned commands must pass

#### Scenario: Request about a test
- **WHEN** an accepted request asks for a change to an existing test
- **THEN** the tester makes the change, not the coder

#### Scenario: Reviewer rejects a fix
- **WHEN** the reviewer rejects the fix
- **THEN** the coder tries again within the retry limit and nothing is pushed until the reviewer approves

