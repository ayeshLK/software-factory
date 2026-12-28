# Spec Delta

## ADDED Requirements

### Requirement: A failed check is judged before it is sent on
When a pinned command fails after a coder step, the factory SHALL ask the reviewer to judge the failure, giving it the plan, the diff and the failing output, and SHALL send it to the role at fault. It SHALL NOT do so for a merge of the base branch, or a round with no coder.

#### Scenario: The code is at fault
- **WHEN** the judge answers "code"
- **THEN** the coder gets the failing output and the judge's note on what to fix

#### Scenario: A test is at fault
- **WHEN** the judge answers "test"
- **THEN** the tester is asked, in its private copy, and no coder step runs if the checks then pass

#### Scenario: Both are at fault
- **WHEN** the judge answers "both"
- **THEN** the tester revises first, then the coder gets the note and any failing output

#### Scenario: Cannot tell
- **WHEN** the judge cannot tell, or its reply is unusable
- **THEN** the run stops for a person with the judge's reason and the evidence, and no further agent step runs

#### Scenario: Every failure
- **WHEN** a task's checks fail for the first time
- **THEN** they are judged, as on every later time

### Requirement: A test fault names what the factory can check
The factory SHALL accept a test fault only when it names an accepted test file of the task and either says the file cannot run or pass the project's checks, or names the scenario or `[tester]` direction an assertion contradicts. Otherwise the judgement is unusable.

#### Scenario: Broken test file
- **WHEN** the judge names a test file with a syntax or lint error
- **THEN** the request is accepted

#### Scenario: Wrong assertion with no basis
- **WHEN** the judge says an assertion is wrong and names nothing in the spec
- **THEN** the run stops for a person

### Requirement: A judged tester sees no implementation
The tester asked after a judgement SHALL get the request and the output of the pinned commands run in its private copy, which has no implementation. It SHALL NOT get the failing output from the worktree, the diff, or the judge's note on the code.

#### Scenario: What the tester is given
- **WHEN** the tester is asked after a judgement
- **THEN** its input holds no output produced with the implementation present

### Requirement: The tester may change what contradicts the spec
On a judged fault the tester MAY change or remove lines of the named test. Every scenario claim SHALL be kept, and the revised tests SHALL pass the checks a returned test passes today, including failing on the starting commit.

#### Scenario: Wrong assertion replaced
- **WHEN** the tester replaces a wrong assertion and keeps the claims
- **THEN** the revised test is accepted and protected

#### Scenario: Claim dropped
- **WHEN** the revision drops a scenario claim
- **THEN** it is rejected and the earlier test stays

### Requirement: A test fault quotes what it rests on
A judgement that an assertion is wrong SHALL quote the line of the spec and the line of the test. The factory SHALL accept it only when both are found word for word, the first in the named scenario or `[tester]` direction and the second in the named file.

#### Scenario: Quote not found
- **WHEN** either quoted line is not there
- **THEN** the judgement is unusable and the run stops for a person

### Requirement: A changed assertion passes a blind check
When a revision after a judgement changes an accepted test file at all, the factory SHALL ask a second agent which version checks the spec better, giving it only the spec text and the two versions, unlabelled and in no fixed order, without sight of the implementation. It stands only if the new version wins, or ties on a broken-file request; otherwise the run stops for a person.

#### Scenario: New version wins
- **WHEN** the blind check prefers the revised version
- **THEN** the run carries on without a person

#### Scenario: Old version wins or unclear
- **WHEN** it prefers the earlier version or cannot say
- **THEN** the run stops for a person, who can name the fault

#### Scenario: Only added lines
- **WHEN** the revision only adds lines to an accepted test
- **THEN** the blind check runs all the same, as an added line can stop an assertion from running

#### Scenario: A person asked for the change
- **WHEN** the revision follows a person's `test` answer
- **THEN** no blind check runs

### Requirement: A judged revision keeps to the named files
On a judge's request, the factory SHALL reject a revision that changes a test file the judgement did not name.

#### Scenario: Another test edited
- **WHEN** the tester also changes a test that was not named
- **THEN** the revision is rejected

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
- **WHEN** a task stops because its retry limit is reached or a budget is exhausted
- **THEN** both roles are stopped, the run's worktree is restored to the task's starting commit with untracked files removed, the tester's directory is deleted, and the trace holds only role, attempt and gate metadata with file paths and counts, never file contents

#### Scenario: Merge touches the same path
- **WHEN** the coder's worktree changed a path that the tester also wrote
- **THEN** the coder's change to that path is discarded, the tester's file is kept, and the attempt is reported with the path

### Requirement: Tests are sent back once per task
Each request round SHALL count against the task's retry limit. An interrupted task starts again from its last commit, without the revised tests, and may have a round again. A review and a judgement each SHALL have one round per task; a second test request from the same one SHALL stop the run for a person, who can name the fault.

#### Scenario: Second request
- **WHEN** the reviewer asks for tests again after the tester has revised them
- **THEN** the run stops for a person, showing the request
