## MODIFIED Requirements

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
- **THEN** the task starts again from its last commit with its unfinished work saved in a snapshot

#### Scenario: Rejection
- **WHEN** the person rejects the run at the stop
- **THEN** the run fails as for any other stop
