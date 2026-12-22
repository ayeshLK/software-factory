# Spec Delta

## ADDED Requirements

### Requirement: Tasks declare the scenarios they cover
A task line in the plan MAY end with the marker `(covers: <id>, ...)`, in any order with the other task markers. Each id SHALL be a scenario id or a requirement id, and a requirement id SHALL stand for all scenarios of that requirement. The plan SHALL record the scenarios each task covers.

#### Scenario: Scenario ids in the marker
- **WHEN** a task line ends with a `covers` marker listing two scenario ids, before or after a `(depends: ...)` marker
- **THEN** the plan records those two scenarios for the task, keeps its dependencies, and its description excludes the markers

#### Scenario: Requirement id in the marker
- **WHEN** a task's `covers` marker lists a requirement id
- **THEN** the plan records every scenario of that requirement for the task, each once

#### Scenario: Task without the marker
- **WHEN** a task line has no `covers` marker
- **THEN** the plan still loads and records no covered scenarios for the task

### Requirement: Every scenario has an owner
Planner validation SHALL reject a plan in which a scenario is covered by no task, a `covers` id is neither a scenario nor a requirement of the plan, or a verification-only task has a `covers` marker. Each problem SHALL name the ids or the task to fix. Several tasks MAY cover the same scenario.

#### Scenario: Scenario without an owner
- **WHEN** a planner produces a plan in which no task covers one of the scenarios
- **THEN** validation fails, and the problem returned to the planner names that scenario's id

#### Scenario: Unknown id in the marker
- **WHEN** a task's `covers` marker lists an id that is not in the plan
- **THEN** validation fails and names the task and the id

#### Scenario: Verification-only task with the marker
- **WHEN** a verification-only task has a `covers` marker
- **THEN** validation fails and names the task

#### Scenario: Fully covered plan
- **WHEN** every scenario is covered by at least one ordinary task, one scenario is covered by two tasks, and another task has no marker
- **THEN** validation reports no coverage problem

### Requirement: Approved plans are not re-judged for coverage
Loading a plan that a person has already approved SHALL NOT apply the coverage rules, so a run approved before these rules existed continues as before.

#### Scenario: Run approved before the marker existed
- **WHEN** a building run's approved plan has no `covers` markers and the run is continued
- **THEN** the plan loads and the next task runs

### Requirement: Planners are told to cover every scenario
The planner's core prompt layer SHALL describe the `covers` marker and how ids are formed, and SHALL require every scenario to be covered by the task that completes its behavior, including scenarios restated from an existing requirement.

#### Scenario: Coverage guidance in the core layer
- **WHEN** the prompt for either planner is assembled, in interactive or headless mode
- **THEN** its core layer describes the marker and says that a plan with an uncovered scenario is rejected
