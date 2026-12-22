## ADDED Requirements

### Requirement: Superseded tests belong to the reviewer
A test that checks behavior the plan removes or changes SHALL be updated or deleted by the reviewer, never by the coder, and the claims of scenarios that are not in the plan SHALL be removed with it. Tests that still describe behavior the plan keeps SHALL NOT be weakened. The reviewer's changes to existing tests SHALL be protected like the acceptance tests the reviewer writes.

#### Scenario: Reviewer retires a superseded test
- **WHEN** the reviewer's verify step deletes or rewrites an existing test that checks removed behavior
- **THEN** the change counts as an acceptance test change and the coder cannot undo it

#### Scenario: Coder cannot edit an existing test
- **WHEN** the coder changes or deletes a test file that already existed when the coder's step began and is not one of the protected acceptance tests
- **THEN** the factory restores the file, fails the attempt, and tells the coder to name the test as superseded instead

#### Scenario: Coder adds a new test
- **WHEN** the coder adds a test file that did not exist before
- **THEN** the file is allowed

### Requirement: The coder can nominate a superseded test
When the coder believes an existing failing test checks behavior the plan removes or changes, it MAY name that test without editing it, and the factory SHALL ask the reviewer, at most once per attempt, to decide. The reviewer MAY update or delete it. If the reviewer leaves it unchanged, the coder SHALL make it pass.

#### Scenario: Reviewer retires the nominated test
- **WHEN** the coder names a failing existing test as superseded and the reviewer deletes it
- **THEN** the factory re-runs the pinned commands without that test and the deletion is protected

#### Scenario: Reviewer declines
- **WHEN** the coder names a test as superseded and the reviewer leaves it unchanged
- **THEN** the test stays, the verification result stands, and the coder must make the test pass

#### Scenario: Nomination of a protected or non-test file
- **WHEN** the coder names a file that is not an existing test, or an acceptance test of this task
- **THEN** the nomination is ignored

### Requirement: Deleted acceptance tests stay deleted
A test file the reviewer deleted during verification SHALL be protected: if the coder recreates it, the factory SHALL delete it again and fail the attempt.

#### Scenario: Coder restores a deleted test
- **WHEN** the coder recreates a test file the reviewer deleted
- **THEN** the factory removes it and fails the attempt with the same feedback as for a changed acceptance test
