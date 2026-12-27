## ADDED Requirements

### Requirement: Step time limit setting
The configuration SHALL accept the budget `budgets.maxStepMs`, the longest time in milliseconds that one agent step may take. It SHALL be a whole number from 1 to 2147483647, and SHALL default to 600000 (10 minutes).

#### Scenario: Limit not set
- **WHEN** no configuration file sets `budgets.maxStepMs`
- **THEN** the resolved configuration has a step limit of 600000 milliseconds

#### Scenario: Limit set
- **WHEN** a configuration file sets `budgets.maxStepMs` to 1200000
- **THEN** the resolved configuration has a step limit of 1200000 milliseconds

#### Scenario: Limit out of range
- **WHEN** a configuration file sets `budgets.maxStepMs` to 0, to a negative number, to a fraction or to 2147483648
- **THEN** the factory rejects the configuration and the error names `budgets.maxStepMs`

### Requirement: Agent steps follow the step time limit
After the plan is approved, the factory SHALL give every coder, tester, reviewer, comment triage and publisher step the configured step limit as its timeout, or the time the run has left in its elapsed-time budget, if that is less. Planning steps SHALL NOT use the configured limit. Prompt files SHALL NOT change it.

#### Scenario: Build steps
- **WHEN** a task is built with `budgets.maxStepMs` set to 1200000
- **THEN** its tester, coder and reviewer steps each run with a timeout of 1200000 milliseconds

#### Scenario: Triage step
- **WHEN** pull request comments are triaged with `budgets.maxStepMs` set to 1200000
- **THEN** the triage step runs with a timeout of 1200000 milliseconds

#### Scenario: Publisher step
- **WHEN** the pull request text is drafted with `budgets.maxStepMs` set to 1200000
- **THEN** the publisher step runs with a timeout of 1200000 milliseconds

#### Scenario: Planning step
- **WHEN** a headless run is planned with `budgets.maxStepMs` set to 1200000
- **THEN** the planner step is not given the configured limit

#### Scenario: Prompt file asks for more time
- **WHEN** a project coder prompt file says that the step may take 60 minutes and `budgets.maxStepMs` is 1200000
- **THEN** the coder step still runs with a timeout of 1200000 milliseconds

### Requirement: A timed-out agent step is asked to stop first
When an agent step reaches its time limit, the factory SHALL send `SIGTERM` to the step's process group, and SHALL send `SIGKILL` to the group when the step's command ends or after 5 seconds, whichever comes first, so that nothing in the group keeps running. The step SHALL count as timed out whatever its exit status. Commands that are not agent steps, and steps that are aborted, SHALL still be stopped with `SIGKILL` at once.

#### Scenario: Step exits on request
- **WHEN** an agent step reaches its limit and its process handles `SIGTERM` by cleaning up and exiting with status 0
- **THEN** the cleanup completes and the step is reported as failed and timed out

#### Scenario: Step ignores the request
- **WHEN** a command run with a stop grace period reaches its limit and ignores `SIGTERM`
- **THEN** it keeps running until the grace period ends, and is then killed and reported as timed out

#### Scenario: Child process outlives the step
- **WHEN** a command run with a stop grace period exits on `SIGTERM` but leaves behind a child in its process group that ignores `SIGTERM` and holds none of its output
- **THEN** the child is no longer running shortly after the command is reported as timed out

#### Scenario: Command without a grace period
- **WHEN** a command run without a stop grace period reaches its limit
- **THEN** it is killed at once and its `SIGTERM` handler does not run

#### Scenario: Aborted command
- **WHEN** a command run with a stop grace period is aborted, before its limit or during the grace period
- **THEN** it is killed at once without waiting for the grace period to end
