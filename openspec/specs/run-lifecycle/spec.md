# run-lifecycle Specification

## Purpose

Defines how a factory run is persisted, resumed, bounded and escalated, so that approvals and failures are explicit states rather than blocked processes.

## Requirements

### Requirement: Persisted run state
The factory SHALL persist each run's state to disk after every state transition, and every state SHALL be one of a defined set that includes planning, awaiting plan approval, building, awaiting human, shipping, done and failed.

#### Scenario: State survives process exit
- **WHEN** the factory process exits while a run is in any non-terminal state
- **THEN** the run's last state and progress remain on disk and can be read without the process

#### Scenario: Waiting for approval is a state
- **WHEN** a run needs a human decision
- **THEN** the run enters an awaiting state and the factory process is not required to stay alive

### Requirement: Resume
The factory SHALL resume a non-terminal run from its persisted state without repeating completed tasks.

#### Scenario: Resume after interruption
- **WHEN** a user resumes a run that was interrupted during the third of five tasks
- **THEN** the first two tasks are not re-executed and work continues from the third

#### Scenario: Resume of a terminal run
- **WHEN** a user attempts to resume a run in the done or failed state
- **THEN** the factory refuses and reports the terminal state

### Requirement: Budgets
The factory SHALL enforce configurable limits on agent calls, retries per task and elapsed time, and SHALL stop the run when a limit is exhausted.

#### Scenario: Retry limit reached
- **WHEN** a task fails its gates more times than the configured retry limit
- **THEN** the run moves to awaiting human with the failure evidence and does not retry again

#### Scenario: Call budget exhausted
- **WHEN** the number of agent calls exceeds the configured call budget
- **THEN** the run stops and reports which budget was exhausted

### Requirement: Spec amendment pause
When any role reports that the approved plan is wrong or contradictory, the factory SHALL pause the run in awaiting human and SHALL NOT allow an agent to edit the approved plan.

#### Scenario: Agent reports a contradictory spec
- **WHEN** the coder reports that two scenarios cannot both hold
- **THEN** the run enters awaiting human with the agent's evidence and the plan is unchanged

#### Scenario: Human amends the plan
- **WHEN** a human edits the plan while the run is awaiting human and resumes it
- **THEN** the edit is recorded as a plan edit and the run continues against the amended plan

### Requirement: Configurable retry session behavior
The factory SHALL allow a configuration choice, per role, between starting a fresh agent session and resuming the previous session on retry, and SHALL record which was used.

#### Scenario: Fresh session on retry
- **WHEN** retry is configured as fresh and a task is retried
- **THEN** the retry starts a new agent session

#### Scenario: Resume session on retry
- **WHEN** retry is configured as resume and a task is retried
- **THEN** the retry continues the previous session and the record links the two attempts

### Requirement: Independent tasks remain schedulable in parallel
The run model SHALL represent task dependencies so that tasks without dependencies on each other are identifiable as independent.

#### Scenario: Independent tasks identified
- **WHEN** a plan contains two tasks with no dependency between them
- **THEN** the run state marks both as eligible to start at the same time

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
