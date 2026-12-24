## MODIFIED Requirements

### Requirement: Red then green acceptance tests
For each task the tester SHALL write acceptance tests from the task's scenarios without reading the implementation, and the factory SHALL verify that those tests fail against the task's starting commit and pass against the finished implementation.

#### Scenario: Tests fail before implementation
- **WHEN** the tester's tests run against the task's starting commit
- **THEN** the factory confirms they fail

#### Scenario: Test passes on empty code
- **WHEN** an acceptance test passes against the task's starting commit
- **THEN** the gate rejects it as a non-discriminating test and returns it to the tester

#### Scenario: Tests pass after implementation
- **WHEN** the coder step finishes and the tests are in the working tree
- **THEN** the factory runs the pinned commands and the acceptance tests must pass

### Requirement: Plan is never a test location
The factory SHALL NOT classify any file under the plan directory as a test file, so the tester cannot write the plan.

#### Scenario: Reviewer writes a plan spec
- **WHEN** a tester or reviewer step changes a file under the plan directory whose path looks like a test directory
- **THEN** the factory treats it as a privilege violation

### Requirement: Deleted acceptance tests stay deleted
A test file the tester deleted during verification SHALL be protected: if the coder recreates it, the factory SHALL delete it again and fail the attempt.

#### Scenario: Coder restores a deleted test
- **WHEN** the coder recreates a test file the tester deleted
- **THEN** the factory removes it and fails the attempt with the same feedback as for a changed acceptance test

### Requirement: Acceptance tests claim every covered scenario
A task's acceptance tests SHALL be accepted only when every scenario the task covers is claimed by a test file in the working tree. A sequential task SHALL be checked before the coder runs, and a parallel task in the tester's directory before the merge. Unclaimed ids SHALL go back to the tester within the task's retry limit. A task's own tests SHALL still claim at least one plan scenario.

#### Scenario: Covered scenario missed
- **WHEN** a sequential task covers two scenarios and the tester's tests claim only one of them
- **THEN** the attempt fails before any coder step, and the tester's next input names the missing id

#### Scenario: Covered scenario missed in a parallel task
- **WHEN** a parallel task's tests claim only one of its two covered scenarios
- **THEN** the tests are returned to the tester naming the missing id, the coder keeps working, and nothing is merged until the claims are complete

#### Scenario: Every covered scenario claimed
- **WHEN** the tester's tests claim every scenario the task covers and fail before the implementation
- **THEN** the tests are accepted and, for a sequential task, the coder step runs

#### Scenario: Covered scenario claimed by an existing test
- **WHEN** a test file the task did not change claims one covered scenario and the tester's tests claim the others
- **THEN** the tests are not returned for a missing claim

#### Scenario: Approved task without coverage
- **WHEN** a task covers no scenarios and the tester's tests claim one valid scenario
- **THEN** the claims are accepted

## ADDED Requirements

### Requirement: Superseded tests belong to the tester
A test that checks behavior the plan removes or changes SHALL be updated or deleted by the tester, never by the coder, and the claims of scenarios that are not in the plan SHALL be removed with it. Tests that still describe behavior the plan keeps SHALL NOT be weakened. The tester's changes to existing tests SHALL be protected like the acceptance tests the tester writes.

#### Scenario: Tester retires a superseded test
- **WHEN** the tester's step deletes or rewrites an existing test that checks removed behavior
- **THEN** the change counts as an acceptance test change and the coder cannot undo it

#### Scenario: Coder cannot edit an existing test
- **WHEN** the coder changes or deletes a test file that already existed when the coder's step began and is not one of the protected acceptance tests
- **THEN** the factory restores the file, fails the attempt, and tells the coder to name the test as superseded instead

#### Scenario: Coder adds a new test
- **WHEN** the coder adds a test file that did not exist before
- **THEN** the file is allowed

### Requirement: The coder can nominate a superseded test to the tester
When the coder believes an existing failing test checks behavior the plan removes or changes, it MAY name that test without editing it, and the factory SHALL ask the tester, at most once per attempt, to decide. The tester MAY update or delete it. If the tester leaves it unchanged, the coder SHALL make it pass. This step follows the coder's step, whether the task was built in parallel or in sequence.

#### Scenario: Tester retires the nominated test
- **WHEN** the coder names a failing existing test as superseded and the tester deletes it
- **THEN** the factory re-runs the pinned commands without that test and the deletion is protected

#### Scenario: Tester declines
- **WHEN** the coder names a test as superseded and the tester leaves it unchanged
- **THEN** the test stays, the verification result stands, and the coder must make it pass

#### Scenario: Nomination of a protected or non-test file
- **WHEN** the coder names a file that is not an existing test, or an acceptance test of this task
- **THEN** the nomination is ignored

