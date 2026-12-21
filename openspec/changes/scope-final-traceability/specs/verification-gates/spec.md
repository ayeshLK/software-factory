## ADDED Requirements

### Requirement: Final traceability reads only the run's test files
The final traceability check SHALL read scenario claims only from test files the run changed or added, compared with the commit the run started from, and SHALL NOT read test files the run left untouched.

#### Scenario: Unchanged file contains claim-like text
- **WHEN** a test file the run did not touch contains `scenario: <id>` text that is not in the plan, such as fixture data for a parser
- **THEN** the final check ignores that text and does not block the run

#### Scenario: Run's own test claims an unknown id
- **WHEN** a test file the run changed claims an id that is not in the plan
- **THEN** the final check fails and lists the id

#### Scenario: Claim in an earlier file does not satisfy a scenario
- **WHEN** a plan scenario is claimed only by a test file the run did not touch
- **THEN** the final check reports the scenario as unclaimed

### Requirement: Unknown claims name their files
A traceability failure for claimed ids that are not in the plan SHALL name the test files that make each claim.

#### Scenario: Typo in a claim
- **WHEN** two test files claim ids that are not in the plan
- **THEN** the failure lists each unknown id with the files that claim it
