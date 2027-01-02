# Spec Delta

## ADDED Requirements

### Requirement: Command time limit setting
The configuration SHALL accept the budget `budgets.maxCommandMs`, the longest time in milliseconds that one pinned command may run. It SHALL be a whole number from 1 to 2147483647, and SHALL default to 600000 (10 minutes).

#### Scenario: Limit not set
- **WHEN** no configuration file sets `budgets.maxCommandMs`
- **THEN** the resolved configuration has a command limit of 600000 milliseconds

#### Scenario: Limit set
- **WHEN** a configuration file sets `budgets.maxCommandMs` to 1200000
- **THEN** the resolved configuration has a command limit of 1200000 milliseconds

#### Scenario: Limit out of range
- **WHEN** a configuration file sets `budgets.maxCommandMs` to 0, to a negative number, to a fraction or to 2147483648
- **THEN** the factory rejects the configuration and the error names `budgets.maxCommandMs`

### Requirement: Pinned commands follow the command time limit
The factory SHALL give each run of a pinned command the configured command limit as its timeout, in the setup, the red check, the verification of tasks and follow-up builds, the final checks of a run and the final checks of a follow-up round. It SHALL read the limit from the configuration each time the run is continued. Neither a plan nor a prompt file SHALL change it.

#### Scenario: Command within the limit
- **GIVEN** a verification command that takes longer than one second
- **WHEN** a run is built with `budgets.maxCommandMs` set well above the time the command takes
- **THEN** the command passes and the run goes on

#### Scenario: Setup
- **WHEN** the setup command takes longer than `budgets.maxCommandMs`
- **THEN** it is stopped and the run stops for a person

#### Scenario: Red check
- **GIVEN** a task with a declared interface that is built in parallel
- **WHEN** a command of its red check takes longer than `budgets.maxCommandMs`
- **THEN** the command is stopped and the run stops for a person

#### Scenario: Task verification
- **WHEN** a verification command takes longer than `budgets.maxCommandMs` after the coder's step
- **THEN** it is stopped and counts as timed out

#### Scenario: Verification-only task
- **WHEN** a verification command takes longer than `budgets.maxCommandMs` in a verification-only task
- **THEN** it is stopped and the run stops for a person

#### Scenario: Final checks of a run
- **GIVEN** a run whose tasks are all done
- **WHEN** a verification command takes longer than `budgets.maxCommandMs` in the final checks
- **THEN** it is stopped, no pull request is opened and the run stops for a person

#### Scenario: Final checks of a follow-up round
- **GIVEN** a follow-up round that is ready to push
- **WHEN** a verification command takes longer than `budgets.maxCommandMs` in the final checks
- **THEN** it is stopped, nothing is pushed and the round stops for a person

#### Scenario: Prompt file asks for more time
- **WHEN** a project prompt file says that commands may run for 60 minutes and `budgets.maxCommandMs` is lower than the time a verification command takes
- **THEN** the command is still stopped at `budgets.maxCommandMs`

#### Scenario: Plan asks for more time
- **WHEN** the approved plan's `design.md` holds a line that sets `budgets.maxCommandMs` higher than the configuration does
- **THEN** a verification command is still stopped at the configured limit
