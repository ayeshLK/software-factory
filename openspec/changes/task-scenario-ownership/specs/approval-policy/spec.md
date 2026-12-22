# Spec Delta

## ADDED Requirements

### Requirement: Plan approval re-checks scenario coverage
The factory SHALL apply the plan's coverage rules when a plan reaches the plan gate and again to the files as they stand when a person approves. It SHALL NOT start building a plan that breaks them, and the error SHALL name what to fix.

#### Scenario: Edit removes an owner
- **WHEN** a person edits the plan at the gate so that a scenario is covered by no task, and approves
- **THEN** approval fails naming the scenario, and the run stays awaiting plan approval

#### Scenario: Uncovered plan reaches the gate
- **WHEN** a plan with an uncovered scenario reaches the plan gate
- **THEN** nobody is asked to approve it and the error names the scenario

### Requirement: Coverage is visible at the plan gate
The plan gate summary SHALL show, for each task that covers scenarios, the ids of those scenarios.

#### Scenario: Summary lists coverage
- **WHEN** a plan whose first task covers a requirement with two scenarios reaches the plan gate
- **THEN** the summary shows both scenario ids with that task

### Requirement: A block on unclaimed scenarios explains the fix
When the final checks block a run because scenarios are unclaimed, the factory SHALL also print that a person must commit a test for each of them on the run's branch and then approve, and SHALL print the claim to put in the test for each id. The check itself SHALL stay unchanged.

#### Scenario: Unclaimed scenario at the ship gate
- **WHEN** the final checks block a run because one scenario is claimed by no test
- **THEN** the output says to commit a test on the run's branch and approve, and shows a claim line containing that scenario's id

#### Scenario: Blocked for another reason
- **WHEN** the final checks block a run only because a verification command fails
- **THEN** the output does not contain the advice about unclaimed scenarios
