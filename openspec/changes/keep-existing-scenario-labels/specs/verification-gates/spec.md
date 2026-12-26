## ADDED Requirements

### Requirement: A task's check leaves earlier claims alone
When a task's tests are checked, a claim of an id that is not in the plan SHALL be reported only when its file did not make it at the commit the run started from, or, in a follow-up round, on the branch as the round found it. Resolving a merge SHALL judge every claim of the files it resolves.

#### Scenario: Tester adds a test to a file with an earlier claim
- **WHEN** the tester changes a test file that claimed an id of earlier work and keeps that claim
- **THEN** the tests are not returned for it

#### Scenario: Tester adds a misspelled claim
- **WHEN** the tester adds a claim of an id that is not in the plan to such a file
- **THEN** the tests are returned naming that id and file

## MODIFIED Requirements

### Requirement: Final traceability judges unknown claims in the run's test files
The final traceability check SHALL count a plan scenario as claimed when any test file in the working tree claims it, and SHALL report a claimed id that is not in the plan only when a test file the run changed or added, compared with the commit the run started from, makes a claim that the same file did not make at that commit.

#### Scenario: Unchanged file contains claim-like text
- **WHEN** a test file the run did not touch contains `scenario: <id>` text that is not in the plan, such as fixture data for a parser
- **THEN** the final check ignores that text and does not block the run

#### Scenario: Run's own test claims an unknown id
- **WHEN** a test file the run changed adds a claim of an id that is not in the plan
- **THEN** the final check fails and lists the id

#### Scenario: Existing test already claims a retained scenario
- **GIVEN** a plan that carries forward a scenario already claimed by a test file the run did not touch
- **WHEN** the final check runs
- **THEN** the scenario counts as claimed and the run is not blocked

#### Scenario: Scenario claimed nowhere
- **WHEN** no test file in the working tree claims a plan scenario
- **THEN** the final check fails and lists the scenario as unclaimed

#### Scenario: Changed file keeps an earlier claim
- **GIVEN** a test file that claimed an id of earlier work when the run started
- **WHEN** the run changes the file, keeps the claim and the final check runs
- **THEN** the claim does not block the run

#### Scenario: Earlier claim copied to another file
- **WHEN** a test file the run changed or added claims an id that is not in the plan and that only another file claimed when the run started
- **THEN** the final check fails and lists the id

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
- **THEN** the file is allowed
