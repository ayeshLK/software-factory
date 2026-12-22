## ADDED Requirements

### Requirement: Elapsed time counts working time only
The elapsed-time budget SHALL count the time a run is working and SHALL NOT count time it spends in awaiting human or awaiting plan approval. The default allowance SHALL be four hours.

#### Scenario: Run waits for a person for hours
- **GIVEN** a run that has worked for one hour and then waited three hours for a person
- **WHEN** the person approves it with a two-hour allowance
- **THEN** the run continues and the budget is not exhausted

#### Scenario: Working time exceeds the allowance
- **WHEN** a run has worked longer than the allowance, with or without waiting in between
- **THEN** the run stops and reports that the time budget is exhausted, with the working time used

#### Scenario: Run already waiting before this rule
- **WHEN** a run that has no recorded waiting time is approved after waiting
- **THEN** the time since its last update is counted as waiting

#### Scenario: Default allowance
- **WHEN** the configuration does not set the elapsed-time budget
- **THEN** the allowance is four hours of working time
