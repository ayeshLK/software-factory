# verification-gates Specification

## Purpose

Defines the checks the factory itself runs to decide whether work is acceptable, so that no agent certifies its own output and the factory stays independent of language and test framework.

## Requirements

### Requirement: Pinned verification commands
The factory SHALL run only verification commands that were proposed in the plan and approved by a human at the plan gate, SHALL decide pass or fail from their exit status, and SHALL NOT let an agent or prompt file change them after approval.

#### Scenario: Command approved at plan gate
- **WHEN** a human approves a plan with a test command
- **THEN** the factory runs exactly that command at each verification point

#### Scenario: Agent substitutes a command
- **WHEN** an agent attempts to change the approved verification commands
- **THEN** the factory ignores the change and the run continues with the pinned commands

#### Scenario: Human overrides a command
- **WHEN** a human edits a proposed command before approving
- **THEN** the edited command is pinned

### Requirement: Tests must have run
A verification pass SHALL require both a zero exit status and evidence that tests ran, including that the change adds or modifies test files.

#### Scenario: Zero exit but no tests
- **WHEN** the test command exits zero and the change contains no test files
- **THEN** the gate fails

### Requirement: Red then green acceptance tests
Before the coder runs for a task, the reviewer SHALL write acceptance tests from the task's scenarios without reading the implementation, and the factory SHALL verify that those tests fail before implementation and pass after it.

#### Scenario: Tests fail before implementation
- **WHEN** the reviewer's tests run before the coder step
- **THEN** the factory confirms they fail

#### Scenario: Test passes on empty code
- **WHEN** an acceptance test passes before any implementation exists
- **THEN** the gate rejects it as a non-discriminating test and returns it to the reviewer

#### Scenario: Tests pass after implementation
- **WHEN** the coder step finishes
- **THEN** the factory runs the pinned commands and the acceptance tests must pass

### Requirement: Scenario traceability
Each scenario identifier in the plan SHALL be claimed by at least one passing test, and the factory SHALL check this deterministically using a claim convention defined in the role prompts.

#### Scenario: Unclaimed scenario
- **WHEN** a scenario identifier is claimed by no test
- **THEN** the gate fails and lists the unclaimed identifiers

#### Scenario: Claimed but failing
- **WHEN** a test claiming a scenario fails
- **THEN** that scenario is reported as unverified

### Requirement: Spec immutability
After plan approval the factory SHALL detect any change to the approved plan content by comparing a content hash after every agent step.

#### Scenario: Plan changed by an agent
- **WHEN** the hash of the approved plan differs after an agent step
- **THEN** the run stops, the change is reported, and the step's result is discarded

### Requirement: Protected acceptance tests
After the acceptance tests are accepted, the factory SHALL prevent the coder from changing or deleting them, and SHALL restore any that were changed.

#### Scenario: Coder weakens an acceptance test
- **WHEN** a coder step changes an acceptance test file
- **THEN** the factory restores the file, fails the attempt and tells the coder the tests are protected

### Requirement: Plan is never a test location
The factory SHALL NOT classify any file under the plan directory as a test file, so a role allowed to write tests cannot write the plan.

#### Scenario: Reviewer writes a plan spec
- **WHEN** a reviewer step changes a file under the plan directory whose path looks like a test directory
- **THEN** the factory treats it as a privilege violation

### Requirement: Reviewer diff review
After the gates pass, the reviewer SHALL review the diff for quality, security and scope creep and SHALL return a structured verdict that the factory records.

#### Scenario: Reviewer rejects
- **WHEN** the reviewer returns a rejection with comments
- **THEN** the comments are given to the coder for a retry within the retry limit

#### Scenario: Reviewer approves
- **WHEN** the reviewer approves and all gates pass
- **THEN** the task is marked done by the factory

### Requirement: Unknown claims name their files
A traceability failure for claimed ids that are not in the plan SHALL name the test files that make each claim.

#### Scenario: Typo in a claim
- **WHEN** two test files claim ids that are not in the plan
- **THEN** the failure lists each unknown id with the files that claim it

### Requirement: Final traceability judges unknown claims in the run's test files
The final traceability check SHALL count a plan scenario as claimed when any test file in the working tree claims it, and SHALL report a claimed id that is not in the plan only when a test file the run changed or added, compared with the commit the run started from, makes the claim.

#### Scenario: Unchanged file contains claim-like text
- **WHEN** a test file the run did not touch contains `scenario: <id>` text that is not in the plan, such as fixture data for a parser
- **THEN** the final check ignores that text and does not block the run

#### Scenario: Run's own test claims an unknown id
- **WHEN** a test file the run changed claims an id that is not in the plan
- **THEN** the final check fails and lists the id

#### Scenario: Existing test already claims a retained scenario
- **GIVEN** a plan that carries forward a scenario already claimed by a test file the run did not touch
- **WHEN** the final check runs
- **THEN** the scenario counts as claimed and the run is not blocked

#### Scenario: Scenario claimed nowhere
- **WHEN** no test file in the working tree claims a plan scenario
- **THEN** the final check fails and lists the scenario as unclaimed

### Requirement: Scenarios covered only by existing tests are recorded
When the final check passes with plan scenarios claimed only by test files the run did not change, the factory SHALL record those scenario ids in the trace.

#### Scenario: Retained scenario relied on
- **WHEN** a plan scenario is claimed only by an unchanged test file and the final check passes
- **THEN** the final-traceability event lists that scenario id

### Requirement: Verification-only tasks run the pinned commands only
For a verification-only task the factory SHALL run no reviewer or coder step and write no acceptance tests, SHALL run the pinned commands, and SHALL mark the task done only when they pass. The task SHALL NOT change any file other than its own completion marker, and a failure SHALL wait for a person at once without retries, because no agent could repair it.

#### Scenario: Commands pass
- **WHEN** a verification-only task is reached and the pinned commands pass
- **THEN** the factory ticks the task and commits it, and makes no agent call

#### Scenario: Commands fail
- **WHEN** a verification-only task is reached and a pinned command fails
- **THEN** the run waits for a person with the failing output as evidence, and no agent step runs

#### Scenario: Marker cannot skip tests for real work
- **WHEN** a plan scenario is claimed by no test at the final check
- **THEN** the run is blocked whether or not any task was marked verification-only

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