### Requirement: The tester is given the task's scenarios
The input for the tester's step SHALL list the ids of the scenarios the task covers and SHALL say that each needs a test that claims it. For a task that covers none, the input SHALL contain no such list.

#### Scenario: Covered scenarios listed
- **WHEN** the tester's input is built for a task that covers two of the plan's scenarios
- **THEN** it lists exactly those two ids as the ones the task must prove

#### Scenario: Task that covers nothing
- **WHEN** the tester's input is built for a task with no covered scenarios
- **THEN** it has no list of covered scenarios

### Requirement: A task with an interface builds its tests and code in parallel
A task that declares an interface SHALL have its tests and its code built at the same time, each in its own directory cut from the task's starting commit. The tester and the coder SHALL each receive the plan and the declared interface, and SHALL NOT receive the other's files, output or worktree. A task without an interface SHALL run the tester first and the coder second.

#### Scenario: Interface declared
- **WHEN** a task declares an interface
- **THEN** the tester and the coder start from the same commit in separate directories and neither can read the other's changes

#### Scenario: No interface declared
- **WHEN** a task declares no interface
- **THEN** the tester runs and is checked first, then the coder runs against the accepted tests as before

#### Scenario: Read boundary applied
- **WHEN** a parallel task starts
- **THEN** each role's harness is configured to deny reads of the other's directory, and a step or a command it starts that tries to read a file there is refused

#### Scenario: Read boundary cannot be applied
- **WHEN** the harness bound to either role cannot restrict reads
- **THEN** every task of the run is built in sequence and the trace records why

#### Scenario: Verification-only task
- **WHEN** a task is verification-only
- **THEN** neither a tester nor a coder runs, with or without an interface

#### Scenario: Follow-up request
- **WHEN** a follow-up round builds an accepted request
- **THEN** the tester runs before the coder, whether or not the plan task had an interface

### Requirement: Parallel work is merged and checked before it is accepted
When the tester and the coder both finish, the factory SHALL check the declared interface, merge the tests onto the coder's work, and run the pinned commands and acceptance tests on the merged tree. The tests SHALL be checked red as soon as the tester finishes, without waiting for the coder. A failure SHALL go only to the role that caused it.

#### Scenario: Declared module absent at the starting commit
- **WHEN** the tests fail against the starting commit because they import a module that the task's declared interface says it creates
- **THEN** the failure counts as a good red

#### Scenario: Unrelated missing dependency
- **WHEN** the tests fail against the starting commit because a module or command is missing that the interface does not name
- **THEN** the run stops for a person as an environment error and the tester is not asked to retry

#### Scenario: Tests pass on the starting commit
- **WHEN** the tester's tests pass against the task's starting commit
- **THEN** they are returned to the tester as non-discriminating while the coder keeps working

#### Scenario: Merged tree is green
- **WHEN** the tests and the code merge cleanly and every pinned command and acceptance test passes
- **THEN** the task goes on to the diff review

#### Scenario: Merged tests fail
- **WHEN** the merged tree fails an acceptance test
- **THEN** the failure goes to the coder as feedback, the tests are protected from the merge on, and the attempt counts against the task's retry limit

#### Scenario: Declared export missing
- **WHEN** the coder finishes and a declared path does not exist or does not contain a declared name
- **THEN** the attempt fails before the merge, with feedback that names the path and the missing name

#### Scenario: Red and green failures share the retry limit
- **WHEN** a task's retry limit is two, the tester's tests are returned once as non-discriminating, and the merged tree then fails once
- **THEN** the limit is reached, the task stops for a person, and neither role gets another attempt

#### Scenario: Task stops while both roles are working
- **WHEN** a task stops because its retry limit is reached or a budget is exhausted
- **THEN** both roles are stopped, the run's worktree is restored to the task's starting commit with untracked files removed, the tester's directory is deleted, and the trace holds only role, attempt and gate metadata with file paths and counts, never file contents

#### Scenario: Merge touches the same path
- **WHEN** the coder's worktree changed a path that the tester also wrote
- **THEN** the coder's change to that path is discarded, the tester's file is kept, and the attempt is reported with the path


## REMOVED Requirements

### Requirement: Superseded tests belong to the reviewer
**Reason**: Tests are the tester's, so the decision to retire one moves with them.
**Migration**: See "Superseded tests belong to the tester".

### Requirement: The coder can nominate a superseded test
**Reason**: The nomination now goes to the tester.
**Migration**: See "The coder can nominate a superseded test to the tester".

### Requirement: Reviewer is given the task's scenarios
**Reason**: The step that receives the list of covered scenarios is the tester's.
**Migration**: See "The tester is given the task's scenarios".
