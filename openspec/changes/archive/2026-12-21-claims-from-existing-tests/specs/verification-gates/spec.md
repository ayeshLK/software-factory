## REMOVED Requirements

### Requirement: Final traceability reads only the run's test files
**Reason**: Ignoring claims in untouched test files blocked plans that carry an existing, already-tested scenario forward.
**Migration**: Replaced by "Final traceability judges unknown claims in the run's test files", which reads every test file for coverage and only the run's files for unknown claims.

## ADDED Requirements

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
