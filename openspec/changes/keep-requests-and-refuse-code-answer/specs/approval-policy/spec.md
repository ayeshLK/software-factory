# Spec Delta

## MODIFIED Requirements

### Requirement: A person can name the fault
When a run stops on a judgement, the person SHALL be able to answer with the role at fault, `code`, `test` or `both`, and an optional note. A round with no coder SHALL NOT accept `code`. The task SHALL then carry on from its uncommitted work and protected tests, with its retries renewed and the note given to the role named. The stop message SHALL show the commands.

#### Scenario: Answer names the coder
- **WHEN** the person answers `code` with a note
- **THEN** the coder continues on the same work with the note, and no other step is repeated

#### Scenario: Answer names the tester
- **WHEN** the person answers `test`
- **THEN** the tester is asked in its private copy, without needing a spec reference or an unused round, and any line it changes is listed like any other

#### Scenario: Plain approval
- **WHEN** the person approves without naming a fault
- **THEN** the task starts again from its last commit, as today

#### Scenario: Work changed while waiting
- **WHEN** the worktree no longer matches what the run stopped with
- **THEN** the answer is refused and the run stays waiting

## ADDED Requirements

### Requirement: A round with no coder refuses the code answer
In a follow-up round whose accepted requests are all about tests, the factory SHALL refuse `--fault code` with a message that names `--fault test`, `--fault both` and approving without `--fault`. It SHALL refuse before it records or changes anything. `both` SHALL act as `test`. The stop message and `status` SHALL offer only the accepted answers.

#### Scenario: Code answer refused
- **GIVEN** a round of test requests alone that stopped on a second test request
- **WHEN** the person answers `code`, with or without a note
- **THEN** the command fails with a message naming the accepted answers, no agent step runs, no answer is added to the trace, and the run's saved record is unchanged

#### Scenario: Answer after a refusal
- **GIVEN** such a round where `code` was refused
- **WHEN** the person answers `test` with a note
- **THEN** the tester is asked in its private copy, and its input holds the reviewer's requests and the note

#### Scenario: Both in such a round
- **WHEN** the person answers `both` in such a round
- **THEN** the tester is asked in its private copy with the reviewer's requests, and no coder step runs

#### Scenario: Commands shown
- **WHEN** such a round stops for the person and `status` is run
- **THEN** both show `--fault test|both`, and neither offers `code`

#### Scenario: Round with a coder
- **WHEN** a round that also has a request for the coder stops on a second test request
- **THEN** the stop message and `status` show `--fault code|test|both`, and `code` is accepted

### Requirement: A code answer saved earlier never reaches the tester
When a round with no coder is resumed with a `code` answer that an earlier version saved, the factory SHALL NOT start a tester step from that answer. It SHALL check and review the work as it is.

#### Scenario: Saved answer resumed
- **GIVEN** a round of test requests alone whose record holds a `code` answer with a note, and whose checks pass
- **WHEN** the run is resumed and the reviewer approves
- **THEN** no tester step runs, the work is reviewed, and the round completes
