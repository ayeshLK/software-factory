## MODIFIED Requirements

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
- **THEN** the failure is judged and goes to the role at fault, the tests are protected from the merge on, and the attempt counts against the task's retry limit

#### Scenario: Declared export missing
- **WHEN** the coder finishes and a declared path does not exist or does not contain a declared name
- **THEN** the attempt fails before the merge, with feedback that names the path and the missing name

#### Scenario: Red and green failures share the retry limit
- **WHEN** a task's retry limit is two, the tester's tests are returned once as non-discriminating, and the merged tree then fails once
- **THEN** the limit is reached, the task stops for a person, and neither role gets another attempt

#### Scenario: Task stops while both roles are working
- **WHEN** a task stops because its retry limit is reached or a budget is exhausted, and its uncommitted work is saved or there is none
- **THEN** both roles are stopped, the run's worktree is restored to the task's starting commit with untracked files removed, the tester's directory is deleted, and the trace holds only role, attempt and gate metadata with file paths and counts, never file contents

#### Scenario: Merge touches the same path
- **WHEN** the coder's worktree changed a path that the tester also wrote
- **THEN** the coder's change to that path is discarded, the tester's file is kept, and the attempt is reported with the path
