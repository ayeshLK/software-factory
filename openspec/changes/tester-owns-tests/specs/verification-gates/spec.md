# Spec Delta

## ADDED Requirements

### Requirement: Only the tester creates, updates or deletes tests
The factory SHALL keep test files under the tester's authority. After a coder step it SHALL delete each test file the step created, record that it did, and judge the rest of the step as usual. The removal alone SHALL NOT fail the attempt. A coder's update or deletion of a test SHALL still be restored and fail the attempt, as SHALL recreating a test the tester deleted. Files brought in by a merge of the base branch SHALL be kept.

#### Scenario: New test file removed
- **WHEN** the coder creates a test file
- **THEN** the file is deleted before the pinned commands run, the removal is recorded and the attempt goes on

#### Scenario: Merge of the base branch
- **WHEN** the coder resolves conflicts in a merge that brings in test files
- **THEN** those files are kept

### Requirement: The reviewer asks the tester for missing tests
The reviewer's core layer SHALL tell it that only the tester writes tests, and to ask only for tests of the spec, never of the implementation. Each entry in the verdict's `tests` list names the scenario, `[tester]` direction or follow-up request it tests, and the behavior to assert. Tests it would merely like SHALL go in `concerns`.

#### Scenario: Guidance on tests
- **WHEN** the prompt for the review phase is assembled
- **THEN** its core layer asks for missing tests in `tests`, each for a named part of the spec and never for how the code works

### Requirement: A test request must rest on the spec
The factory SHALL accept a test request only when it names a scenario the task covers, one of the task's `[tester]` directions, or a restated request of the follow-up round. It SHALL NOT pass any other request to the tester; it SHALL record it as a concern.

#### Scenario: Request with no basis in the spec
- **WHEN** a request names nothing the task has
- **THEN** the tester does not receive it and it is recorded as a concern

#### Scenario: Nothing left to act on
- **WHEN** a rejection has no comments and none of its requests is accepted
- **THEN** the review is treated as unusable

### Requirement: Requested tests are written without sight of the implementation
When a rejection lists tests, the factory SHALL give them to the tester in a directory cut from the task's starting commit plus the accepted tests, with reading the worktree, the repository's git directory and the harnesses' saved sessions denied. The tester's input SHALL hold the plan, its directions and the requests, never the diff or the reviewer's comments. The result SHALL pass the same test checks, then replace the accepted tests.

#### Scenario: Tester adds the requested test
- **WHEN** the reviewer rejects with a test request
- **THEN** the tester revises the tests in its own directory, they are checked red against the starting commit and merged as the new protected tests

#### Scenario: Only tests were wanted
- **WHEN** the rejection has a test request and no other comment, and the pinned commands pass with the revised tests
- **THEN** no coder step runs and the diff is reviewed again

#### Scenario: Code must change too
- **WHEN** the rejection also has comments, or the revised tests fail
- **THEN** the coder gets the comments and the failing output as feedback

#### Scenario: Nothing changed
- **WHEN** the tester returns without changing a test file
- **THEN** the return is rejected and the earlier tests stay

#### Scenario: Claims kept
- **WHEN** the revised tests no longer claim a scenario the earlier ones claimed
- **THEN** they are rejected and the earlier tests stay

#### Scenario: No read boundary
- **WHEN** the harness cannot deny reads of the worktree
- **THEN** the run stops for a person with the requests, and the tester is not run

### Requirement: Tests are sent back once per task
Each request round SHALL count against the task's retry limit. The run SHALL remember a finished round across an interruption, until a person approves a retry; an unfinished one may be asked for again. A second rejection with a test request on the same task SHALL stop the run for a person.

#### Scenario: Second request
- **WHEN** the reviewer asks for tests again after the tester has revised them
- **THEN** the run stops for a person, showing the request

## MODIFIED Requirements

### Requirement: Superseded tests belong to the tester
A test that checks behavior the plan removes or changes SHALL be updated or deleted by the tester, never by the coder, and the claims of the scenarios the plan removes or replaces SHALL be removed with it. Other claims the file already has SHALL be kept. Tests that still describe behavior the plan keeps SHALL NOT be weakened. The tester's changes to existing tests SHALL be protected like the acceptance tests the tester writes.

#### Scenario: Tester retires a superseded test
- **WHEN** the tester's step deletes or rewrites an existing test that checks removed behavior
- **THEN** the change counts as an acceptance test change and the coder cannot undo it

#### Scenario: Coder cannot edit an existing test
- **WHEN** the coder changes or deletes a test file that already existed when the coder's step began and is not one of the protected acceptance tests
- **THEN** the factory restores the file, fails the attempt, and tells the coder to name the test as superseded instead

#### Scenario: Coder adds a new test
- **WHEN** the coder adds a test file that did not exist before
- **THEN** the factory removes it, without failing the attempt for that alone
