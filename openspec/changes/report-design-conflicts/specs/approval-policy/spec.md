# Spec Delta

## ADDED Requirements

### Requirement: A person settles a conflict with the design
When a run stops on a reported conflict, the person SHALL be able to answer with `approve <run> --keep-design`, which drops the contested request, or `approve <run> --take-review`, which has the coder make the change. The task SHALL then carry on from its uncommitted work and protected tests, with its retries renewed.

#### Scenario: Design kept with other changes
- **GIVEN** the reviewer insisted and also asked for another change
- **WHEN** the person answers `--keep-design`
- **THEN** the coder is given the other change and not the contested request

#### Scenario: Design kept with nothing else to change
- **GIVEN** the reviewer insisted and asked for nothing else, or its reply could not be used
- **WHEN** the person answers `--keep-design`
- **THEN** the pinned commands run and the work is reviewed again without a coder step

#### Scenario: Review taken
- **WHEN** the person answers `--take-review`
- **THEN** the coder is given the contested request and any other change, and the result is checked and reviewed

#### Scenario: Taken change breaks a protected test
- **WHEN** the change a person took makes a protected test fail
- **THEN** the failure is judged like any other, and the coder still cannot change the test

#### Scenario: Plain approval
- **WHEN** the person approves the stop without either flag, from the terminal or the dashboard
- **THEN** the task starts again from its last commit with its unfinished work stashed

#### Scenario: Rejection
- **WHEN** the person rejects the run at the stop
- **THEN** the run fails as for any other stop

### Requirement: An answer that does not fit the stop is refused
The factory SHALL refuse an answer to a conflict that does not fit the run, and the run SHALL stay as it was.

#### Scenario: No conflict to settle
- **WHEN** `--keep-design` or `--take-review` is used on a run that did not stop on a conflict
- **THEN** it is refused with a message that says so

#### Scenario: Fault named at a conflict stop
- **WHEN** `--fault` is used on a run that stopped on a conflict
- **THEN** it is refused and the run stays waiting

#### Scenario: Work changed while waiting
- **WHEN** the worktree no longer matches what the run stopped with
- **THEN** both flags are refused and the run stays waiting

#### Scenario: Flags combined
- **WHEN** `approve` is given more than one of `--keep-design`, `--take-review` and `--fault`
- **THEN** it fails as a usage error

### Requirement: The pull request lists reported conflicts
The run's pull request SHALL list each reported conflict that was reconsidered, with its task, the design line, the contested request and how it ended. The text SHALL be shown so that it can neither render nor mention anyone. A conflict SHALL NOT change the effective risk by itself.

#### Scenario: Conflict withdrawn
- **WHEN** a run ships after the reviewer withdrew a request
- **THEN** the pull request lists the design line, the comments the coder answered as the request, and that the reviewer withdrew it

#### Scenario: Design kept
- **WHEN** a run ships after a person kept the design, or after a repeated request on that line was dropped
- **THEN** each of these conflicts is listed as ended by keeping the design

#### Scenario: Departure recorded
- **WHEN** a run ships after a person took the review
- **THEN** the pull request says that the change departs from that design line and that a person accepted it, and the effective risk is what it would be without the conflict

#### Scenario: Task started again
- **WHEN** a run ships after a plain approval of a conflict stop
- **THEN** the conflict is listed as ended by starting the task again

#### Scenario: No conflicts
- **WHEN** a run ships without a reported conflict
- **THEN** the pull request has no section about conflicts

### Requirement: Conflict text stays out of the run trace
The trace SHALL record that a conflict was reported, the reviewer's answer and the person's answer as metadata only. The quoted design line and the contested request SHALL NOT be written to it, including where a reviewer's concern repeats them word for word.

#### Scenario: Stop and answer recorded
- **WHEN** a conflict is reported, the reviewer insists and a person answers
- **THEN** the trace holds an event for the reviewer's answer and one for the person's, each with the task and the answer, and no event contains the line or the request

#### Scenario: Concern repeats the line
- **WHEN** the reviewer withdraws, approves, and quotes the design line in a concern
- **THEN** the concern still counts, and no event contains the line
