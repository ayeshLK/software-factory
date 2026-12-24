# Spec Delta

## ADDED Requirements

### Requirement: Reviewer is given the task's scenarios
The input for the reviewer's verify step SHALL list the ids of the scenarios the task covers and SHALL say that each needs a test that claims it. For a task that covers none, the input SHALL contain no such list.

#### Scenario: Covered scenarios listed
- **WHEN** the verify input is built for a task that covers two of the plan's scenarios
- **THEN** it lists exactly those two ids as the ones the task must prove

#### Scenario: Task that covers nothing
- **WHEN** the verify input is built for a task with no covered scenarios
- **THEN** it has no list of covered scenarios

### Requirement: Acceptance tests claim every covered scenario
Before the coder runs, the factory SHALL accept a task's acceptance tests only when every scenario the task covers is claimed by a test file in the working tree. Otherwise it SHALL return the tests to the reviewer, naming the unclaimed ids, within the existing retry limit. The rule that a task's own tests claim at least one plan scenario SHALL still apply.

#### Scenario: Covered scenario missed
- **WHEN** a task covers two scenarios and the reviewer's tests claim only one of them
- **THEN** the attempt fails before any coder step, and the reviewer's next input names the missing id

#### Scenario: Every covered scenario claimed
- **WHEN** the reviewer's tests claim every scenario the task covers and fail before the implementation
- **THEN** the tests are accepted and the coder step runs

#### Scenario: Covered scenario claimed by an existing test
- **WHEN** a test file the task did not change claims one covered scenario and the reviewer's tests claim the others
- **THEN** the tests are not returned for a missing claim

#### Scenario: Approved task without coverage
- **WHEN** a task covers no scenarios and the reviewer's tests claim one valid scenario
- **THEN** the claims are accepted
